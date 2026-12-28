<script lang="ts">
  import DocumentTools from "../components/editor/DocumentTools.svelte";
  import SourceView from "../components/project-tree/SourceView.svelte";
  import Commands from "../components/editor/Commands.svelte";
  import Inspector from "../components/layout/Inspector.svelte";
  import { Maximize, Minimize, PanelRight } from "@lucide/svelte";
  import type { EditorInfo } from "../components/editor/PromptEditor.svelte";
  import { t } from "$lib/i18n";
  import { onMount } from "svelte";
  import type { Editor } from "@tiptap/core";
  import AppHeader from "../components/header/AppHeader.svelte";
  import ActivityBar from "../components/layout/ActivityBar.svelte";
  import StatusBar from "../components/layout/StatusBar.svelte";
  import TabsBar from "../components/editor/TabsBar.svelte";
  import EditorToolbar from "../components/toolbar/EditorToolbar.svelte";
  import PromptEditor from "../components/editor/PromptEditor.svelte";
  import ProjectTreeSidebar from "../components/project-tree/ProjectTreeSidebar.svelte";
  import FileManagerModal from "../components/attachments/FileManagerModal.svelte";
  import ExtractorModal from "../components/extractor/ExtractorModal.svelte";
  import ProjectManagerModal from "../components/projects/ProjectManagerModal.svelte";
  import TagManagerModal from "../components/tags/TagManagerModal.svelte";
  import CodeMapModal from "../components/project-tree/CodeMapModal.svelte";
  import GlobalHotkeys from "../components/shortcuts/GlobalHotkeys.svelte";
  import ContextMenuHost from "../components/ui/ContextMenuHost.svelte";
  import QuickOpenModal from "../components/shortcuts/QuickOpenModal.svelte";
  import ShortcutsModal from "../components/shortcuts/ShortcutsModal.svelte";
  import HistoryModal from "../components/history/HistoryModal.svelte";
  import OnboardingTour from "../components/tour/OnboardingTour.svelte";
  import type { AttachedFile } from "../types";
  import {
    attachedFiles,
    historyFileId,
    isCodeMapOpen,
    isExportMenuOpen,
    isProjectTreeOpen,
    isTourOpen,
  } from "../stores";
  import { isDesktop } from "$lib/media";
  import { getPlaceholder } from "../utils/files";
  import { initializeActiveProject } from "../utils/projectDb";
  import { applyProjectToStores } from "../utils/projectActions";
  import { getLastProjectId } from "../utils/lastProject";
  import { shouldShowTour } from "$lib/tour/steps";

  let editor = $state<Editor | null>(null);
  let info = $state<EditorInfo>();
  let contextOpen = $state(true);
  let focusMode = $state(false);
  function toggleFocus() {
    focusMode = !focusMode;
    if (focusMode) editor?.commands.focus();
  }
  function focusKeys(event: KeyboardEvent) {
    if (
      !focusMode ||
      event.key !== "Escape" ||
      // Tiptap уже обработал Escape, даже если в редакторе нет открытого меню.
      (event.defaultPrevented && event.target !== editor?.view.dom) ||
      event.repeat ||
      event.isComposing ||
      $isTourOpen ||
      document.querySelector(
        '[aria-modal="true"], [role="menu"], [role="dialog"]',
      )
    )
      return;
    event.preventDefault();
    toggleFocus();
  }
  $effect(() => {
    if ($isExportMenuOpen) focusMode = false;
    if ($isTourOpen) {
      focusMode = false;
      contextOpen = true;
    }
  });
  $effect(() => {
    if (!$isDesktop) isProjectTreeOpen.set(false);
  });
  let isReady = $state(false);

  function handleEditorReady(newEditor: Editor) {
    editor = newEditor;
  }

  function insertPlaceholder(file: AttachedFile) {
    if (!editor) return;
    const placeholder = getPlaceholder(file, $attachedFiles);
    editor
      .chain()
      .focus()
      .insertContent({ type: "text", text: placeholder + " " })
      .run();
  }

  onMount(async () => {
    const project = await initializeActiveProject(getLastProjectId());
    applyProjectToStores(project);
    isReady = true;
    // Этап 5.8: первый запуск встречает обучающим туром по интерфейсу.
    if (shouldShowTour()) isTourOpen.set(true);
  });
</script>

<svelte:window onkeydown={focusKeys} />
{#if isReady}
  <div
    class="workspace"
    class:focus-mode={focusMode}
    class:context-closed={!contextOpen}
  >
    <AppHeader />
    <!-- overflow-clip, а не hidden: обрезка та же, но контейнер не
       прокручиваемый — фокус на элементе за краем не сдвигает колонку.
       min-h-0 обязателен: clip не делает элемент scroll-контейнером, и без
       него min-height:auto не даёт flex-элементу сжаться ниже контента —
       длинный текст или дерево раздували колонку и уводили строку
       состояния за экран. -->
    <div class="app-main flex min-h-0 flex-1 overflow-clip">
      <ActivityBar />
      {#if $isDesktop}
        <ProjectTreeSidebar {editor} onInsertPlaceholder={insertPlaceholder} />
      {:else if $isProjectTreeOpen}
        <!-- Планшет и телефон (этап 9): сайдбар выезжает поверх редактора. -->
        <div
          class="fixed inset-0 z-[var(--layer-drawer)] bg-[var(--overlay)] animate-fade-in"
          onclick={() => isProjectTreeOpen.set(false)}
          role="presentation"
          aria-hidden="true"
        ></div>
        <div
          class="fixed inset-y-0 left-0 z-[var(--layer-drawer)] w-[85vw] max-w-88"
        >
          <ProjectTreeSidebar
            {editor}
            onInsertPlaceholder={insertPlaceholder}
            overlay
            onClose={() => isProjectTreeOpen.set(false)}
          />
        </div>
      {/if}
      <div
        class="flex min-h-0 min-w-0 flex-1 flex-col overflow-clip bg-[var(--bg-darkest)]"
      >
        <div class="tab-row">
          <TabsBar /><DocumentTools {editor} /><Commands {editor} /><Inspector
          />
          <button
            type="button"
            class="icon-btn"
            onclick={toggleFocus}
            title={$t("workspace.focus") + " (Alt+Z)"}
            aria-label={$t("workspace.focus")}
            aria-pressed={focusMode}
          >
            {#if focusMode}<Minimize size={16} />{:else}<Maximize
                size={16}
              />{/if}
          </button>
          {#if !contextOpen && !focusMode}<button
              type="button"
              class="icon-btn show-context"
              title={$t("workspace.show")}
              aria-label={$t("workspace.show")}
              onclick={() => (contextOpen = true)}
              ><PanelRight size={16} /></button
            >{/if}
        </div>
        <EditorToolbar {editor} />
        <main class="min-h-0 flex-1 overflow-hidden">
          <PromptEditor
            onEditorReady={handleEditorReady}
            onStatus={(next) => (info = next)}
          />
        </main>
      </div>
    </div>
    <StatusBar {info} {editor} onHide={() => (contextOpen = false)} />
  </div>
  <FileManagerModal />
  <ExtractorModal />
  <ProjectManagerModal />
  <TagManagerModal {editor} />
  <CodeMapModal
    {editor}
    isOpen={$isCodeMapOpen}
    onClose={() => isCodeMapOpen.set(false)}
  />
  <QuickOpenModal />
  <ShortcutsModal />
  {#if $historyFileId}
    <HistoryModal />
  {/if}
  {#if $isTourOpen}
    <OnboardingTour />
  {/if}
  <GlobalHotkeys
    onFocusMode={() => {
      if (!$isTourOpen) toggleFocus();
    }}
  />
  <ContextMenuHost /><SourceView />
{:else}
  <div
    class="flex flex-1 items-center justify-center text-sm text-[var(--text-tertiary)]"
    role="status"
  >
    {$t("app.loading")}
  </div>
{/if}

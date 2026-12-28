<script lang="ts">
  import { logError, logWarn } from "$lib/log";
  import { t } from "$lib/i18n";
  import {
    Sun,
    Moon,
    Search,
    Layers,
    Check,
    ChevronDown,
    CircleAlert,
    FileOutput,
    Download,
    ExternalLink,
    Eye,
    File as FileIcon,
    FileCode,
    FileText,
    Image,
    LoaderCircle,
  } from "@lucide/svelte";

  import Checkbox from "../ui/Checkbox.svelte";
  import ModalShell from "../ui/ModalShell.svelte";
  import TemplateFillModal from "../templates/TemplateFillModal.svelte";
  import AppLogo from "./AppLogo.svelte";
  import SettingsMenu from "./SettingsMenu.svelte";

  import type { ExportFormat } from "../../types";
  import {
    activeProject,
    isQuickOpenOpen,
    activeFile,
    editorHtml,
    exportFormat,
    isExportMenuOpen,
    isExtractorOpen,
    isPreviewOpen,
    isProjectManagerOpen,
  } from "../../stores";
  import { theme, themePreference } from "$lib/theme";
  import { isDesktop } from "$lib/media";

  import { exportFile } from "../../utils/export";
  import { ExportLimitError } from "../../utils/export/limits";
  import {
    assemble,
    mask,
    excludeIssue,
    type Assembly,
    type Issue,
  } from "../../utils/export/assembly";
  import { t as w } from "$lib/i18n";
  import { Copy } from "@lucide/svelte";
  import { notifyInfo } from "$lib/notify";
  import { sourceView } from "../../utils/rules";
  import { promptSearch, activeFileId, inspectorOpen } from "../../stores";
  type Target = ExportFormat | "copy";
  let review = $state.raw<{ a: Assembly; format: Target } | null>(null);
  function exclude(issue: Issue) {
    const r = review;
    if (!r) return;
    excludeIssue(issue);
    review = null;
    void handleExport(r.format);
  }
  import {
    nonBlank,
    findVariables,
    rememberValues,
    rememberedValues,
    substituteVariables,
  } from "../../utils/templates";
  import { menu } from "$lib/actions/menu";
  import { formatHotkey, hotkeyFor } from "$lib/hotkeys";

  let exportButton = $state<HTMLButtonElement | null>(null);
  let isExporting = $state(false);
  let exportError = $state<string | null>(null);
  let openInNewTab = $state(false);
  let exportMenuContainer = $state<HTMLDivElement | null>(null);

  // Этап 10.2: формат ждёт заполнения переменных шаблона.
  let pendingTemplateFormat = $state<Target | null>(null);
  let templateVariables = $state<string[]>([]);
  let templateInitial = $state<Record<string, string>>({});

  function toggleExportMenu(event: MouseEvent) {
    event.stopPropagation();
    isExportMenuOpen.update((open) => !open);
  }

  function handleClickOutside(event: MouseEvent) {
    if (
      $isExportMenuOpen &&
      exportMenuContainer &&
      !exportMenuContainer.contains(event.target as Node)
    ) {
      isExportMenuOpen.set(false);
    }
  }

  function closeErrorModal() {
    exportError = null;
  }

  async function handleExport(format: Target) {
    if (format !== "copy") exportFormat.set(format);
    isExportMenuOpen.set(false);
    if (isExporting) return;

    // Переменные шаблона: сначала форма заполнения, потом выгрузка.
    const variables = findVariables($editorHtml);
    if (variables.length > 0) {
      templateVariables = variables;
      templateInitial = rememberedValues(variables);
      pendingTemplateFormat = format;
      return;
    }
    await doExport(format, $editorHtml);
  }

  function handleTemplateSubmit(values: Record<string, string>) {
    const format = pendingTemplateFormat;
    pendingTemplateFormat = null;
    if (!format) return;
    rememberValues(values);
    void doExport(format, substituteVariables($editorHtml, nonBlank(values)));
  }

  function handleTemplateCancel() {
    pendingTemplateFormat = null;
  }

  async function doExport(
    format: Target,
    html: string,
    approved?: Assembly,
    hide = false,
  ) {
    if (isExporting) return;

    isExporting = true;
    exportError = null;

    try {
      const a =
        approved ??
        (await assemble(
          html,
          format === "copy" ? "md" : format,
          undefined,
          hide,
        ));
      if (a.id !== $activeFileId) return;
      if (!approved && a.issues.length) {
        review = { a, format };
        return;
      }
      html = a.html;
      const filesToExport = a.files;
      const body = new DOMParser().parseFromString(html, "text/html").body;
      if (
        !body.textContent?.trim() &&
        !body.querySelector("img,table,hr") &&
        filesToExport.length === 0
      ) {
        throw new Error($t("export.nothing"));
      }

      const rawName = $activeFile?.name ?? "prompt";
      const exportName = mask(rawName).replace(/\.[^/.]+$/, "");

      if (format === "copy") {
        await navigator.clipboard.writeText(a.markdown);
        window.dispatchEvent(new Event("tomte:copied"));
        notifyInfo($t("common.copied"));
        return;
      }
      await exportFile(format, html, filesToExport, exportName, {
        openInNewTab,
        markdown: format === "md" ? a.markdown : undefined,
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : $t("common.unknownError");
      if (error instanceof ExportLimitError) {
        logWarn("Export limit exceeded", errorMessage);
      } else {
        logError("Export failed", error);
      }
      exportError = errorMessage;
    } finally {
      isExporting = false;
    }
  }
</script>

<svelte:window onclick={handleClickOutside} />

<header
  class="app-header flex shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-dark)] px-4 text-ui text-[var(--text-secondary)]"
>
  <AppLogo size="compact" />
  <span class="brand-divider" aria-hidden="true">/</span>
  <button
    type="button"
    class="project-switch"
    onclick={() => isProjectManagerOpen.set(true)}
    title={$t("projects.manager")}
    aria-label={$isDesktop
      ? $t("projects.activeProject", { name: $activeProject?.name ?? "" })
      : $t("activity.projects")}
  >
    <Layers size={16} /><span class="truncate">{$activeProject?.name}</span
    ><ChevronDown size={14} />
  </button>
  <button
    type="button"
    class="prompt-search"
    aria-label={$t("workspace.search")}
    title={$t("workspace.search")}
    onclick={() => isQuickOpenOpen.set(true)}
  >
    <Search size={16} /><span>{$t("workspace.search")}</span><kbd
      >{formatHotkey(hotkeyFor("quickOpen").keys)}</kbd
    >
  </button>

  <div class="header-actions">
    <button
      class="theme-switch icon-btn"
      type="button"
      aria-label={$t("workspace.theme")}
      title={$t("workspace.theme")}
      onclick={() => themePreference.set($theme === "dark" ? "light" : "dark")}
    >
      {#if $theme === "dark"}<Sun size={18} />{:else}<Moon size={18} />{/if}
    </button>
    <SettingsMenu />
    <button
      type="button"
      class="icon-btn-lg"
      disabled={isExporting}
      aria-label={$w("studio.copyPrompt")}
      title={$w("studio.copyPrompt")}
      onclick={() => handleExport("copy")}><Copy size={17} /></button
    >
    {#if !$isDesktop}
      <button
        type="button"
        onclick={() => isExtractorOpen.set(true)}
        class="icon-btn-lg"
        aria-label={$t("activity.extractor")}
        title={$t("activity.extractorTitle")}
      >
        <FileOutput size={18} />
      </button>
    {/if}
    <button
      type="button"
      onclick={() => isPreviewOpen.set(true)}
      class="preview-action btn btn-outline btn-md"
      aria-label={$t("toolbar.preview")}
      title={$t("toolbar.preview")}
    >
      <Eye size={17} /><span>{$t("toolbar.preview")}</span>
    </button>
    <div data-tour="export" bind:this={exportMenuContainer} class="relative">
      <button
        type="button"
        onclick={toggleExportMenu}
        disabled={isExporting}
        class="btn btn-primary btn-md"
        bind:this={exportButton}
        aria-haspopup="menu"
        aria-expanded={$isExportMenuOpen}
        aria-label={$t("export.button")}
        title={$t("export.exportHint", {
          keys: formatHotkey(hotkeyFor("export").keys),
        })}
      >
        {#if isExporting}
          <LoaderCircle size={14} class="animate-spin" />
        {:else}
          <Download size={14} />
        {/if}
        <span>{$t("export.button")}</span>
        <ChevronDown
          size={14}
          class="chev transition-transform duration-150 {$isExportMenuOpen
            ? 'rotate-180'
            : ''}"
        />
      </button>

      {#if $isExportMenuOpen}
        <div
          use:menu={{
            onClose: () => isExportMenuOpen.set(false),
            returnFocus: exportButton,
          }}
          role="menu"
          aria-label={$t("export.menu")}
          data-tour="export-menu"
          class="menu-panel absolute right-0 top-full z-[var(--layer-dropdown)] mt-2 w-64 animate-fade-in"
        >
          <button
            type="button"
            role="menuitem"
            onclick={() => handleExport("md")}
            class="menu-item"
          >
            <FileCode size={14} class="shrink-0" />
            <span class="flex-1">Markdown</span>
            {#if $exportFormat === "md"}
              <Check size={14} class="text-[var(--accent)]" />
            {/if}
          </button>

          <button
            type="button"
            role="menuitem"
            onclick={() => handleExport("pdf")}
            class="menu-item"
          >
            <FileIcon size={14} class="shrink-0" />
            <span class="flex-1">{$t("export.pdf")}</span>
            {#if $exportFormat === "pdf"}
              <Check size={14} class="text-[var(--accent)]" />
            {/if}
          </button>

          <button
            type="button"
            role="menuitem"
            onclick={() => handleExport("docx")}
            class="menu-item"
          >
            <FileText size={14} class="shrink-0" />
            <span class="flex-1">{$t("export.docxFormat")}</span>
            {#if $exportFormat === "docx"}
              <Check size={14} class="text-[var(--accent)]" />
            {/if}
          </button>

          <button
            type="button"
            role="menuitem"
            onclick={() => handleExport("docx-gost")}
            class="menu-item"
            title={$t("export.gostHint")}
          >
            <FileText size={14} class="shrink-0" />
            <span class="flex-1">{$t("export.gost")}</span>
            {#if $exportFormat === "docx-gost"}
              <Check size={14} class="text-[var(--accent)]" />
            {/if}
          </button>

          <button
            type="button"
            role="menuitem"
            onclick={() => handleExport("png")}
            class="menu-item"
          >
            <Image size={14} class="shrink-0" />
            <span class="flex-1">{$t("export.png")}</span>
            {#if $exportFormat === "png"}
              <Check size={14} class="text-[var(--accent)]" />
            {/if}
          </button>

          <div class="menu-sep"></div>

          <div class="px-3 py-1.5">
            <Checkbox
              checked={openInNewTab}
              onToggle={() => (openInNewTab = !openInNewTab)}
            >
              <span
                class="flex items-center gap-1.5 text-label text-[var(--text-secondary)]"
              >
                <ExternalLink size={13} />
                {$t("export.openInNewTab")}
              </span>
            </Checkbox>
          </div>
        </div>
      {/if}
    </div>
  </div>
</header>

{#if exportError}
  <ModalShell
    label={$t("export.errorDialog")}
    onClose={closeErrorModal}
    width="max-w-md"
  >
    <div class="p-6">
      <span
        class="absolute left-0 top-6 h-9 w-0.75 rounded-r bg-[var(--error)]"
        aria-hidden="true"
      ></span>
      <div class="flex items-start gap-4">
        <div
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--error)]/10"
        >
          <CircleAlert size={20} class="text-[var(--error)]" />
        </div>
        <div class="min-w-0 flex-1">
          <h3 class="mb-1 text-title font-bold text-[var(--text-primary)]">
            {$t("export.errorTitle")}
          </h3>
          <p
            class="whitespace-pre-wrap text-sm leading-relaxed text-[var(--text-secondary)]"
          >
            {exportError}
          </p>
        </div>
      </div>
      <div class="mt-6 flex justify-end">
        <button
          type="button"
          onclick={closeErrorModal}
          class="btn btn-primary btn-md"
        >
          {$t("common.ok")}
        </button>
      </div>
    </div>
  </ModalShell>
{/if}

{#if pendingTemplateFormat}
  <TemplateFillModal
    variables={templateVariables}
    initial={templateInitial}
    onSubmit={handleTemplateSubmit}
    onCancel={handleTemplateCancel}
  />
{/if}

{#if review}
  {@const r = review}
  <ModalShell label={$t("studio.checkPrompt")} onClose={() => (review = null)}>
    <div class="studio">
      <h2>{$w("studio.checkPrompt")}</h2>
      {#each r.a.issues as issue, idx (idx)}
        <div class="row">
          <span class:text-red-500={issue.fatal}>{issue.text}</span>
          {#if issue.search}
            <button
              onclick={() => {
                if (issue.search && $activeFileId)
                  promptSearch.set({ id: $activeFileId, term: issue.search });
                review = null;
              }}>{$t("studio.findAndReplace")}</button
            >
          {:else if issue.variable}
            <button
              onclick={() => {
                review = null;
                void handleExport(r.format);
              }}>{$t("studio.variable")}</button
            >
          {:else if issue.preview}
            <button
              onclick={() => {
                review = null;
                isPreviewOpen.set(true);
              }}>{$t("toolbar.preview")}</button
            >
          {:else if issue.path && !issue.detachedRef}
            <button
              onclick={() => {
                review = null;
                if (issue.path) sourceView.set({ path: issue.path });
              }}>{$t("studio.sources")}</button
            >
          {/if}
          {#if !issue.excludedRef && (issue.path || issue.id)}<button
              onclick={() => exclude(issue)}>{$t("editing.exclude")}</button
            >{/if}
        </div>{/each}
      <div class="tools">
        <button onclick={() => (review = null)}>{$t("common.close")}</button>
        <button
          onclick={() => {
            review = null;
            inspectorOpen.set(true);
          }}>{$t("workspace.context")}</button
        >
        {#if !r.a.issues.some((i) => i.fatal) && r.a.issues.some((i) => i.secret)}<button
            onclick={() => {
              void doExport(r.format, r.a.html, undefined, true);
              review = null;
            }}>{$w("studio.redactOutput")}</button
          >{/if}
        {#if !r.a.issues.some((i) => i.fatal)}<button
            class="primary"
            onclick={() => {
              void doExport(r.format, r.a.html, r.a);
              review = null;
            }}>{$w("studio.continue")}</button
          >{/if}
      </div>
    </div></ModalShell
  >
{/if}

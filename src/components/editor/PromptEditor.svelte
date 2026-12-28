<script module lang="ts">
  export type EditorInfo = {
    status: "saved" | "dirty" | "saving" | "error";
    error: string;
    retry: () => void;
    chars: number;
  };
</script>

<script lang="ts">
  import { logError } from "$lib/log";
  import { t } from "$lib/i18n";
  import { onDestroy, untrack } from "svelte";
  import { get } from "svelte/store";
  import type { Editor } from "@tiptap/core";
  import { FileText, Upload } from "@lucide/svelte";

  import TiptapEditor from "./TiptapEditor.svelte";
  import PreviewModal from "../preview/PreviewModal.svelte";

  import { dropzone } from "$lib/actions/dropzone";

  import { attachmentRefKey } from "$lib/tiptap/extensions/AttachmentRef";

  import {
    activeFile,
    activeFileId,
    activeProject,
    attachedFiles,
    contentRestore,
    editorHtml,
    pendingSaveController,
    pendingContextWrites,
    previewFileFromTree,
  } from "../../stores";

  import { createFlushableAsync, getErrorMessage } from "../../utils";
  import { notifyError } from "$lib/notify";
  import type { Project } from "../../types";
  import {
    getPlaceholder,
    labelAttachments,
    processFile,
  } from "../../utils/files";
  import {
    estimatePromptFileSize,
    saveProject,
    SAVE_META,
  } from "../../utils/projectDb";
  import { addAttachmentsToProject } from "../../utils/projectActions";

  interface Props {
    onStatus?: (value: EditorInfo) => void;
    onEditorReady?: (editor: Editor) => void;
  }

  let { onStatus, onEditorReady = () => {} }: Props = $props();

  let charCount = $state(0);
  import { withCheckpoint } from "../../utils/versionHistory";
  import Markdown from "./Markdown.svelte";
  import { markdownMode } from "../../stores";
  let currentHtml = $state("");
  let dropZoneActive = $state(false);
  let editorInstance: Editor | null = $state(null);
  /**
   * dirty — есть изменения, автосохранение через 800 мс; saving — пишем в базу;
   * saved — всё в базе; error — запись не удалась, данные пока только в памяти.
   */
  let saveStatus = $state<"saved" | "dirty" | "saving" | "error">("saved");
  let saveErrorMessage = $state("");

  $effect(() =>
    onStatus?.({
      status: saveStatus,
      error: saveErrorMessage,
      retry: retrySave,
      chars: charCount,
    }),
  );

  let loadedFileId: string | null = $state(null);
  let pendingSave: {
    fileId: string;
    content: string;
    checkpoint?: string;
  } | null = $state(null);

  $effect(() => {
    const file = $activeFile;
    if (file && file.id !== loadedFileId) {
      if (pendingSave && pendingSave.fileId !== file.id) {
        void debouncedSaveToProject.flush();
      }
      currentHtml = file.content;
      loadedFileId = file.id;
      // charCount обновит TiptapEditor через onContentLoaded после загрузки текста.
    } else if (!file && loadedFileId !== null) {
      if (pendingSave) {
        void debouncedSaveToProject.flush();
      }
      currentHtml = "";
      loadedFileId = null;
      charCount = 0;
    }
  });

  let writing = false;
  let failed = false;
  /** Пишет метаданные проекта (промпты) и обновляет статус. */
  async function persist(project: Project) {
    const wasError = saveStatus === "error";
    writing = true;
    saveStatus = "saving";
    try {
      // Пишем только метаданные и промпты: вложения и дерево не трогаем.
      await saveProject(project, SAVE_META);
      failed = false;
      // Если пока писали, текст снова поменялся, статус остаётся «не сохранено».
      saveStatus = pendingSave ? "dirty" : "saved";
    } catch (error) {
      failed = true;
      logError("Failed to save project", error);
      saveStatus = "error";
      saveErrorMessage = getErrorMessage(error, $t("editor.saveFailed"));
      // Одно уведомление на серию ошибок, а не на каждое нажатие клавиши.
      if (!wasError) {
        notifyError(
          $t("editor.notSavedToast", { reason: saveErrorMessage }),
          retrySave,
        );
      }
    } finally {
      writing = false;
    }
  }

  function retrySave() {
    const project = get(activeProject);
    if (!project || writing) return;
    if (pendingSave) void debouncedSaveToProject.flush();
    else void persist(project);
  }

  async function savePendingNow() {
    const project = get(activeProject);
    const saveData = pendingSave;
    if (!saveData || !project) return;

    pendingSave = null;

    const target = project.files.find((f) => f.id === saveData.fileId);
    if (!target) return;

    const now = new Date().toISOString();
    const updatedFile = {
      ...target,
      content: saveData.content,
      updatedAt: now,
    };
    const updatedProject = {
      ...project,
      fileVersions:
        saveData.checkpoint === undefined
          ? project.fileVersions
          : withCheckpoint(
              project.fileVersions,
              saveData.fileId,
              saveData.checkpoint,
            ),
      files: project.files.map((f) => (f.id === target.id ? updatedFile : f)),
      updatedAt: now,
      // Пересчитываем размер по разнице, а не по всему проекту.
      totalSize:
        project.totalSize -
        estimatePromptFileSize(target) +
        estimatePromptFileSize(updatedFile),
    };

    activeProject.set(updatedProject);
    await persist(updatedProject);
  }

  const debouncedSaveToProject = createFlushableAsync(savePendingNow, 800);

  $effect(() => {
    pendingSaveController.set({
      flush: () => debouncedSaveToProject.flush(),
    });
    return () => {
      pendingSaveController.set(null);
    };
  });

  onDestroy(() => {
    void debouncedSaveToProject.flush();
  });

  function handleBeforeUnload(event: BeforeUnloadEvent) {
    void debouncedSaveToProject.flush();
    // Дождаться асинхронной записи браузер не даст, поэтому предупреждаем.
    if (saveStatus !== "saved" || $pendingContextWrites > 0) {
      event.preventDefault();
    }
  }

  $effect(() => {
    editorHtml.set(currentHtml);
  });

  // Восстановление версии (10.3): база уже записана в projectActions,
  // здесь только показываем текст в редакторе, сбросив недосохранённый.
  let appliedRestoreNonce = $state(0);
  $effect(() => {
    const request = $contentRestore;
    if (!request || request.nonce === appliedRestoreNonce) return;
    appliedRestoreNonce = request.nonce;
    if (request.fileId !== loadedFileId) return;
    pendingSave = null;
    saveStatus = "saved";
    currentHtml = request.html;
  });

  function handleUpdate(data: {
    checkpoint?: string;
    html: string;
    text: string;
    charCount: number;
  }) {
    currentHtml = data.html;
    charCount = data.charCount;

    const fileId = $activeFileId;
    if (!fileId) return;

    if (
      data.checkpoint === undefined &&
      pendingSave?.checkpoint === undefined &&
      $activeFile &&
      data.html === $activeFile.content
    ) {
      if (pendingSave?.fileId === fileId) {
        debouncedSaveToProject.cancel();
        pendingSave = null;
        saveStatus = writing ? "saving" : failed ? "error" : "saved";
      }
      return;
    }

    if (pendingSave && pendingSave.fileId !== fileId) {
      void debouncedSaveToProject.flush();
    }

    pendingSave = {
      fileId,
      content: data.html,
      checkpoint: pendingSave?.checkpoint ?? data.checkpoint,
    };
    if (saveStatus !== "error") saveStatus = "dirty";
    debouncedSaveToProject();
    if (data.checkpoint !== undefined) void debouncedSaveToProject.flush();
  }

  function handleReady(editor: Editor) {
    editorInstance = editor;
    onEditorReady(editor);
  }

  // Этап 5.9: клик по метке [IMAGE_n]/[FILE_n] — превью вложения,
  // а если вложения уже нет — честное предупреждение.
  function handleAttachmentRefClick(label: string) {
    const files = get(attachedFiles);
    const target = labelAttachments(files, files).find(
      (file) => file.label === label,
    );
    if (target) {
      previewFileFromTree.set(target);
    } else {
      notifyError($t("attachments.refMissing", { label }));
    }
  }

  // Метки вложений меняются при добавлении/удалении: обновляем декорации
  // (битые метки подсвечиваются иначе), сам текст не трогаем.
  $effect(() => {
    const files = $attachedFiles;
    if (!editorInstance || editorInstance.isDestroyed) return;
    const known = new Set(
      labelAttachments(files, files).flatMap((file) => [
        file.label,
        file.label + ": " + file.name,
      ]),
    );
    const tr = editorInstance.state.tr.setMeta(attachmentRefKey, { known });
    untrack(() => editorInstance?.view.dispatch(tr));
  });

  async function handleFilesDropped(files: File[]) {
    dropZoneActive = false;
    for (const file of files) {
      try {
        const attachedFile = await processFile(file);
        await addAttachmentsToProject([attachedFile]);
      } catch (error) {
        logError("Error processing dropped file", error);
        notifyError(
          $t("editor.dropFailed", {
            name: file.name,
            reason: getErrorMessage(error, $t("editor.addFailed")),
          }),
        );
      }
    }
  }

  /**
   * Вставленные картинки становятся вложениями, а на место курсора встаёт
   * плейсхолдер [IMAGE_n: имя], как при клике по вложению в панели.
   */
  async function handlePasteImages(files: File[]) {
    const owner = editorInstance;
    const projectId = get(activeProject)?.id;
    for (const file of files) {
      try {
        const attached = await processFile(file);
        if (editorInstance !== owner || get(activeProject)?.id !== projectId)
          return;
        await addAttachmentsToProject([attached]);
        const all = get(activeProject)?.attachments ?? [];
        const added = all.find((f) => f.id === attached.id);
        if (
          added &&
          editorInstance &&
          editorInstance === owner &&
          !editorInstance.isDestroyed
        ) {
          editorInstance
            .chain()
            .focus()
            .insertContent({
              type: "text",
              text: getPlaceholder(added, all) + " ",
            })
            .run();
        }
      } catch (error) {
        logError("Error processing pasted image", error);
        notifyError(getErrorMessage(error, $t("editor.pasteFailed")));
      }
    }
  }
</script>

<svelte:window onbeforeunload={handleBeforeUnload} />

{#if $activeFile}
  <div class="editor-canvas flex h-full flex-col overflow-hidden">
    <div
      use:dropzone={handleFilesDropped}
      class="relative flex max-sm:flex-col min-w-0 min-h-24 flex-1 overflow-hidden bg-[var(--bg-darkest)] transition-all duration-300 {dropZoneActive
        ? 'ring-2 ring-inset ring-[var(--warning)]'
        : ''}"
      role="region"
      aria-label={$t("editor.region")}
      data-tour="editor"
    >
      {#if $markdownMode !== "visual"}<Markdown
          editor={editorInstance}
          html={currentHtml}
        />{/if}
      <div
        class="document-scroll h-full min-h-0 min-w-0 flex-1 overflow-y-auto"
        class:hidden={$markdownMode === "md"}
      >
        {#key JSON.stringify( [$activeProject?.id, $activeFile.id, appliedRestoreNonce] )}
          <TiptapEditor
            content={loadedFileId === $activeFile.id
              ? currentHtml
              : $activeFile.content}
            onReady={handleReady}
            onUpdate={handleUpdate}
            onContentLoaded={(count) => (charCount = count)}
            onPasteImages={handlePasteImages}
            onAttachmentRefClick={handleAttachmentRefClick}
          />
        {/key}
      </div>
      {#if dropZoneActive}
        <div
          class="pointer-events-none absolute inset-0 flex animate-fade-in items-center justify-center bg-[var(--overlay)] backdrop-blur-sm"
        >
          <div class="text-center">
            <Upload size={44} class="mx-auto mb-3 text-[var(--warning)]" />
            <p class="text-lg font-semibold text-[var(--text-primary)]">
              {$t("editor.dropHere")}
            </p>
          </div>
        </div>
      {/if}
    </div>
  </div>
{:else}
  <div class="flex h-full items-center justify-center bg-[var(--bg-darkest)]">
    <div class="text-center">
      <FileText size={48} class="mx-auto mb-4 text-[var(--text-dim)]" />
      <p class="text-sm font-medium text-[var(--text-secondary)]">
        {$t("editor.noFiles")}
      </p>
      <p class="mt-1.5 max-w-64 text-xs text-[var(--text-tertiary)]">
        {$t("editor.noFilesHint")}
      </p>
    </div>
  </div>
{/if}

<PreviewModal editorHtml={currentHtml} />

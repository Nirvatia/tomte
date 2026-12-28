<script lang="ts">
  import { logError } from "$lib/log";
  import ModalShell from "../ui/ModalShell.svelte";
  import { t } from "$lib/i18n";
  import { notifyUndo } from "$lib/notify";
  import {
    CircleAlert,
    FolderOpen,
    SquareCheck,
    SquareX,
    Trash2,
    Upload,
    X,
  } from "@lucide/svelte";

  import FileItem from "./FileItem.svelte";
  import FilePreviewModal from "./FilePreviewModal.svelte";

  import type { AttachedFile } from "../../types";

  import { dropzone } from "$lib/actions/dropzone";

  import {
    attachedFiles,
    isFileManagerOpen,
    selectedFileIds,
    selectedFilesCount,
  } from "../../stores";
  import { requestConfirm } from "../../stores/confirm";

  import { getErrorMessage } from "../../utils";
  import { processFile } from "../../utils/files";
  import {
    addAttachmentsToProject,
    pruneSelectedFileIds,
    removeAttachmentWithUndo,
    removeSelectedAttachmentsFromProject,
  } from "../../utils/projectActions";

  let previewFile = $state<AttachedFile | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);
  let actionInProgress = $state(false);
  let errorMessage = $state<string | null>(null);

  $effect(() => {
    if (!$isFileManagerOpen) {
      previewFile = null;
      errorMessage = null;
      actionInProgress = false;
    }
  });

  $effect(() => {
    if ($isFileManagerOpen) {
      pruneSelectedFileIds();
      errorMessage = null;
    }
  });

  async function handleFilesSelected(files: File[]) {
    if (actionInProgress || files.length === 0) return;

    actionInProgress = true;
    errorMessage = null;

    try {
      const processedFiles: AttachedFile[] = [];
      for (const file of files) {
        processedFiles.push(await processFile(file));
      }

      if (processedFiles.length > 0) {
        await addAttachmentsToProject(processedFiles);
      }
    } catch (error) {
      logError("Failed to add attachments", error);
      errorMessage = getErrorMessage(error, $t("attachments.errors.add"));
    } finally {
      actionInProgress = false;
    }
  }

  function handleFileInputChange(event: Event) {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      void handleFilesSelected(Array.from(input.files));
      input.value = "";
    }
  }

  function close() {
    if (actionInProgress) return;
    previewFile = null;
    errorMessage = null;
    isFileManagerOpen.set(false);
  }

  function toggleSelect(id: string) {
    selectedFileIds.update(($selected) => {
      const newSet = new Set($selected);
      if (newSet.has(id)) {
        newSet.delete(id);
      } else {
        newSet.add(id);
      }
      return newSet;
    });
  }

  async function removeFile(id: string) {
    if (actionInProgress) return;

    actionInProgress = true;
    errorMessage = null;

    try {
      const name =
        $attachedFiles.find((f) => f.id === id)?.name ??
        $t("attachments.fallbackName");
      const undo = await removeAttachmentWithUndo(id);
      if (undo) notifyUndo($t("attachments.deleted", { name }), undo);
      if (previewFile?.id === id) {
        previewFile = null;
      }
    } catch (error) {
      logError("Failed to remove file", error);
      errorMessage = getErrorMessage(error, $t("attachments.errors.delete"));
    } finally {
      actionInProgress = false;
    }
  }

  function openPreview(file: AttachedFile) {
    previewFile = file;
  }

  function closePreview() {
    previewFile = null;
  }

  function selectAll() {
    selectedFileIds.set(new Set($attachedFiles.map((file) => file.id)));
  }

  function deselectAll() {
    selectedFileIds.set(new Set());
  }

  async function deleteSelected() {
    if (actionInProgress) return;
    if ($selectedFilesCount === 0) return;

    const count = $selectedFilesCount;
    const confirmed = await requestConfirm({
      title: $t("attachments.manager.deleteTitle"),
      message: $t("attachments.deleteMany.message", { count }),
      confirmText: $t("common.delete"),
      cancelText: $t("common.cancel"),
      danger: true,
    });

    if (!confirmed) return;

    actionInProgress = true;
    errorMessage = null;

    try {
      const deletedCount = await removeSelectedAttachmentsFromProject();
      if (previewFile && deletedCount > 0) {
        const stillExists = $attachedFiles.some(
          (file) => file.id === previewFile?.id,
        );
        if (!stillExists) {
          previewFile = null;
        }
      }
    } catch (error) {
      logError("Failed to delete selected files", error);
      errorMessage = getErrorMessage(
        error,
        $t("attachments.errors.deleteMany"),
      );
    } finally {
      actionInProgress = false;
    }
  }
</script>

{#if $isFileManagerOpen}
  <ModalShell
    label={$t("attachments.manager.title")}
    onClose={close}
    width="dialog-largest"
    panelClass="dialog-tall"
  >
    <div class="dialog-heading">
      <span class="dialog-emblem"><FolderOpen size={20} /></span>
      <div class="flex-content">
        <h2>
          {$t("attachments.manager.title")}
        </h2>

        <p class="item-description">
          {$t("common.total")}
          <strong class="label-strong">
            {$attachedFiles.length}
          </strong>

          {#if $selectedFilesCount > 0}
            <span class="files__divider">|</span>
            <span class="files__count">
              {$t("common.selectedColon", { count: $selectedFilesCount })}
            </span>
          {/if}
        </p>
      </div>

      <button
        type="button"
        onclick={close}
        disabled={actionInProgress}
        class="icon-btn action-disabled"
        aria-label={$t("attachments.manager.close")}
      >
        <X size={20} />
      </button>
    </div>

    <div class="dialog-section dialog-top">
      <div class="files__summary">
        <button
          type="button"
          onclick={selectAll}
          disabled={actionInProgress}
          class="btn btn-outline btn-md flex-space"
        >
          <SquareCheck size={16} />
          {$t("attachments.manager.selectAll")}
        </button>

        <button
          type="button"
          onclick={deselectAll}
          disabled={actionInProgress}
          class="btn btn-outline btn-md flex-space"
        >
          <SquareX size={16} />
          {$t("common.deselect")}
        </button>

        <button
          type="button"
          onclick={deleteSelected}
          disabled={$selectedFilesCount === 0 || actionInProgress}
          class="btn btn-danger btn-md flex-space"
        >
          <Trash2 size={16} />
          {$t("prompts.deleteSelectedHint")}
        </button>

        <button
          type="button"
          onclick={() => fileInput?.click()}
          disabled={actionInProgress}
          class="btn btn-primary btn-md flex-space"
        >
          <Upload size={16} />
          {$t("attachments.uploadShort")}
        </button>
      </div>

      {#if errorMessage}
        <div class="files__error">
          <CircleAlert size={14} class="message-icon" />
          <span>{errorMessage}</span>
        </div>
      {/if}
    </div>

    <div
      use:dropzone={handleFilesSelected}
      class="files__dropzone dialog-padded"
    >
      {#if $attachedFiles.length === 0}
        <div class="dialog-empty">
          <FolderOpen size={48} class="files__icon" />
          <p class="files__heading">
            {$t("attachments.manager.empty")}
          </p>
          <p class="files__hint">
            {$t("attachments.manager.emptyHint")}
          </p>
        </div>
      {:else}
        <div class="files__grid">
          {#each $attachedFiles as file (file.id)}
            <FileItem
              {file}
              allFiles={$attachedFiles}
              isSelected={$selectedFileIds.has(file.id)}
              onToggleSelect={toggleSelect}
              onRemove={removeFile}
              onPreview={openPreview}
            />
          {/each}
        </div>
      {/if}
    </div>
  </ModalShell>
{/if}

<input
  bind:this={fileInput}
  type="file"
  multiple
  class="is-hidden"
  onchange={handleFileInputChange}
  accept="image/*,.txt,.md,.py,.js,.html,.css,.json,.xml,.csv,.sql,.java,.cpp,.c,.h,.php,.rb,.go,.rs,.ts,.jsx,.tsx,.yaml,.yml,.svelte,.gd"
/>

<FilePreviewModal file={previewFile} onClose={closePreview} />

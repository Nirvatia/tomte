<script lang="ts">
  import { logError } from "$lib/log";
  import { t } from "$lib/i18n";
  import { notifyUndo } from "$lib/notify";
  import { dropzone } from "$lib/actions/dropzone";

  import {
    ChevronDown,
    ChevronRight,
    CircleAlert,
    FolderOpen,
    Paperclip,
    Trash2,
    Upload,
  } from "@lucide/svelte";

  import Checkbox from "../ui/Checkbox.svelte";
  import FileItem from "../attachments/FileItem.svelte";
  import FilePreviewModal from "../attachments/FilePreviewModal.svelte";

  import type { AttachedFile } from "../../types";

  import { requestConfirm } from "../../stores/confirm";
  import {
    attachedFiles,
    isFileManagerOpen,
    selectedFileIds,
    selectedFilesCount,
    totalFilesCount,
  } from "../../stores";

  import { getErrorMessage } from "../../utils";
  import { processFile } from "../../utils/files";
  import {
    addAttachmentsToProject,
    removeAttachmentWithUndo,
    removeAttachmentsFromProject,
  } from "../../utils/projectActions";

  interface Props {
    onInsertPlaceholder?: (file: AttachedFile) => void;
  }

  let { onInsertPlaceholder = () => {} }: Props = $props();

  let isAttachmentsSectionOpen = $state(
    globalThis.localStorage?.getItem("tomte:isAttachmentsSectionOpen") !==
      "false",
  );
  $effect(() =>
    globalThis.localStorage?.setItem(
      "tomte:isAttachmentsSectionOpen",
      String(isAttachmentsSectionOpen),
    ),
  );
  let attachmentPreviewFile = $state<AttachedFile | null>(null);
  let attachmentFileInput = $state<HTMLInputElement | null>(null);
  let actionInProgress = $state(false);
  let errorMessage = $state<string | null>(null);

  const selectedAttachmentIds = $derived(
    new Set(
      $attachedFiles
        .filter((file) => $selectedFileIds.has(file.id))
        .map((file) => file.id),
    ),
  );

  const isAllAttachmentsSelected = $derived(
    $totalFilesCount > 0 && $selectedFilesCount === $totalFilesCount,
  );

  const isPartialAttachmentsSelected = $derived(
    $selectedFilesCount > 0 && $selectedFilesCount < $totalFilesCount,
  );

  async function handleAttachmentsFilesSelected(files: File[]) {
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

  function handleAttachmentFileInputChange(event: Event) {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      void handleAttachmentsFilesSelected(Array.from(input.files));
      input.value = "";
    }
  }

  function toggleAttachmentSelect(id: string) {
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

  async function removeAttachmentFile(id: string) {
    if (actionInProgress) return;
    actionInProgress = true;
    errorMessage = null;

    try {
      const name =
        $attachedFiles.find((f) => f.id === id)?.name ??
        $t("attachments.fallbackName");
      const undo = await removeAttachmentWithUndo(id);
      if (undo) notifyUndo($t("attachments.deleted", { name }), undo);
    } catch (error) {
      logError("Failed to remove attachment", error);
      errorMessage = getErrorMessage(error, $t("attachments.errors.delete"));
    } finally {
      actionInProgress = false;
    }
  }

  function openAttachmentPreview(file: AttachedFile) {
    attachmentPreviewFile = file;
  }

  function closeAttachmentPreview() {
    attachmentPreviewFile = null;
  }

  function selectAllAttachments() {
    selectedFileIds.set(new Set($attachedFiles.map((f) => f.id)));
  }

  function deselectAllAttachments() {
    selectedFileIds.set(new Set());
  }

  function toggleSelectAllAttachments() {
    if (isAllAttachmentsSelected) {
      deselectAllAttachments();
    } else {
      selectAllAttachments();
    }
  }

  async function deleteSelectedAttachments() {
    if (actionInProgress) return;
    const idsToDelete = selectedAttachmentIds;
    if (idsToDelete.size === 0) return;

    const count = idsToDelete.size;
    const confirmed = await requestConfirm({
      title: $t("attachments.deleteMany.title"),
      message: $t("attachments.deleteMany.message", { count }),
      confirmText: $t("common.delete"),
      cancelText: $t("common.cancel"),
      danger: true,
    });

    if (!confirmed) return;

    actionInProgress = true;
    errorMessage = null;

    try {
      await removeAttachmentsFromProject(idsToDelete);
    } catch (error) {
      logError("Failed to delete selected attachments", error);
      errorMessage = getErrorMessage(
        error,
        $t("attachments.errors.deleteMany"),
      );
    } finally {
      actionInProgress = false;
    }
  }
</script>

<div data-tour="attachments" class="tree-section section-block">
  <button
    type="button"
    onclick={() => (isAttachmentsSectionOpen = !isAttachmentsSectionOpen)}
    class="tree-section-header section-toggle"
  >
    {#if isAttachmentsSectionOpen}
      <ChevronDown size={12} />
    {:else}
      <ChevronRight size={12} />
    {/if}
    <span>{$t("attachments.section")}</span>
    <span class="section-count">
      {$totalFilesCount}
    </span>
  </button>

  {#if isAttachmentsSectionOpen}
    <div class="attachment-actions">
      <button
        type="button"
        onclick={() => attachmentFileInput?.click()}
        disabled={actionInProgress}
        class="tree-section__tool"
        title={$t("attachments.upload")}
        aria-label={$t("attachments.upload")}
      >
        <Upload size={18} />
      </button>
      <button
        type="button"
        onclick={() => isFileManagerOpen.set(true)}
        disabled={actionInProgress}
        class="tree-section__tool"
        title={$t("attachments.openManager")}
        aria-label={$t("attachments.openManager")}
      >
        <FolderOpen size={18} />
      </button>
      <div class="flex-space"></div>

      {#if $totalFilesCount > 0}
        {#if selectedAttachmentIds.size > 0}
          <button
            type="button"
            onclick={deleteSelectedAttachments}
            disabled={actionInProgress}
            class="attachments__remove"
            title={$t("prompts.deleteSelectedHint")}
            aria-label={$t("attachments.deleteSelected")}
          >
            <Trash2 size={14} />
            <span class="attachments__stats">{selectedAttachmentIds.size}</span>
          </button>
        {/if}

        <div class="attachments__controls" title={$t("attachments.selectAll")}>
          <Checkbox
            checked={isAllAttachmentsSelected}
            indeterminate={isPartialAttachmentsSelected}
            onToggle={toggleSelectAllAttachments}
            ariaLabel={$t("attachments.selectAll")}
          />
        </div>
      {/if}
    </div>

    {#if errorMessage}
      <div class="section-error">
        <CircleAlert size={14} class="message-icon" />
        <span>{errorMessage}</span>
      </div>
    {/if}

    <div
      use:dropzone={handleAttachmentsFilesSelected}
      class="attachments__dropzone"
    >
      {#if $attachedFiles.length === 0}
        <div class="empty-drop">
          <Paperclip size={14} class="attachments__icon" />
          <p class="attachments__description">
            <span class="attachments__emphasis">{$t("attachments.empty")}</span>
            — {$t("attachments.emptyHint")}
          </p>
          <button
            type="button"
            onclick={() => attachmentFileInput?.click()}
            disabled={actionInProgress}
            class="btn btn-ghost btn-sm fixed-size"
          >
            <Upload size={14} />
            {$t("attachments.uploadShort")}
          </button>
        </div>
      {:else}
        <div class="attachments__list">
          {#each $attachedFiles as file (file.id)}
            <FileItem
              {file}
              allFiles={$attachedFiles}
              isSelected={$selectedFileIds.has(file.id)}
              onToggleSelect={toggleAttachmentSelect}
              onRemove={removeAttachmentFile}
              onPreview={openAttachmentPreview}
              {onInsertPlaceholder}
            />
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  <input
    bind:this={attachmentFileInput}
    type="file"
    multiple
    class="is-hidden"
    onchange={handleAttachmentFileInputChange}
    accept="image/*,.txt,.md,.py,.js,.html,.css,.json,.xml,.csv,.sql,.java,.cpp,.c,.h,.php,.rb,.go,.rs,.ts,.jsx,.tsx,.yaml,.yml,.svelte,.gd"
  />
</div>

<FilePreviewModal
  file={attachmentPreviewFile}
  onClose={closeAttachmentPreview}
/>

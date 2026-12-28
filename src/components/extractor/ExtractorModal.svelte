<script lang="ts">
  import ModalShell from "../ui/ModalShell.svelte";
  import { t } from "$lib/i18n";
  import { downloadBlob } from "../../utils/export/common";
  import {
    Archive,
    Download,
    Eye,
    FolderOutput,
    Pencil,
    Plus,
    FileOutput,
    Trash2,
    X,
  } from "@lucide/svelte";

  import { isExtractorOpen } from "../../stores";
  import type { ExtractedFile } from "../../utils/extractor";
  import {
    convertToAttachedFile,
    createZipBlob,
    downloadFile,
    extractFilesFromMarkdown,
  } from "../../utils/extractor";
  import { isFolderWriteSupported } from "../../utils/fileWriter";
  import { addAttachmentsToProject } from "../../utils/projectActions";
  import ApplyToFolderModal from "./ApplyToFolderModal.svelte";

  let markdownInput = $state("");
  let extractedFiles = $state<ExtractedFile[]>([]);
  let previewFile = $state<ExtractedFile | null>(null);
  let editingIndex = $state<number | null>(null);
  let editName = $state("");
  let applyOpen = $state(false);

  function close() {
    isExtractorOpen.set(false);
  }

  function handleExtract() {
    if (!markdownInput.trim()) return;
    extractedFiles = extractFilesFromMarkdown(markdownInput);
  }

  function handleRename(index: number) {
    editingIndex = index;
    editName = extractedFiles[index].name;
  }

  function saveRename() {
    if (editingIndex !== null && editName.trim()) {
      extractedFiles[editingIndex].name = editName.trim();
      extractedFiles = [...extractedFiles];
    }
    editingIndex = null;
    editName = "";
  }

  function cancelRename() {
    editingIndex = null;
    editName = "";
  }

  function handleRemove(index: number) {
    extractedFiles = extractedFiles.filter((_, i) => i !== index);
  }

  function handleDownload(index: number) {
    downloadFile(extractedFiles[index].code, extractedFiles[index].name);
  }

  function handleDownloadAll() {
    const blob = createZipBlob(extractedFiles);
    downloadBlob(blob, "extracted_files.zip");
  }

  async function handleAddToAttachments() {
    const newFiles = extractedFiles.map(convertToAttachedFile);
    await addAttachmentsToProject(newFiles);
    close();
  }

  function handlePreview(file: ExtractedFile) {
    previewFile = file;
  }

  function closePreview() {
    previewFile = null;
  }
</script>

{#if $isExtractorOpen}
  <ModalShell
    label={$t("extractor.dialog")}
    onClose={close}
    width="dialog-wide"
    panelClass="extractor__panel"
  >
    <div class="dialog-heading">
      <span class="dialog-emblem"><FileOutput size={20} /></span>
      <div class="flex-content">
        <h2>
          {$t("extractor.dialog")}
        </h2>
        <p class="item-description">
          {$t("extractor.subtitle")}
        </p>
      </div>
      <button
        type="button"
        onclick={close}
        class="icon-btn"
        aria-label={$t("common.close")}
      >
        <X size={20} />
      </button>
    </div>

    <div class="extractor__content">
      <div class="extractor__pane-header">
        <span class="extractor__pane-title">
          {$t("extractor.step1")}
        </span>
        <button
          type="button"
          onclick={handleExtract}
          disabled={!markdownInput.trim()}
          class="btn btn-primary btn-sm"
        >
          {$t("extractor.parse")}
        </button>
      </div>
      <div class="extractor__source">
        <textarea
          id="markdown-input"
          bind:value={markdownInput}
          placeholder={$t("extractor.inputPlaceholder")}
          class="input extractor__input"
          aria-label={$t("extractor.input")}></textarea>
      </div>
    </div>

    <div class="extractor__results">
      <div class="extractor__pane-header">
        <span class="extractor__pane-title">
          {$t("extractor.step2")}
          <span class="tone-bright">({extractedFiles.length})</span>
        </span>
        {#if extractedFiles.length > 0}
          <div class="inline-actions">
            <button
              type="button"
              onclick={handleDownloadAll}
              class="btn btn-outline btn-sm"
            >
              <Archive size={13} />
              {$t("extractor.downloadZip")}
            </button>
            <!-- Этап 10.5: запись в папку (File System Access API). -->
            {#if isFolderWriteSupported()}
              <button
                type="button"
                onclick={() => (applyOpen = true)}
                class="btn btn-outline btn-sm"
              >
                <FolderOutput size={13} />
                {$t("extractor.apply")}
              </button>
            {/if}
            <button
              type="button"
              onclick={handleAddToAttachments}
              class="btn btn-primary btn-sm"
            >
              <Plus size={13} />
              {$t("extractor.addToAttachments")}
            </button>
          </div>
        {/if}
      </div>
      <div class="extractor__list">
        {#if extractedFiles.length === 0}
          <div class="extractor__empty">
            <Plus size={40} class="placeholder-icon" />
            <p class="empty-heading">
              {$t("extractor.empty")}
            </p>
            <p class="extractor__hint">
              {$t("extractor.emptyHint")}
            </p>
          </div>
        {:else}
          <div class="stacked-list">
            {#each extractedFiles as file, index (file.id)}
              <div class="extractor__item">
                <div class="extractor__icon">
                  <span class="extractor__extension">
                    {file.lang.toUpperCase()}
                  </span>
                </div>
                <div class="flex-content">
                  {#if editingIndex === index}
                    <input
                      bind:value={editName}
                      onkeydown={(event) => {
                        event.stopPropagation();
                        if (event.key === "Enter") saveRename();
                        if (event.key === "Escape") cancelRename();
                      }}
                      class="input input-sm full-width"
                    />
                  {:else}
                    <p class="item-title">
                      {file.name}
                    </p>
                    <p class="extractor__detail">
                      {$t("common.chars", { count: file.code.length })}
                    </p>
                  {/if}
                </div>
                <div class="extractor__actions">
                  {#if editingIndex === index}
                    <button
                      type="button"
                      onclick={saveRename}
                      class="icon-btn extractor__save"
                      title={$t("common.save")}
                    >
                      <Plus size={16} />
                    </button>
                    <button
                      type="button"
                      onclick={cancelRename}
                      class="icon-btn"
                      title={$t("common.cancel")}
                    >
                      <X size={16} />
                    </button>
                  {:else}
                    <button
                      type="button"
                      onclick={() => handlePreview(file)}
                      class="icon-btn"
                      title={$t("common.view")}
                    >
                      <Eye size={16} />
                    </button>
                    <button
                      type="button"
                      onclick={() => handleRename(index)}
                      class="icon-btn"
                      title={$t("common.rename")}
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      type="button"
                      onclick={() => handleDownload(index)}
                      class="icon-btn"
                      title={$t("common.download")}
                    >
                      <Download size={16} />
                    </button>
                    <button
                      type="button"
                      onclick={() => handleRemove(index)}
                      class="icon-btn danger"
                      title={$t("common.delete")}
                    >
                      <Trash2 size={16} />
                    </button>
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </ModalShell>
{/if}

{#if previewFile}
  <ModalShell
    label={$t("extractor.previewFile", { name: previewFile.name })}
    onClose={closePreview}
    width="dialog-expanded"
    panelClass="dialog-column"
  >
    <div class="file-header dialog-top">
      <div>
        <h3 class="file-heading">
          {previewFile.name}
        </h3>
        <p class="file-meta">
          <span class="metric-value">
            {previewFile.lang.toUpperCase()}
          </span>
          · {$t("common.chars", { count: previewFile.code.length })}
        </p>
      </div>
      <button
        type="button"
        onclick={closePreview}
        class="icon-btn"
        aria-label={$t("extractor.closePreview")}
      >
        <X size={20} />
      </button>
    </div>
    <div class="extractor__body dialog-padded">
      <pre class="code-sample">
          {previewFile.code}
        </pre>
    </div>
  </ModalShell>
{/if}

{#if applyOpen}
  <ApplyToFolderModal
    files={extractedFiles}
    onClose={() => (applyOpen = false)}
  />
{/if}

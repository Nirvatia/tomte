<script lang="ts">
  import ModalShell from "../ui/ModalShell.svelte";
  import { t } from "$lib/i18n";
  import { FileText, Image as ImageIcon, X } from "@lucide/svelte";

  import type { AttachedFile } from "../../types";

  interface Props {
    file?: AttachedFile | null;
    onClose?: () => void;
  }

  let { file = null, onClose = () => {} }: Props = $props();
</script>

{#if file}
  <ModalShell
    label={$t("files.previewOf", { name: file.name })}
    {onClose}
    width="dialog-expanded"
    panelClass="dialog-column"
  >
    <div class="file-header dialog-top">
      <div class="file-preview__title">
        {#if file.type === "image"}
          <div class="file-preview__text-icon">
            <ImageIcon size={20} class="tone-bright" />
          </div>
        {:else}
          <div class="file-preview__binary-icon">
            <FileText size={20} class="tone--success" />
          </div>
        {/if}

        <div>
          <h2 class="file-heading">
            {file.name}
          </h2>
          <p class="file-meta">
            {file.type === "image"
              ? $t("files.typeImage")
              : file.type === "binary"
                ? $t("tree.file")
                : $t("files.typeText")} ·
            {$t("files.bytes", { count: file.size })}
          </p>
        </div>
      </div>

      <button
        type="button"
        onclick={onClose}
        class="icon-btn"
        aria-label={$t("files.closePreview")}
      >
        <X size={20} />
      </button>
    </div>

    <div class="file-preview__body dialog-padded">
      {#if file.type === "image" && file.dataUrl}
        <div class="file-preview__center">
          <img src={file.dataUrl} alt={file.name} class="file-preview__image" />
        </div>
      {:else if file.type === "text" && typeof file.content === "string"}
        <pre class="code-sample">{file.content}</pre>
      {:else}
        <div class="dialog-empty">
          <p class="empty-heading">
            {$t("files.noContent")}
          </p>
          <p class="file-preview__caption">
            {#if file.type === "binary"}
              {$t("files.binaryNote")}
            {:else}
              {$t("files.metadataNote")}
            {/if}
          </p>
        </div>
      {/if}
    </div>
  </ModalShell>
{/if}

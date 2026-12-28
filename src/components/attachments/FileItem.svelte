<script lang="ts">
  import { t } from "$lib/i18n";
  import { CircleAlert, Eye, FileText, Link, Trash2 } from "@lucide/svelte";

  import Checkbox from "../ui/Checkbox.svelte";

  import type { AttachedFile } from "../../types";

  import { formatFileSize } from "../../utils";
  import { getPlaceholderIndex, getPlaceholderPrefix } from "../../utils/files";

  interface Props {
    file: AttachedFile;
    allFiles?: AttachedFile[];
    isSelected?: boolean;
    onToggleSelect?: (id: string) => void;
    onRemove?: (id: string) => void;
    onPreview?: (file: AttachedFile) => void;
    onInsertPlaceholder?: (file: AttachedFile) => void;
  }

  let {
    file,
    allFiles = [],
    isSelected = false,
    onToggleSelect = () => {},
    onRemove = () => {},
    onPreview = () => {},
    onInsertPlaceholder = () => {},
  }: Props = $props();

  const prefix = $derived(getPlaceholderPrefix(file));
  const placeholderIndex = $derived(getPlaceholderIndex(file, allFiles));

  const badgeColor = $derived(
    file.type === "image" ? "file-item__text-type" : "file-item__binary-type",
  );

  const hasContent = $derived(
    file.type === "image"
      ? Boolean(file.dataUrl)
      : file.type === "text" && typeof file.content === "string",
  );

  function handleCheckboxClick(event: Event) {
    event.stopPropagation();
    onToggleSelect(file.id);
  }

  function handleRemoveClick(event: Event) {
    event.stopPropagation();
    onRemove(file.id);
  }

  function handlePreviewClick(event: Event) {
    event.stopPropagation();
    onPreview(file);
  }

  function handleInsertPlaceholderClick(event: Event) {
    event.stopPropagation();
    onInsertPlaceholder(file);
  }
</script>

<div
  class="file-item__row {isSelected ? 'surface-selected' : 'file-item__idle'}"
>
  <div class="fixed-size">
    <Checkbox
      checked={isSelected}
      onToggle={handleCheckboxClick}
      ariaLabel={$t("prompts.selectFile", { name: file.name })}
    />
  </div>

  <div class="file-item__thumbnail">
    {#if file.type === "image" && file.dataUrl}
      <img src={file.dataUrl} alt={file.name} class="file-item__image" />
    {:else}
      <FileText size={20} class="tone-bright" />
    {/if}
  </div>

  <div class="flex-content">
    <button
      type="button"
      class="file-item__name"
      onclick={handleInsertPlaceholderClick}
      title={$t("tree.insertRef")}
    >
      {file.name}
    </button>

    <div class="file-item__meta">
      <p class="muted-caption">
        {formatFileSize(file.size)}
      </p>

      <span class="file-item__badge {badgeColor}">
        {prefix}_{placeholderIndex}
      </span>

      {#if !hasContent}
        <span
          class="file-item__warning"
          title={$t("files.metadataOnlyHint")}
          aria-label={$t("files.metadataOnly")}
        >
          <CircleAlert size={12} />
        </span>
      {/if}
    </div>
  </div>

  <div class="file-item__actions">
    <button
      type="button"
      onclick={handleInsertPlaceholderClick}
      class="file-action"
      title={$t("tree.insertRef")}
      aria-label={$t("tree.insertRefTo", { name: file.name })}
    >
      <Link size={16} />
    </button>

    <button
      type="button"
      onclick={handlePreviewClick}
      class="file-action"
      title={$t("files.view")}
      aria-label={$t("files.viewNamed", { name: file.name })}
    >
      <Eye size={16} />
    </button>

    <button
      type="button"
      onclick={handleRemoveClick}
      class="file-item__delete"
      title={$t("files.delete")}
      aria-label={$t("files.deleteNamed", { name: file.name })}
    >
      <Trash2 size={16} />
    </button>
  </div>
</div>

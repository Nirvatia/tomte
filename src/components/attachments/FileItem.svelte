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
    file.type === "image"
      ? "text-[var(--accent-hover)] bg-[var(--accent-dim)]"
      : "text-[var(--success)] bg-[var(--success)]/10",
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
  class="group flex items-center gap-3 rounded-md p-3 transition-all duration-150 {isSelected
    ? 'bg-[var(--accent-dim)]'
    : 'bg-[var(--bg-light)] hover:bg-[var(--bg-lighter)] hover:shadow-sm'}"
>
  <div class="shrink-0">
    <Checkbox
      checked={isSelected}
      onToggle={handleCheckboxClick}
      ariaLabel={$t("prompts.selectFile", { name: file.name })}
    />
  </div>

  <div
    class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[var(--bg-darkest)]"
  >
    {#if file.type === "image" && file.dataUrl}
      <img
        src={file.dataUrl}
        alt={file.name}
        class="h-full w-full object-cover"
      />
    {:else}
      <FileText size={20} class="text-[var(--accent-hover)]" />
    {/if}
  </div>

  <div class="min-w-0 flex-1">
    <button
      type="button"
      class="block max-w-full truncate text-left text-ui font-medium text-[var(--text-primary)] hover:text-[var(--accent-hover)]"
      onclick={handleInsertPlaceholderClick}
      title={$t("tree.insertRef")}
    >
      {file.name}
    </button>

    <div class="mt-[3px] flex items-center gap-2">
      <p class="text-caption text-[var(--text-tertiary)]">
        {formatFileSize(file.size)}
      </p>

      <span class="rounded px-1.5 py-0.5 font-mono text-caption {badgeColor}">
        {prefix}_{placeholderIndex}
      </span>

      {#if !hasContent}
        <span
          class="inline-flex items-center text-[var(--warning)]"
          title={$t("files.metadataOnlyHint")}
          aria-label={$t("files.metadataOnly")}
        >
          <CircleAlert size={12} />
        </span>
      {/if}
    </div>
  </div>

  <div
    class="flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
  >
    <button
      type="button"
      onclick={handleInsertPlaceholderClick}
      class="rounded-sm p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-lighter)] hover:text-[var(--text-primary)]"
      title={$t("tree.insertRef")}
      aria-label={$t("tree.insertRefTo", { name: file.name })}
    >
      <Link size={16} />
    </button>

    <button
      type="button"
      onclick={handlePreviewClick}
      class="rounded-sm p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-lighter)] hover:text-[var(--text-primary)]"
      title={$t("files.view")}
      aria-label={$t("files.viewNamed", { name: file.name })}
    >
      <Eye size={16} />
    </button>

    <button
      type="button"
      onclick={handleRemoveClick}
      class="rounded-sm p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--error)]/10 hover:text-[var(--error)]"
      title={$t("files.delete")}
      aria-label={$t("files.deleteNamed", { name: file.name })}
    >
      <Trash2 size={16} />
    </button>
  </div>
</div>

<script lang="ts">
  import { t } from "$lib/i18n";
  import { Pencil, Plus, Star, TextQuote } from "@lucide/svelte";

  import type { Editor } from "@tiptap/core";
  import type { Tag } from "../../types";

  import { tagsVersion } from "../../stores";

  import TagCreateModal from "./TagCreateModal.svelte";

  import { addTag, loadTags, sortTags, updateTag } from "../../utils/tags";

  interface Props {
    editor?: Editor | null;
  }

  let { editor = null }: Props = $props();

  let tags = $state<Tag[]>([]);
  let isCreateModalOpen = $state(false);
  let editingTag = $state<Tag | null>(null);

  function refreshTags() {
    tags = loadTags();
  }

  // Перечитываем теги при каждой смене версии (теги лежат в localStorage).
  $effect(() => {
    void $tagsVersion;
    refreshTags();
  });

  const sortedTags = $derived(sortTags(tags));

  function applyTag(tag: Tag) {
    if (!editor) return;
    const currentText = editor.getText();
    const prefix =
      currentText.length > 0 && !currentText.endsWith("\n") ? "\n" : "";
    const textToInsert = prefix + tag.value + "\n";
    editor.chain().focus().insertContent(textToInsert).run();
  }

  function handleCreate(name: string, value: string) {
    addTag(name, value);
    refreshTags();
    tagsVersion.update((v) => v + 1);
  }

  function handleEdit(event: MouseEvent, tag: Tag) {
    event.stopPropagation();
    editingTag = tag;
    isCreateModalOpen = true;
  }

  function handleUpdate(id: string, name: string, value: string) {
    updateTag(id, name, value);
    refreshTags();
    tagsVersion.update((v) => v + 1);
  }

  function handleCloseModal() {
    isCreateModalOpen = false;
    editingTag = null;
    refreshTags();
  }
</script>

<div class="quick-title">{$t("workspace.quick")}</div>
<div data-tour="tags" class="quick-tags">
  {#each sortedTags as tag (tag.id)}
    <div
      class="group inline-flex select-none items-center gap-1 rounded-md px-3 py-1.5 text-xs font-medium transition-all {tag.favorite
        ? 'bg-[var(--accent-dim)] text-[var(--text-primary)]'
        : 'bg-[var(--bg-light)] text-[var(--text-secondary)] hover:bg-[var(--bg-lighter)] hover:text-[var(--text-primary)]'}"
    >
      {#if tag.favorite}
        <Star
          size={11}
          class="shrink-0 fill-[var(--accent)] text-[var(--accent)]"
        />
      {:else}<TextQuote size={16} class="tag-glyph" />{/if}
      <button
        type="button"
        onclick={() => applyTag(tag)}
        class="tag-insert max-w-44 flex-1 truncate text-left"
        title={$t("tags.panelHint")}
        aria-label={$t("tags.addToPrompt", { name: tag.name })}
      >
        {tag.name}
      </button>
      <button
        type="button"
        onclick={(event) => handleEdit(event, tag)}
        class="tag-pencil rounded p-0.5 ml-3 leading-none text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-lighter)] hover:text-[var(--accent)] group-hover:text-[var(--text-secondary)]"
        aria-label={$t("tags.editTag", { name: tag.name })}
      >
        <Pencil size={14} />
      </button>
    </div>
  {/each}

  <button
    type="button"
    onclick={() => (isCreateModalOpen = true)}
    class="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-dim)] px-3 py-1.5 text-xs font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent-dim)] hover:text-[var(--accent)]"
  >
    <Plus size={14} />
    {$t("tags.new")}
  </button>
</div>

<TagCreateModal
  isOpen={isCreateModalOpen}
  onClose={handleCloseModal}
  onCreate={handleCreate}
  onUpdate={handleUpdate}
  {editingTag}
/>

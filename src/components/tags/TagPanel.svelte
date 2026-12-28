<script lang="ts">
  import { insertTag } from "$lib/tiptap/tag";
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
    insertTag(editor, tag.value);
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
      class="quick-tag__item {tag.favorite
        ? 'selected-row'
        : 'quick-tag__idle'}"
    >
      {#if tag.favorite}
        <Star size={11} class="quick-tag__favorite" />
      {:else}<TextQuote size={16} class="tag-glyph" />{/if}
      <button
        type="button"
        onclick={() => applyTag(tag)}
        class="tag-insert"
        title={$t("tags.panelHint")}
        aria-label={$t("tags.addToPrompt", { name: tag.name })}
      >
        {tag.name}
      </button>
      <button
        type="button"
        onclick={(event) => handleEdit(event, tag)}
        class="tag-pencil"
        aria-label={$t("tags.editTag", { name: tag.name })}
      >
        <Pencil size={14} />
      </button>
    </div>
  {/each}

  <button
    type="button"
    onclick={() => (isCreateModalOpen = true)}
    class="quick-tag__add"
    aria-label={$t("tags.new")}
    title={$t("tags.new")}
  >
    <Plus size={14} />
    <span>{$t("tags.new")}</span>
  </button>
</div>

<TagCreateModal
  isOpen={isCreateModalOpen}
  onClose={handleCloseModal}
  onCreate={handleCreate}
  onUpdate={handleUpdate}
  {editingTag}
/>

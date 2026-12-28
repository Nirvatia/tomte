<script lang="ts">
  import { t } from "$lib/i18n";
  import { notifyUndo } from "$lib/notify";
  import {
    Plus,
    Search,
    Star,
    Tag as TagIcon,
    Trash2,
    X,
  } from "@lucide/svelte";

  import type { Editor } from "@tiptap/core";
  import type { Tag } from "../../types";

  import { isTagManagerOpen, tagsVersion } from "../../stores";
  import { requestConfirm } from "../../stores/confirm";

  import Checkbox from "../ui/Checkbox.svelte";
  import ModalShell from "../ui/ModalShell.svelte";
  import TagForm from "./TagForm.svelte";
  import TagRow from "./TagRow.svelte";

  import {
    addTag,
    loadTags,
    removeTags,
    removeTagWithUndo,
    sortTags,
    toggleFavorite,
    updateTag,
  } from "../../utils/tags";

  interface Props {
    editor?: Editor | null;
  }

  let { editor = null }: Props = $props();

  let tags = $state<Tag[]>([]);
  let searchQuery = $state("");
  let showOnlyFavorites = $state(false);
  let selectedIds = $state<Set<string>>(new Set());

  let isFormMode = $state(false);
  /** Тег в форме правки; null — создание нового. */
  let formTag = $state<Tag | null>(null);

  $effect(() => {
    if ($isTagManagerOpen) {
      refresh();
      searchQuery = "";
      selectedIds = new Set();
      showOnlyFavorites = false;
      closeForm();
    }
  });

  function refresh() {
    tags = loadTags();
  }

  function bumpTagsVersion() {
    tagsVersion.update((v) => v + 1);
  }

  const filteredTags = $derived(
    sortTags(
      tags.filter((t) => {
        if (showOnlyFavorites && !t.favorite) return false;
        if (!searchQuery.trim()) return true;
        return t.name.toLowerCase().includes(searchQuery.trim().toLowerCase());
      }),
    ),
  );

  const selectedCount = $derived(selectedIds.size);
  const favoritesCount = $derived(tags.filter((t) => t.favorite).length);
  const allFilteredSelected = $derived(
    filteredTags.length > 0 && filteredTags.every((t) => selectedIds.has(t.id)),
  );
  const someFilteredSelected = $derived(
    !allFilteredSelected && filteredTags.some((t) => selectedIds.has(t.id)),
  );

  function close() {
    isTagManagerOpen.set(false);
  }

  // Escape сначала закрывает форму тега, потом сам менеджер.
  function handleEscape() {
    if (isFormMode) {
      closeForm();
    } else {
      close();
    }
  }

  function openCreateForm() {
    formTag = null;
    isFormMode = true;
  }

  function openEditForm(tag: Tag) {
    formTag = tag;
    isFormMode = true;
  }

  function closeForm() {
    isFormMode = false;
    formTag = null;
  }

  function handleFormSubmit(name: string, value: string) {
    if (formTag) {
      updateTag(formTag.id, name, value);
    } else {
      addTag(name, value);
    }
    closeForm();
    refresh();
    bumpTagsVersion();
  }

  function toggleSelect(id: string) {
    selectedIds = new Set(selectedIds);
    if (selectedIds.has(id)) {
      selectedIds.delete(id);
    } else {
      selectedIds.add(id);
    }
  }

  function toggleSelectAll() {
    if (allFilteredSelected) {
      const filteredIds = new Set(filteredTags.map((t) => t.id));
      selectedIds = new Set(
        [...selectedIds].filter((id) => !filteredIds.has(id)),
      );
    } else {
      const merged = new Set(selectedIds);
      for (const t of filteredTags) {
        merged.add(t.id);
      }
      selectedIds = merged;
    }
  }

  function deselectAll() {
    selectedIds = new Set();
  }

  async function handleDeleteSelected() {
    if (selectedCount === 0) return;
    const confirmed = await requestConfirm({
      title: $t("tags.deleteMany.title"),
      message: $t("tags.deleteMany.message", { count: selectedCount }),
      confirmText: $t("common.delete"),
      cancelText: $t("common.cancel"),
      danger: true,
    });
    if (!confirmed) return;
    removeTags(selectedIds);
    selectedIds = new Set();
    refresh();
    bumpTagsVersion();
  }

  // Один тег удаляется сразу, с отменой в уведомлении (решение этапа 5).
  function handleDeleteOne(tag: Tag) {
    const undo = removeTagWithUndo(tag.id);
    selectedIds = new Set([...selectedIds].filter((id) => id !== tag.id));
    refresh();
    bumpTagsVersion();
    if (!undo) return;
    notifyUndo($t("tags.deleted", { name: tag.name }), () => {
      undo();
      refresh();
      bumpTagsVersion();
    });
  }

  function handleToggleFavorite(tag: Tag) {
    toggleFavorite(tag.id);
    refresh();
    bumpTagsVersion();
  }

  function handleApply(tag: Tag) {
    if (!editor) return;
    const currentText = editor.getText();
    const prefix =
      currentText.length > 0 && !currentText.endsWith("\n") ? "\n" : "";
    editor
      .chain()
      .focus()
      .insertContent(prefix + tag.value + "\n")
      .run();
    close();
  }
</script>

{#if $isTagManagerOpen}
  <ModalShell
    label={$t("tags.manager")}
    onClose={close}
    onEscape={handleEscape}
    width={isFormMode ? "max-w-xl" : "max-w-3xl"}
    panelClass="tag-manager flex max-h-[85dvh] flex-col"
  >
    <div class="dialog-heading">
      <span class="dialog-emblem"><TagIcon size={20} /></span>
      <div class="min-w-0 flex-1">
        <h2 id="manager-modal-title">
          {$t(
            isFormMode
              ? formTag
                ? "tags.editTitle"
                : "tags.new"
              : "tags.manager",
          )}
        </h2>
        {#if !isFormMode}
          <p
            class="mt-0.5 flex flex-wrap items-center gap-x-1 text-label text-[var(--text-tertiary)]"
          >
            {$t("common.total")} <strong>{tags.length}</strong>
            {#if favoritesCount > 0}
              <span class="ml-2 text-[var(--apricot)]"
                >{$t("tags.favoritesCount", { count: favoritesCount })}</span
              >
            {/if}
          </p>
        {/if}
      </div>
      <button
        type="button"
        class="icon-btn"
        onclick={close}
        aria-label={$t("tags.closeManager")}><X size={19} /></button
      >
    </div>

    {#if isFormMode}
      <TagForm
        initialName={formTag?.name}
        initialValue={formTag?.value}
        isEditing={Boolean(formTag)}
        rows={7}
        onSubmit={handleFormSubmit}
        onCancel={closeForm}
      />
    {:else}
      <div class="tag-tools">
        <div class="tag-search relative">
          <Search
            size={16}
            class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
          />
          <input
            type="search"
            bind:value={searchQuery}
            placeholder={$t("tags.searchPlaceholder")}
            class="input w-full pl-9"
            aria-label={$t("tags.search")}
          />
        </div>
        <button
          type="button"
          onclick={() => (showOnlyFavorites = !showOnlyFavorites)}
          aria-pressed={showOnlyFavorites}
          title={$t("tags.onlyFavorites")}
          class="btn btn-outline btn-md favorite-filter"
        >
          <Star size={15} class={showOnlyFavorites ? "fill-current" : ""} />
          {$t("tags.favorites")}
        </button>
        <button
          type="button"
          onclick={openCreateForm}
          class="btn btn-primary btn-md"
        >
          <Plus size={16} />{$t("tags.new")}
        </button>
      </div>
      {#if filteredTags.length || selectedCount}
        <div class="selection-tools">
          {#if filteredTags.length}
            <Checkbox
              checked={allFilteredSelected}
              indeterminate={someFilteredSelected}
              onToggle={toggleSelectAll}
              ariaLabel={allFilteredSelected
                ? $t("common.deselect")
                : $t("common.selectAll")}
            >
              {allFilteredSelected
                ? $t("common.deselect")
                : $t("common.selectAll")}
            </Checkbox>
          {/if}
          {#if selectedCount}
            <div class="ml-auto flex items-center gap-1">
              {#if !allFilteredSelected || selectedCount > filteredTags.length}
                <button
                  type="button"
                  onclick={deselectAll}
                  class="icon-btn"
                  aria-label={$t("common.deselect")}
                  title={$t("common.deselect")}><X size={16} /></button
                >
              {/if}
              <button
                type="button"
                onclick={() => void handleDeleteSelected()}
                class="btn btn-danger btn-sm"
              >
                <Trash2 size={14} />{$t("common.deleteCount", {
                  count: selectedCount,
                })}
              </button>
            </div>
          {/if}
        </div>
      {/if}
      <div class="tag-list min-h-0 flex-1 overflow-y-auto">
        {#if filteredTags.length === 0}
          <div class="py-16 text-center">
            <TagIcon size={40} class="mx-auto mb-3 text-[var(--text-dim)]" />
            <p class="text-sm font-medium text-[var(--text-secondary)]">
              {searchQuery.trim() || showOnlyFavorites
                ? $t("common.nothingFound")
                : $t("tags.empty")}
            </p>
            {#if searchQuery.trim() || showOnlyFavorites}
              <p class="mt-1 text-xs text-[var(--text-tertiary)]">
                {$t("tags.tryFilter")}
              </p>
            {:else}
              <p class="mt-1 text-xs text-[var(--text-tertiary)]">
                {$t("tags.emptyHint")}
              </p>
            {/if}
          </div>
        {:else}
          <div class="space-y-1.5">
            {#each filteredTags as tag (tag.id)}
              <TagRow
                {tag}
                selected={selectedIds.has(tag.id)}
                onToggleSelect={() => toggleSelect(tag.id)}
                onToggleFavorite={() => handleToggleFavorite(tag)}
                onApply={() => handleApply(tag)}
                onEdit={() => openEditForm(tag)}
                onDelete={() => void handleDeleteOne(tag)}
              />
            {/each}
          </div>
        {/if}
      </div>
    {/if}
  </ModalShell>
{/if}

<style>
  .tag-tools {
    display: flex;
    gap: 10px;
    padding: 0 24px;
  }
  .tag-search {
    flex: 1;
    min-width: 0;
  }
  .favorite-filter[aria-pressed="true"] {
    color: var(--apricot);
    background: color-mix(in srgb, var(--apricot) 12%, transparent);
  }
  .selection-tools {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-height: 48px;
    padding: 8px 26px 6px;
  }
  .tag-list {
    padding: 0 12px 16px;
  }
  @media (max-width: 620px) {
    .tag-tools {
      flex-wrap: wrap;
      gap: 8px;
      padding: 0 16px;
    }
    .tag-search {
      flex: 1 0 100%;
    }
    .tag-tools .btn {
      flex: 1;
    }
    .selection-tools {
      padding-inline: 16px;
    }
    .tag-list {
      padding-inline: 6px;
    }
  }
</style>

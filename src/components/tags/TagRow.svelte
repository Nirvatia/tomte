<script lang="ts">
  import { t } from "$lib/i18n";
  import { Pencil, Plus, Star, Trash2 } from "@lucide/svelte";

  import Checkbox from "../ui/Checkbox.svelte";
  import type { Tag } from "../../types";

  /** Строка тега в менеджере тегов (этап 15.2). */
  interface Props {
    tag: Tag;
    selected: boolean;
    onToggleSelect: () => void;
    onToggleFavorite: () => void;
    onApply: () => void;
    onEdit: () => void;
    onDelete: () => void;
  }

  let {
    tag,
    selected,
    onToggleSelect,
    onToggleFavorite,
    onApply,
    onEdit,
    onDelete,
  }: Props = $props();

  const favoriteLabel = $derived(
    tag.favorite ? $t("tags.unfavorite") : $t("tags.addFavorite"),
  );
</script>

<div class="tag-row" class:selected>
  <div class="fixed-size">
    <Checkbox
      checked={selected}
      onToggle={onToggleSelect}
      ariaLabel={selected ? $t("common.deselect") : $t("common.select")}
    />
  </div>

  <div class="flex-content">
    <p class="item-title">
      {tag.name}
    </p>
    <p class="tag-entry__description" title={tag.value}>
      {tag.value}
    </p>
  </div>

  <button
    type="button"
    onclick={onToggleFavorite}
    class="tag-entry__star {tag.favorite
      ? 'tag-entry__star--active'
      : 'tag-entry__star--idle'}"
    title={favoriteLabel}
    aria-label={favoriteLabel}
    aria-pressed={tag.favorite}
  >
    <Star size={16} class={tag.favorite ? "star-filled" : ""} />
  </button>

  <div class="row-actions tag-entry__actions">
    <button
      type="button"
      onclick={onApply}
      class="icon-btn tag-entry__edit"
      title={$t("tags.apply")}
      aria-label={$t("tags.applyTag", { name: tag.name })}
    >
      <Plus size={15} />
    </button>
    <button
      type="button"
      onclick={onEdit}
      class="icon-btn"
      title={$t("common.edit")}
      aria-label={$t("tags.editTag", { name: tag.name })}
    >
      <Pencil size={15} />
    </button>
    <button
      type="button"
      onclick={onDelete}
      class="icon-btn danger"
      title={$t("common.delete")}
      aria-label={$t("tags.deleteTag", { name: tag.name })}
    >
      <Trash2 size={15} />
    </button>
  </div>
</div>

<style lang="scss">
  .tag-row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 16px;
    padding: 18px 16px;
    background: var(--field);
    border-radius: 12px;
    transition: background-color 0.15s ease;
  }
  .tag-row:hover,
  .tag-row:focus-within {
    background: var(--hover);
  }
  .tag-row.selected {
    background: var(--selection);
  }
  .tag-row.selected:hover {
    background: var(--selection-hover);
  }
  .row-actions {
    gap: 6px;
  }
  @media (max-width: 620px) {
    .tag-row {
      grid-template-columns: auto minmax(0, 1fr) auto;
      align-items: start;
      padding: 14px 12px;
      gap: 8px;
    }
    .tag-row > div:first-child {
      margin-top: 3px;
    }
    .row-actions {
      grid-column: 2/-1;
      justify-self: end;
    }
    .row-actions :global(button) {
      width: 34px;
      height: 32px;
    }
  }
</style>

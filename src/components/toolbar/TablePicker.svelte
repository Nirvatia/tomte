<script lang="ts">
  import { t } from "$lib/i18n";
  import { Table } from "@lucide/svelte";
  import type { Editor } from "@tiptap/core";

  interface Props {
    editor?: Editor | null;
  }

  let { editor = null }: Props = $props();

  const GRID_SIZE = 8;
  let header = $state(true);
  let isOpen = $state(false);
  let hoveredRow = $state(0);
  let hoveredCol = $state(0);
  let container = $state<HTMLDivElement | null>(null);

  export function show() {
    isOpen = false;
    toggle();
  }
  function toggle() {
    isOpen = !isOpen;
    if (isOpen) {
      hoveredRow = 0;
      hoveredCol = 0;
    }
  }

  function close() {
    isOpen = false;
  }

  function handleCellHover(row: number, col: number) {
    hoveredRow = row;
    hoveredCol = col;
  }

  function handleCellClick(row: number, col: number) {
    if (!editor) return;
    editor
      .chain()
      .insertTable({ rows: row + 1, cols: col + 1, withHeaderRow: header })
      .run();
    editor.view.focus();
    close();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (
      !isOpen ||
      (event.target instanceof HTMLInputElement && event.key !== "Escape")
    )
      return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      hoveredRow = Math.min(hoveredRow + 1, GRID_SIZE - 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      hoveredRow = Math.max(hoveredRow - 1, 0);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      hoveredCol = Math.min(hoveredCol + 1, GRID_SIZE - 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      hoveredCol = Math.max(hoveredCol - 1, 0);
    } else if (event.key === "Enter") {
      event.preventDefault();
      handleCellClick(hoveredRow, hoveredCol);
    }
  }

  function handleClickOutside(event: PointerEvent) {
    if (isOpen && container && !container.contains(event.target as Node)) {
      close();
    }
  }

  function isHighlighted(row: number, col: number): boolean {
    return row <= hoveredRow && col <= hoveredCol;
  }
</script>

<svelte:window onpointerdown={handleClickOutside} onkeydown={handleKeydown} />

<div bind:this={container} class="table-picker popup-anchor">
  <button
    type="button"
    onclick={toggle}
    class="table-insert table-picker__trigger {editor?.isActive('table')
      ? 'tb-active'
      : ''}"
    aria-label={$t("table.insert")}
    title={$t("table.insert")}
    aria-haspopup="dialog"
    aria-expanded={isOpen}
  >
    <Table size={18} />
  </button>
  {#if isOpen}
    <div
      role="dialog"
      aria-label={$t("table.pickSize")}
      class="menu-panel table-picker__panel"
    >
      <div class="table-picker__heading">
        {$t("table.chooseSize")}
      </div>
      <div
        class="table-picker__grid"
        style="grid-template-columns: repeat({GRID_SIZE}, 1fr);"
      >
        {#each Array(GRID_SIZE) as _, row (row)}
          {#each Array(GRID_SIZE) as _, col (col)}
            <button
              type="button"
              onmouseenter={() => handleCellHover(row, col)}
              onclick={() => handleCellClick(row, col)}
              class="table-picker__cell {isHighlighted(row, col)
                ? 'accent-fill'
                : 'table-picker__idle'}"
              aria-label={$t("table.cell", { rows: row + 1, cols: col + 1 })}
            ></button>
          {/each}
        {/each}
      </div>
      <div class="table-picker__dimensions">
        {hoveredRow + 1} × {hoveredCol + 1}
      </div>
      <label class="table-picker__fields"
        ><input type="checkbox" bind:checked={header} />{$t(
          "editing.header",
        )}</label
      >
    </div>
  {/if}
</div>

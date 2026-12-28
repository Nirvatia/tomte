<script lang="ts">
  import { t } from "$lib/i18n";
  import { Columns3, Minus, Rows3, Table2, Trash } from "@lucide/svelte";
  import type { Editor } from "@tiptap/core";

  import {
    addAt,
    selectAxis,
    moveAxis,
    clearCells,
    type tableContext,
  } from "$lib/tiptap/tables";
  import Dropdown from "../ui/Dropdown.svelte";
  import { confirmDeleteTable } from "./editorCommands";

  /**
   * Действия с таблицей под курсором — одной кнопкой с меню: семь кнопок
   * в ряд переполняли тулбар, и «Инструменты» уезжали за край.
   */
  interface Props {
    editor: Editor;
    grid: NonNullable<ReturnType<typeof tableContext>>;
  }

  let { editor, grid }: Props = $props();

  const chain = () => editor?.chain().focus();

  const actions = $derived([
    {
      label: $t("toolbar.rowAbove"),
      icon: Rows3,
      run: () => addAt(editor, "row", false),
    },
    {
      label: $t("toolbar.rowBelow"),
      icon: Rows3,
      iconClass: "rotate-180",
      run: () => addAt(editor, "row", true),
    },
    {
      label: $t("toolbar.colLeft"),
      icon: Columns3,
      run: () => addAt(editor, "col", false),
      separatorBefore: true,
    },
    {
      label: $t("toolbar.colRight"),
      icon: Columns3,
      iconClass: "rotate-180",
      run: () => addAt(editor, "col", true),
    },
    {
      label: $t("editing.row"),
      icon: Rows3,
      run: () => selectAxis(editor, true),
      separatorBefore: true,
    },
    {
      label: $t("editing.column"),
      icon: Columns3,
      run: () => selectAxis(editor, false),
    },
    {
      label: $t("editing.header"),
      icon: Rows3,
      run: () => chain().toggleHeaderRow().run(),
    },
    {
      label: $t("editing.merge"),
      icon: Table2,
      run: () => chain().mergeCells().run(),
      disabled: !grid.cell || !editor.can().mergeCells(),
    },
    {
      label: $t("editing.split"),
      icon: Table2,
      run: () => chain().splitCell().run(),
      disabled: !editor.can().splitCell(),
    },
    {
      label: $t("editing.moveUp"),
      icon: Rows3,
      run: () => moveAxis(editor, true, -1),
      disabled: !grid.top,
      separatorBefore: true,
    },
    {
      label: $t("editing.moveDown"),
      icon: Rows3,
      run: () => moveAxis(editor, true, 1),
      disabled: grid.bottom === grid.height,
    },
    {
      label: $t("editing.moveLeft"),
      icon: Columns3,
      run: () => moveAxis(editor, false, -1),
      disabled: !grid.left,
    },
    {
      label: $t("editing.moveRight"),
      icon: Columns3,
      run: () => moveAxis(editor, false, 1),
      disabled: grid.right === grid.width,
    },
    {
      label: $t("editing.clear"),
      icon: Minus,
      run: () => clearCells(editor),
      separatorBefore: true,
    },
    {
      label: $t("toolbar.deleteRow"),
      disabled: grid.bottom - grid.top === grid.height,
      icon: Minus,
      run: () => chain()?.deleteRow().run(),
      danger: true,
      separatorBefore: true,
    },
    {
      label: $t("toolbar.deleteCol"),
      disabled: grid.right - grid.left === grid.width,
      icon: Minus,
      iconClass: "rotate-90",
      run: () => chain()?.deleteColumn().run(),
      danger: true,
    },
    {
      label: $t("toolbar.deleteTable.button"),
      icon: Trash,
      run: () => void confirmDeleteTable(editor),
      danger: true,
    },
  ]);
</script>

<Dropdown
  label={$t("toolbar.tableActions")}
  align="left"
  widthClass="w-60 max-h-[60dvh] overflow-y-auto"
  triggerClass="table-tools"
>
  {#snippet trigger()}
    <Table2 size={16} aria-hidden="true" />
    <span class="hidden @5xl:inline">{$t("toolbar.table")}</span>
  {/snippet}
  {#each actions as item (item.label)}
    {#if item.separatorBefore}
      <div class="menu-sep"></div>
    {/if}
    <button
      type="button"
      role="menuitem"
      class="menu-item {item.danger ? 'danger' : ''}"
      disabled={item.disabled ?? false}
      onclick={item.run}
    >
      <item.icon size={14} class="shrink-0 {item.iconClass ?? ''}" />
      <span class="flex-1">{item.label}</span>
    </button>
  {/each}
</Dropdown>

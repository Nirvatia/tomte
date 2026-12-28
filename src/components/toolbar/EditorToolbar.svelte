<script lang="ts">
  import { watchTransactions } from "$lib/tiptap/transactions";
  import { listContext, setNumber, toggleListKind } from "$lib/tiptap/lists";
  import { tableContext, addAt, selectAxis } from "$lib/tiptap/tables";
  import { Rows3, Columns3, Plus, ArrowRight } from "@lucide/svelte";
  import { t } from "$lib/i18n";
  import {
    Bold,
    Code,
    Copy,
    Eraser,
    PanelLeft,
    Ellipsis,
    Heading1,
    Heading2,
    Highlighter,
    Italic,
    List,
    ListIndentDecrease,
    ListIndentIncrease,
    ListOrdered,
    Quote,
    Redo2,
    Strikethrough,
    Trash2,
    Underline as UnderlineIcon,
    Undo2,
  } from "@lucide/svelte";
  import type { ChainedCommands, Editor } from "@tiptap/core";

  import { isDesktop } from "$lib/media";
  import { isProjectTreeOpen } from "../../stores";
  import {
    EMPTY_TOOLBAR_STATE,
    confirmClearProject,
    confirmClearText,
    copyEditorText,
    readToolbarState,
  } from "./editorCommands";
  import Dropdown from "../ui/Dropdown.svelte";
  import FontSizePicker from "./FontSizePicker.svelte";
  import TablePicker from "./TablePicker.svelte";
  import TableActionsMenu from "./TableActionsMenu.svelte";
  import ToolbarButton from "./ToolbarButton.svelte";

  // Группы, которые не помещаются в редакторе, доступны через меню.
  interface Props {
    editor?: Editor | null;
  }

  let { editor = null }: Props = $props();

  let list = $state<ReturnType<typeof listContext>>(null);
  let grid = $state<ReturnType<typeof tableContext>>(null);
  let picker: TablePicker;
  let number = $state<number | undefined>(1);
  let toolbar = $state(EMPTY_TOOLBAR_STATE);

  $effect(() => {
    if (!editor) return;
    const current = editor;
    const update = () => {
      if (current.isDestroyed) return;
      toolbar = readToolbarState(current);
      const next = listContext(current);
      list = next;
      grid = tableContext(current.state);
      number = next?.start;
    };
    update();
    const stop = watchTransactions(current, update);
    return () => {
      stop();
    };
  });

  const isOn = (key: string) => toolbar.active.has(key);

  /** Команда редактора с возвратом фокуса в текст. */
  function run(command: (chain: ChainedCommands) => ChainedCommands) {
    if (editor) command(editor.chain().focus()).run();
  }
</script>

<!-- @container: группы и подписи прячутся, когда тулбару не хватает ширины. -->
<div
  data-tour="toolbar"
  class="@container flex h-[44px] shrink-0 items-center gap-1 border-b border-[var(--border)] bg-[var(--bg-medium)] px-4"
>
  <button
    type="button"
    onclick={() => isProjectTreeOpen.update((open) => !open)}
    class="flex h-8 w-8 items-center justify-center rounded-md transition-all duration-150 {$isProjectTreeOpen
      ? 'bg-[var(--accent-dim)] text-[var(--accent)]'
      : 'text-[var(--text-tertiary)] hover:bg-[var(--bg-light)] hover:text-[var(--text-primary)]'}"
    aria-label={$t("toolbar.openTree")}
    aria-pressed={$isProjectTreeOpen}
    title={$t("toolbar.treeTitle")}
  >
    <PanelLeft size={18} />
  </button>

  <div class="mx-1.5 h-6 w-px shrink-0 bg-[var(--border)]"></div>
  <div class="flex items-center gap-0.5">
    <ToolbarButton
      label={$t("common.undo")}
      hint={$t("toolbar.undoHint")}
      disabled={!toolbar.canUndo}
      onclick={() => run((c) => c.undo())}
    >
      <Undo2 size={18} />
    </ToolbarButton>
    <ToolbarButton
      label={$t("common.redo")}
      hint={$t("toolbar.redoHint")}
      disabled={!toolbar.canRedo}
      onclick={() => run((c) => c.redo())}
    >
      <Redo2 size={18} />
    </ToolbarButton>
  </div>

  {#if $isDesktop}
    <div
      class="mx-1.5 hidden h-6 w-px shrink-0 bg-[var(--border)] @min-[750px]:block"
    ></div>
    <div class="hidden items-center gap-0.5 @min-[750px]:flex">
      <ToolbarButton
        label={$t("toolbar.h1")}
        active={isOn("h1")}
        onclick={() => run((c) => c.toggleHeading({ level: 1 }))}
      >
        <Heading1 size={18} />
      </ToolbarButton>
      <ToolbarButton
        label={$t("toolbar.h2")}
        active={isOn("h2")}
        onclick={() => run((c) => c.toggleHeading({ level: 2 }))}
      >
        <Heading2 size={18} />
      </ToolbarButton>
    </div>
    <div
      class="mx-1.5 hidden h-6 w-px shrink-0 bg-[var(--border)] @min-[750px]:block"
    ></div>
    <div class="hidden items-center @min-[750px]:flex">
      <FontSizePicker {editor} />
    </div>
  {/if}

  <div class="mx-1.5 h-6 w-px shrink-0 bg-[var(--border)]"></div>
  <div class="flex items-center gap-0.5">
    <ToolbarButton
      label={$t("toolbar.bold")}
      hint={$t("toolbar.boldHint")}
      active={isOn("bold")}
      onclick={() => run((c) => c.toggleBold())}
    >
      <Bold size={18} />
    </ToolbarButton>
    <ToolbarButton
      label={$t("toolbar.italic")}
      hint={$t("toolbar.italicHint")}
      active={isOn("italic")}
      onclick={() => run((c) => c.toggleItalic())}
    >
      <Italic size={18} />
    </ToolbarButton>
    <ToolbarButton
      label={$t("toolbar.underline")}
      hint={$t("toolbar.underlineHint")}
      active={isOn("underline")}
      onclick={() => run((c) => c.toggleUnderline())}
    >
      <UnderlineIcon size={18} />
    </ToolbarButton>
    <ToolbarButton
      label={$t("toolbar.strike")}
      active={isOn("strike")}
      class="hidden @min-[455px]:flex"
      onclick={() => run((c) => c.toggleStrike())}
    >
      <Strikethrough size={18} />
    </ToolbarButton>
    <ToolbarButton
      label={$t("toolbar.highlight")}
      active={isOn("highlight")}
      class="hidden @min-[455px]:flex"
      onclick={() => run((c) => c.toggleHighlight())}
    >
      <Highlighter size={18} />
    </ToolbarButton>
    <ToolbarButton
      label={$t("toolbar.code")}
      active={isOn("code")}
      class="hidden @min-[455px]:flex"
      onclick={() => run((c) => c.toggleCode())}
    >
      <Code size={18} />
    </ToolbarButton>
  </div>

  <div
    class="mx-1.5 hidden h-6 w-px shrink-0 bg-[var(--border)] @min-[650px]:block"
  ></div>
  <div class="hidden items-center gap-0.5 @min-[650px]:flex">
    <ToolbarButton
      label={$t("toolbar.bulletList")}
      active={isOn("bulletList")}
      onclick={() => editor && toggleListKind(editor, false)}
    >
      <List size={18} />
    </ToolbarButton>
    <ToolbarButton
      label={$t("toolbar.orderedList")}
      active={isOn("orderedList")}
      onclick={() => editor && toggleListKind(editor, true)}
    >
      <ListOrdered size={18} />
    </ToolbarButton>
    <ToolbarButton
      label={$t("toolbar.outdent")}
      disabled={!list?.outdent}
      onclick={() => run((c) => c.liftListItem("listItem"))}
    >
      <ListIndentDecrease size={18} />
    </ToolbarButton>
    <ToolbarButton
      label={$t("toolbar.indent")}
      disabled={!list?.indent}
      onclick={() => run((c) => c.sinkListItem("listItem"))}
    >
      <ListIndentIncrease size={18} />
    </ToolbarButton>
    <ToolbarButton
      label={$t("toolbar.quote")}
      active={isOn("blockquote")}
      onclick={() => run((c) => c.toggleBlockquote())}
    >
      <Quote size={18} />
    </ToolbarButton>
  </div>
  <TablePicker bind:this={picker} {editor} />

  <span class="flex-1"></span>
  <div class="mx-1.5 h-6 w-px shrink-0 bg-[var(--border)]"></div>
  <div class="items-center gap-0.5 flex">
    <ToolbarButton
      label={$t("toolbar.copyText")}
      onclick={() => copyEditorText(editor)}
    >
      <Copy size={18} />
    </ToolbarButton>
    <ToolbarButton
      label={$t("toolbar.clearText.button")}
      class="hover:bg-[var(--error)]/10"
      onclick={() => void confirmClearText(editor)}
    >
      <Trash2 size={18} class="hover:text-[var(--error)]" />
    </ToolbarButton>
  </div>
  <Dropdown
    label={$t("workspace.format")}
    align="right"
    triggerClass="more-format"
    widthClass="w-60 max-h-[60dvh] overflow-y-auto"
  >
    {#snippet trigger()}<Ellipsis size={17} />{/snippet}
    <button
      class="menu-item fallback-heading"
      type="button"
      role="menuitem"
      onclick={() => run((c) => c.toggleHeading({ level: 1 }))}
      ><Heading1 size={16} />{$t("toolbar.h1")}</button
    >
    <button
      class="menu-item fallback-heading"
      type="button"
      role="menuitem"
      onclick={() => run((c) => c.toggleHeading({ level: 2 }))}
      ><Heading2 size={16} />{$t("toolbar.h2")}</button
    >
    <button
      class="menu-item fallback-code"
      type="button"
      role="menuitem"
      onclick={() => run((c) => c.toggleStrike())}
      ><Strikethrough size={16} />{$t("toolbar.strike")}</button
    >
    <button
      class="menu-item fallback-code"
      type="button"
      role="menuitem"
      onclick={() => run((c) => c.toggleHighlight())}
      ><Highlighter size={16} />{$t("toolbar.highlight")}</button
    >
    <button
      class="menu-item fallback-code"
      type="button"
      role="menuitem"
      onclick={() => run((c) => c.toggleCode())}
      ><Code size={16} />{$t("toolbar.code")}</button
    >
    <button
      class="menu-item fallback-lists"
      type="button"
      role="menuitem"
      onclick={() => editor && toggleListKind(editor, false)}
      ><List size={16} />{$t("toolbar.bulletList")}</button
    >
    <button
      class="menu-item fallback-lists"
      type="button"
      role="menuitem"
      onclick={() => editor && toggleListKind(editor, true)}
      ><ListOrdered size={16} />{$t("toolbar.orderedList")}</button
    >
    <button
      class="menu-item fallback-lists"
      type="button"
      role="menuitem"
      disabled={!list?.indent}
      onclick={() => run((c) => c.sinkListItem("listItem"))}
      ><ListIndentIncrease size={16} />{$t("toolbar.indent")}</button
    >
    <button
      class="menu-item fallback-lists"
      type="button"
      role="menuitem"
      disabled={!list?.outdent}
      onclick={() => run((c) => c.liftListItem("listItem"))}
      ><ListIndentDecrease size={16} />{$t("toolbar.outdent")}</button
    >
    <button
      class="menu-item fallback-lists"
      type="button"
      role="menuitem"
      onclick={() => picker.show()}
      ><Rows3 size={16} />{$t("table.insert")}</button
    >
    <button
      class="menu-item fallback-lists"
      type="button"
      role="menuitem"
      onclick={() => run((c) => c.toggleBlockquote())}
      ><Quote size={16} />{$t("toolbar.quote")}</button
    >
    <button
      class="menu-item"
      type="button"
      role="menuitem"
      onclick={() => run((c) => c.toggleCodeBlock())}
      ><Code size={16} />{$t("workspace.block")}</button
    >
    <button
      class="menu-item danger"
      type="button"
      role="menuitem"
      title={$t("toolbar.clearProject.hint")}
      onclick={() => void confirmClearProject(editor)}
      ><Eraser size={16} />{$t("toolbar.clearProject.button")}</button
    >
  </Dropdown>
</div>

{#if editor && grid}
  <div class="editor-context" role="group" aria-label={$t("toolbar.table")}>
    <TableActionsMenu {editor} {grid} />
    <span class="context-position">{grid.top + 1} × {grid.left + 1}</span>
    <button
      type="button"
      class="quick-command"
      title={$t("editing.row")}
      aria-label={$t("editing.row")}
      onclick={() => selectAxis(editor!, true)}><Rows3 size={15} /></button
    >
    <button
      type="button"
      class="quick-command"
      title={$t("editing.column")}
      aria-label={$t("editing.column")}
      onclick={() => selectAxis(editor!, false)}><Columns3 size={15} /></button
    >
    <span class="context-separator"></span>
    <button
      type="button"
      class="quick-command"
      aria-label={$t("toolbar.rowBelow")}
      title={$t("toolbar.rowBelow")}
      onclick={() => addAt(editor!, "row", true)}
      ><Plus size={12} /><Rows3 size={15} /><span>{$t("toolbar.rowBelow")}</span
      ></button
    >
    <button
      type="button"
      class="quick-command"
      aria-label={$t("toolbar.colRight")}
      title={$t("toolbar.colRight")}
      onclick={() => addAt(editor!, "col", true)}
      ><Plus size={12} /><Columns3 size={15} /><span
        >{$t("toolbar.colRight")}</span
      ></button
    >
  </div>
{:else if editor && list}
  <div
    class="editor-context list-options"
    role="group"
    aria-label={$t("editing.listOptions")}
  >
    <button
      class="quick-command compact-option"
      type="button"
      title={$t("toolbar.bulletList")}
      aria-label={$t("toolbar.bulletList")}
      aria-pressed={list.inList && !list.ordered}
      onclick={() => editor && toggleListKind(editor, false)}
      ><List size={16} /></button
    >
    <button
      class="quick-command compact-option"
      type="button"
      title={$t("toolbar.orderedList")}
      aria-label={$t("toolbar.orderedList")}
      aria-pressed={list.ordered}
      onclick={() => editor && toggleListKind(editor, true)}
      ><ListOrdered size={16} /></button
    >
    {#if list.inList}
      <button
        type="button"
        class="quick-command compact-option"
        disabled={!list.outdent}
        title={$t("toolbar.outdent")}
        aria-label={$t("toolbar.outdent")}
        onclick={() => run((c) => c.liftListItem("listItem"))}
        ><ListIndentDecrease size={16} /></button
      >
      <button
        type="button"
        class="quick-command compact-option"
        disabled={!list.indent}
        title={$t("toolbar.indent")}
        aria-label={$t("toolbar.indent")}
        onclick={() => run((c) => c.sinkListItem("listItem"))}
        ><ListIndentIncrease size={16} /></button
      >
    {/if}
    {#if list.ordered || !list.inList}
      <span class="context-separator"></span>
      <span class="number-caption">{$t("editing.listOptions")}</span>
      {#if list.next}
        <button
          class="quick-command continue"
          type="button"
          onclick={() => setNumber(editor!, list!.next!, true)}
          >{$t("editing.resume", { n: list.next })}</button
        >
      {/if}
      <button
        class="quick-command"
        type="button"
        onclick={() => setNumber(editor!, 1)}>{$t("editing.restart")}</button
      >
      <form
        class="flex shrink-0 items-center"
        onsubmit={(e) => {
          e.preventDefault();
          if (number) setNumber(editor!, number);
        }}
      >
        <input
          type="number"
          min="1"
          max="99999999"
          required
          bind:value={number}
          aria-label={$t("editing.number")}
          title={$t("editing.number")}
          onkeydown={(e) => {
            if (e.key === "Escape") editor?.commands.focus();
          }}
        />
        <button
          type="submit"
          class="quick-command"
          title={$t("editing.apply")}
          aria-label={$t("editing.apply")}><ArrowRight size={14} /></button
        >
      </form>
    {/if}
  </div>
{/if}

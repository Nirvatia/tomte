<script lang="ts">
  import { t } from "$lib/i18n";
  import { Type } from "@lucide/svelte";
  import type { Editor } from "@tiptap/core";

  interface Props {
    editor?: Editor | null;
  }

  let { editor = null }: Props = $props();

  let isOpen = $state(false);
  let container = $state<HTMLDivElement | null>(null);

  const FONT_SIZES = [
    { label: "XS", value: "0.75rem" },
    { label: "SM", value: "0.875rem" },
    { label: "MD", value: "1rem" },
    { label: "LG", value: "1.125rem" },
    { label: "XL", value: "1.25rem" },
    { label: "2XL", value: "1.5rem" },
    { label: "3XL", value: "1.875rem" },
    { label: "4XL", value: "2.25rem" },
  ];

  const currentSize = $derived.by(() => {
    if (!editor || !isOpen) return null;
    if (editor.state && !editor.state.selection.empty) {
      const sizes = new Set<string>();
      const { from, to } = editor.state.selection;
      editor.state.doc.nodesBetween(from, to, (node) => {
        if (node.isText)
          sizes.add(
            node.marks.find((m) => m.type.name === "textStyle")?.attrs
              .fontSize ?? "",
          );
      });
      if (sizes.size > 1) return "mixed";
    }
    const mark = editor.getAttributes("textStyle");
    return mark?.fontSize || null;
  });

  function toggle() {
    isOpen = !isOpen;
  }

  function setSize(size: string) {
    if (!editor) return;
    editor.chain().focus().setFontSize(size).run();
    isOpen = false;
  }

  function resetSize() {
    if (!editor) return;
    editor.chain().focus().unsetFontSize().run();
    isOpen = false;
  }

  function handleClickOutside(event: MouseEvent) {
    if (isOpen && container && !container.contains(event.target as Node)) {
      isOpen = false;
    }
  }
</script>

<svelte:window
  onclick={handleClickOutside}
  onkeydown={(event) => {
    if (isOpen && event.key === "Escape") {
      event.preventDefault();
      isOpen = false;
      container?.querySelector("button")?.focus();
    }
  }}
/>

<div bind:this={container} class="popup-anchor">
  <button
    type="button"
    onclick={toggle}
    aria-expanded={isOpen}
    class="font-picker__trigger"
    aria-label={$t("fontSize.label")}
    title={$t("fontSize.label")}
  >
    <Type size={18} />
  </button>
  {#if isOpen}
    <div
      role="dialog"
      aria-label={$t("fontSize.pick")}
      class="menu-panel font-picker__panel"
    >
      {#if currentSize === "mixed"}<div class="font-picker__heading">
          {$t("editing.mixed")}
        </div>{/if}
      <button
        type="button"
        aria-pressed={!currentSize}
        onclick={resetSize}
        class="font-picker__option"
      >
        <Type size={16} class="font-picker__icon" />
        <span class="font-picker__label">{$t("fontSize.default")}</span>
      </button>
      <div class="font-picker__separator"></div>
      {#each FONT_SIZES as size (size)}
        <button
          type="button"
          onclick={() => setSize(size.value)}
          aria-pressed={currentSize === size.value}
          class="font-picker__option {currentSize === size.value
            ? 'surface-selected'
            : ''}"
        >
          <span class="font-picker__sample">
            {size.label}
          </span>
          <span style="font-size: {size.value}" class="font-picker__name">
            {$t("fontSize.sample")}
          </span>
        </button>
      {/each}
    </div>
  {/if}
</div>

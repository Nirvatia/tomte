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

  const BTN_BASE =
    "w-8 h-8 flex items-center justify-center rounded-md text-[var(--text-secondary)] transition-all duration-150 hover:bg-[var(--bg-light)] hover:text-[var(--text-primary)]";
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

<div bind:this={container} class="relative">
  <button
    type="button"
    onclick={toggle}
    aria-expanded={isOpen}
    class={BTN_BASE}
    aria-label={$t("fontSize.label")}
    title={$t("fontSize.label")}
  >
    <Type size={18} />
  </button>
  {#if isOpen}
    <div
      role="dialog"
      aria-label={$t("fontSize.pick")}
      class="menu-panel absolute left-0 top-full z-[var(--layer-dropdown)] mt-2 w-56 max-h-[55dvh] overflow-y-auto animate-fade-in"
    >
      {#if currentSize === "mixed"}<div
          class="px-3 py-1 text-label text-[var(--text-secondary)]"
        >
          {$t("editing.mixed")}
        </div>{/if}
      <button
        type="button"
        aria-pressed={!currentSize}
        onclick={resetSize}
        class="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left transition-colors hover:bg-[var(--bg-lighter)]"
      >
        <Type size={16} class="shrink-0 text-[var(--text-tertiary)]" />
        <span class="text-ui text-[var(--text-secondary)]"
          >{$t("fontSize.default")}</span
        >
      </button>
      <div class="mx-1 my-1 h-px bg-[var(--border)]"></div>
      {#each FONT_SIZES as size (size)}
        <button
          type="button"
          onclick={() => setSize(size.value)}
          aria-pressed={currentSize === size.value}
          class="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left transition-colors hover:bg-[var(--bg-lighter)] {currentSize ===
          size.value
            ? 'bg-[var(--accent-dim)]'
            : ''}"
        >
          <span
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-sm bg-[var(--bg-darkest)] font-mono text-micro text-[var(--text-tertiary)]"
          >
            {size.label}
          </span>
          <span
            style="font-size: {size.value}"
            class="truncate text-[var(--text-primary)]"
          >
            {$t("fontSize.sample")}
          </span>
        </button>
      {/each}
    </div>
  {/if}
</div>

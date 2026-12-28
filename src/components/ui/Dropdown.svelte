<script lang="ts">
  import type { Snippet } from "svelte";
  import { ChevronDown } from "@lucide/svelte";

  import { menu } from "$lib/actions/menu";

  /**
   * Кастомный dropdown (этап 8) — единственная замена нативного select
   * (язык, выбор модели). Триггер выглядит как поле, список — menu-panel,
   * клавиатура (стрелки, Home/End, Escape) — через use:menu.
   * Пункты внутри children: role="menuitem" | "menuitemcheckbox".
   */
  interface Props {
    /** aria-label триггера и меню. */
    label: string;
    trigger: Snippet;
    children: Snippet;
    /** Класс ширины выпадающего меню. */
    widthClass?: string;
    align?: "left" | "right";
    /** Растянуть триггер на ширину контейнера (панели). */
    fullWidth?: boolean;
    /** Дополнительные классы триггера (например, компактная высота). */
    triggerClass?: string;
  }

  let {
    label,
    trigger,
    children,
    widthClass = "dropdown__default-width",
    align = "left",
    fullWidth = false,
    triggerClass = "",
  }: Props = $props();

  let open = $state(false);
  let triggerEl = $state<HTMLButtonElement | null>(null);
  let panelEl = $state<HTMLDivElement | null>(null);

  function close() {
    open = false;
  }

  // Выбор пункта закрывает меню и возвращает фокус на кнопку.
  // Пункты-чекбоксы (menuitemcheckbox) оставляют меню открытым.
  function closeOnItem(event: MouseEvent) {
    const item = (event.target as Element).closest('[role="menuitem"]');
    if (!item || !panelEl?.contains(item)) return;
    // Действие могло само перевести фокус (в редактор) — тогда не трогаем.
    const focusWasInMenu = panelEl.contains(document.activeElement);
    close();
    if (focusWasInMenu) triggerEl?.focus();
  }

  // Делегирование: клик приходит от кнопок-пунктов внутри панели.
  $effect(() => {
    const panel = panelEl;
    if (!panel) return;
    panel.addEventListener("click", closeOnItem);
    return () => panel.removeEventListener("click", closeOnItem);
  });

  function handleWindowPointerDown(event: PointerEvent) {
    if (
      open &&
      panelEl &&
      triggerEl &&
      !panelEl.contains(event.target as Node) &&
      !triggerEl.contains(event.target as Node)
    ) {
      close();
    }
  }
</script>

<svelte:window onpointerdown={handleWindowPointerDown} />

<div
  class="popup-anchor"
  class:full-width={fullWidth}
  class:dropdown__fit={!fullWidth}
>
  <button
    type="button"
    class="dropdown-trigger {triggerClass}"
    class:full-width={fullWidth}
    bind:this={triggerEl}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-label={label}
    onclick={() => (open = !open)}
  >
    {@render trigger()}
    <ChevronDown size={14} class="chev" aria-hidden="true" />
  </button>

  {#if open}
    <div
      bind:this={panelEl}
      use:menu={{ onClose: close, returnFocus: triggerEl }}
      role="menu"
      aria-label={label}
      class="menu-panel dropdown__panel {widthClass} {align === 'right'
        ? 'dropdown__panel--right'
        : 'dropdown__panel--left'} dropdown__opening"
    >
      {@render children()}
    </div>
  {/if}
</div>

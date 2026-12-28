<script lang="ts">
  import type { Snippet } from "svelte";

  /**
   * Кнопка тулбара редактора (этап 15.2). active задан — кнопка-переключатель
   * (жирный, список…): подсветка и aria-pressed для скринридера.
   */
  interface Props {
    label: string;
    /** Подсказка с горячей клавишей; по умолчанию — label. */
    hint?: string;
    active?: boolean;
    disabled?: boolean;
    /** Видимость по ширине тулбара и цвет наведения. */
    class?: string;
    onclick: () => void;
    children: Snippet;
  }

  let {
    label,
    hint,
    active,
    disabled = false,
    class: extraClass = "",
    onclick,
    children,
  }: Props = $props();
</script>

<button
  type="button"
  {onclick}
  {disabled}
  class="format-tool__button {active
    ? 'format-tool__active'
    : 'format-tool__idle'} {extraClass}"
  aria-label={label}
  aria-pressed={active === undefined ? undefined : active}
  title={hint ?? label}
>
  {@render children()}
</button>

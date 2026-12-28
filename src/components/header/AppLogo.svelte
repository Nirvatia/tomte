<script lang="ts">
  import logo from "$lib/assets/tomte.svg?raw";

  interface Props {
    size?: "default" | "compact";
  }

  let { size = "default" }: Props = $props();

  const sizes = {
    default: {
      container: "flex select-none items-center gap-3",
      icon: "size-10 shrink-0",
      title:
        "text-[17px] font-extrabold leading-none tracking-tight text-[var(--text-primary)]",
      subtitle:
        "mt-1 font-mono text-[10px] font-semibold uppercase leading-none tracking-[0.1em] text-[var(--text-secondary)]",
    },
    compact: {
      container: "brand flex select-none items-center gap-2",
      icon: "size-9 shrink-0",
      title: "text-xl font-bold tracking-tight text-[var(--text-primary)]",
      subtitle: "hidden",
    },
  };

  let mascot = $state<HTMLSpanElement>();
  let lastGlow = -Infinity;
  function celebrate() {
    if (
      !mascot ||
      performance.now() - lastGlow < 60000 ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    lastGlow = performance.now();
    mascot
      .querySelector(".north-star")
      ?.animate(
        [
          { filter: "none" },
          { filter: "drop-shadow(0 0 5px #8fffe1)", fill: "#fffef2" },
          { filter: "none" },
        ],
        { duration: 900, easing: "ease-in-out" },
      );
  }
  $effect(() => {
    window.addEventListener("tomte:copied", celebrate);
    return () => window.removeEventListener("tomte:copied", celebrate);
  });
  const currentSize = $derived(sizes[size]);
</script>

<div class={currentSize.container} aria-label="Tomte - Prompt Builder">
  <span
    bind:this={mascot}
    class="mascot {currentSize.icon}"
    role="img"
    aria-label="Tomte"
  >
    <!-- Только локальный SVG из сборки. Его части нужны в DOM для анимации. -->
    <!-- eslint-disable-next-line svelte/no-at-html-tags -->
    {@html logo}
  </span>
  <div>
    <h1 class={currentSize.title}>Tomte</h1>
    <p class={currentSize.subtitle}>Prompt Builder</p>
  </div>
</div>

<style>
  .mascot :global(svg) {
    width: 100%;
    height: 100%;
    pointer-events: none;
  }

  @media (hover: hover) {
    .mascot:hover :global(.north-star) {
      fill: #fffef2;
      filter: drop-shadow(0 0 3px #fff) drop-shadow(0 0 6px #8fffe1);
    }
  }

  @media (hover: hover) and (prefers-reduced-motion: no-preference) {
    .mascot :global(.north-star) {
      transform-box: fill-box;
      transform-origin: center;
      transition:
        fill 320ms ease,
        filter 420ms ease,
        transform 420ms ease;
    }
    .mascot:hover :global(.north-star) {
      transform: scale(1.25);
    }
    .mascot:hover :global(.smiling-eyes) {
      animation: smile 540ms ease-in-out;
    }
    .mascot:hover :global(.winking-eyes) {
      animation: wink 540ms ease-in-out;
    }
  }

  @keyframes smile {
    0%,
    12%,
    86%,
    100% {
      opacity: 1;
    }
    30%,
    64% {
      opacity: 0;
    }
  }
  @keyframes wink {
    0%,
    12%,
    86%,
    100% {
      opacity: 0;
    }
    30%,
    64% {
      opacity: 1;
    }
  }
</style>

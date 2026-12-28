<script lang="ts">
  // Шрифты из сборки, а не с Google Fonts: работают офлайн (PWA) и не
  // ходят к сторонним серверам. Variable-версии: один файл на все начертания,
  // браузер грузит только нужные наборы символов (unicode-range).
  import "@fontsource-variable/inter/wght.css";
  import "@fontsource-variable/inter/wght-italic.css";
  import "@fontsource-variable/jetbrains-mono/wght.css";
  import "../app.css";
  import { onMount } from "svelte";
  import { Toaster } from "svelte-sonner";
  import ConfirmModal from "../components/ui/ConfirmModal.svelte";
  import { trackAppHeight } from "$lib/viewport";
  import { applyTheme, theme } from "$lib/theme";
  import { registerServiceWorker } from "$lib/serviceWorker";
  import { confirmDecisions } from "$lib/projectDecisions";
  import { setProjectDecisions } from "../utils/projectActions";
  import { setErrorReporter } from "$lib/log";
  import { notifyError } from "$lib/notify";

  let { children } = $props();

  // Вопросы действий над проектом (лимиты, токен) — окнами подтверждения.
  // До монтирования страницы: её onMount уже может вызвать действия.
  setProjectDecisions(confirmDecisions);
  // Сбои, о которых должен узнать пользователь (src/lib/log.ts), — уведомлением.
  setErrorReporter((message) => notifyError(message));

  // Высота приложения на телефоне: адресная строка и клавиатура (этап 11.2).
  onMount(() => trackAppHeight());

  // Тема: data-theme на <html> следует за выбором и за системой.
  $effect(() => applyTheme($theme));

  // PWA: кэш для работы без сети и уведомление об обновлении (только прод).
  onMount(() => registerServiceWorker());
</script>

<svelte:head>
  <title>Tomte // loves prompte</title>
  <link
    rel="icon"
    type="image/png"
    sizes="16x16"
    href="/north/favicon-16.png"
  />
  <link
    rel="icon"
    type="image/png"
    sizes="32x32"
    href="/north/favicon-32.png"
  />
</svelte:head>

<div class="app-root flex flex-col bg-[var(--bg-darkest)]">
  {@render children()}
</div>

<ConfirmModal />
<!-- offset: над строкой состояния (28px), иначе уведомления на неё наезжают -->
<Toaster
  position="bottom-right"
  theme={$theme}
  richColors
  closeButton
  offset="44px"
/>

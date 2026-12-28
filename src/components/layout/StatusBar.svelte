<script lang="ts">
  import { locale, t } from "$lib/i18n";
  import type { Editor } from "@tiptap/core";
  import type { EditorInfo } from "../editor/PromptEditor.svelte";
  import TagPanel from "../tags/TagPanel.svelte";
  import Forest from "./Forest.svelte";
  import {
    PanelRight,
    ChevronDown,
    CircleCheck,
    Save,
    TriangleAlert,
    Check,
    LoaderCircle,
  } from "@lucide/svelte";
  import type { AttachedFile } from "../../types";
  import type { TreeNode } from "../../utils/projectTree";
  import Dropdown from "../ui/Dropdown.svelte";
  import {
    activeFile,
    attachedFiles,
    editorHtml,
    filteredTreePathSet,
    promptFiles,
    projectTreeNodes,
    selectedFileIds,
    selectedProjectFiles,
  } from "../../stores";
  import { menu } from "$lib/actions/menu";
  import {
    CUSTOM_MODEL_ID,
    MODEL_PRESETS,
    MODELS_CHECKED_AT,
  } from "$lib/models";
  import {
    formatTokensShort,
    tokenLimit,
    tokenLimitSetting,
    usageLevel,
  } from "$lib/tokenLimit";
  import { excludeFilteredPaths } from "../../utils/treeFilter";
  import {
    estimateAttachmentTokens,
    estimateHtmlTokens,
    getCachedTreeTokens,
    loadTreeFileTokens,
    resetTreeTokenCache,
  } from "../../utils/tokens";

  let {
    editor = null,
    info,
    onHide,
  }: {
    editor?: Editor | null;
    info?: EditorInfo;
    onHide?: () => void;
  } = $props();
  const RECOMPUTE_DEBOUNCE_MS = 400;
  const TREE_LOAD_CONCURRENCY = 3;

  interface TokenBreakdown {
    prompt: number;
    attachments: number;
    tree: number;
    total: number;
  }
  let breakdown = $state<TokenBreakdown>({
    prompt: 0,
    attachments: 0,
    tree: 0,
    total: 0,
  });
  const tokenEstimate = $derived(breakdown.total);
  let isPanelOpen = $state(false);
  let inspectorButton = $state<HTMLButtonElement | null>(null);
  let fromInspector = $state(false);
  let panelButton = $state<HTMLButtonElement | null>(null);

  const level = $derived(usageLevel(tokenEstimate, $tokenLimit.tokens));
  const percent = $derived(
    $tokenLimit.tokens > 0
      ? Math.round((tokenEstimate / $tokenLimit.tokens) * 100)
      : 0,
  );
  const displayPercent = $derived(
    tokenEstimate > 0 && percent === 0 ? "<1" : percent,
  );
  const LEVEL_COLOR = {
    ok: "text-[var(--text-secondary)]",
    warn: "text-[var(--warning)]",
    over: "text-[var(--error)]",
  } as const;
  const LEVEL_BAR = {
    ok: "bg-[var(--accent)]",
    warn: "bg-[var(--warning)]",
    over: "bg-[var(--error)]",
  } as const;

  let panelContainer = $state<HTMLDivElement | null>(null);

  function handlePointerDown(event: PointerEvent) {
    if (
      isPanelOpen &&
      panelContainer &&
      !panelContainer.contains(event.target as Node)
    ) {
      isPanelOpen = false;
    }
  }

  function setModel(modelId: string) {
    tokenLimitSetting.update((s) => ({ ...s, modelId }));
  }

  function setCustomTokens(value: string) {
    const tokens = Math.round(Number(value.replace(/\s/g, "")));
    if (Number.isFinite(tokens) && tokens > 0) {
      tokenLimitSetting.update((s) => ({ ...s, customTokens: tokens }));
    }
  }
  let isTreeLoading = $state(false);
  let computationId = 0;

  // Подпись выбранной модели для триггера кастомного dropdown.
  const currentModelLabel = $derived.by(() => {
    if ($tokenLimitSetting.modelId === CUSTOM_MODEL_ID) {
      return $t("tokens.customLimit");
    }
    const model = MODEL_PRESETS.find(
      (m) => m.id === $tokenLimitSetting.modelId,
    );
    return model ? (model.labelKey ? $t(model.labelKey) : model.label) : "";
  });

  // Любая замена дерева (подключение папки, обновление/восстановление
  // GitHub, смена проекта, очистка) инвалидирует кэш токенов:
  // содержимое файлов могло измениться.
  $effect(() => {
    void $projectTreeNodes;
    resetTreeTokenCache();
  });

  // Пересчёт с дебаунсом: не на каждый клик/нажатие клавиши,
  // а когда пользователь «успокоился». Отсеянные фильтром (10.6) не считаем.
  $effect(() => {
    const html = $editorHtml;
    const files = $attachedFiles;
    const selectedIds = $selectedFileIds;
    const treeNodes = $projectTreeNodes;
    const selectedPaths = $selectedProjectFiles;
    const filteredPaths = $filteredTreePathSet;
    const effectivePaths = excludeFilteredPaths(selectedPaths, filteredPaths);

    const timer = setTimeout(() => {
      void recompute(html, files, selectedIds, treeNodes, effectivePaths);
    }, RECOMPUTE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  });

  function collectSelectedTreeFiles(
    nodes: TreeNode[],
    selectedPaths: string[],
  ): TreeNode[] {
    const selectedSet = new Set(selectedPaths);
    const result: TreeNode[] = [];
    function walk(items: TreeNode[]): void {
      for (const item of items) {
        if (item.type === "file") {
          if (selectedSet.has(item.path)) {
            result.push(item);
          }
        } else {
          walk(item.children);
        }
      }
    }
    walk(nodes);
    return result;
  }

  // Мгновенная оценка по уже известным данным, по частям:
  // промпт, выделенные вложения, закэшированные файлы дерева.
  function computeKnownTotal(
    html: string,
    files: AttachedFile[],
    selectedIds: Set<string>,
    treeNodes: TreeNode[],
    selectedPaths: string[],
  ): TokenBreakdown {
    const prompt = estimateHtmlTokens(html);
    let attachments = 0;
    for (const file of files) {
      if (selectedIds.has(file.id)) {
        attachments += estimateAttachmentTokens(file);
      }
    }
    let tree = 0;
    for (const node of collectSelectedTreeFiles(treeNodes, selectedPaths)) {
      tree += getCachedTreeTokens(node.path) ?? 0;
    }
    return { prompt, attachments, tree, total: prompt + attachments + tree };
  }

  async function recompute(
    html: string,
    files: AttachedFile[],
    selectedIds: Set<string>,
    treeNodes: TreeNode[],
    selectedPaths: string[],
  ): Promise<void> {
    const myId = ++computationId;

    // Фаза 1: мгновенная оценка из того, что уже известно
    breakdown = computeKnownTotal(
      html,
      files,
      selectedIds,
      treeNodes,
      selectedPaths,
    );

    const uncached = collectSelectedTreeFiles(treeNodes, selectedPaths).filter(
      (node) => getCachedTreeTokens(node.path) === undefined,
    );
    if (uncached.length === 0) {
      isTreeLoading = false;
      return;
    }

    // Фаза 2: фоновая догрузка незакэшированных файлов дерева.
    // Ограниченная параллельность, чтобы не спамить GitHub API.
    isTreeLoading = true;
    let index = 0;
    const worker = async (): Promise<void> => {
      while (index < uncached.length) {
        if (myId !== computationId) return;
        const node = uncached[index];
        index += 1;
        await loadTreeFileTokens(node);
        if (myId !== computationId) return;
        breakdown = computeKnownTotal(
          html,
          files,
          selectedIds,
          treeNodes,
          selectedPaths,
        );
      }
    };
    const workers = Array.from(
      { length: Math.min(TREE_LOAD_CONCURRENCY, uncached.length) },
      () => worker(),
    );
    await Promise.all(workers);

    if (myId !== computationId) return;
    isTreeLoading = false;
    breakdown = computeKnownTotal(
      html,
      files,
      selectedIds,
      treeNodes,
      selectedPaths,
    );
  }
</script>

<svelte:window onpointerdown={handlePointerDown} />

<section class="context" aria-label={$t("workspace.context")}>
  <div class="context-head">
    {$t("workspace.context")}
    <button
      type="button"
      class="icon-btn"
      onclick={onHide}
      aria-label={$t("workspace.hide")}
      title={$t("workspace.hide")}><PanelRight size={16} /></button
    >
  </div>
  <div class="context-stats">
    <div
      class="flex items-center justify-between gap-2 text-label text-[var(--text-secondary)]"
    >
      {$t("workspace.limit")}
      <button
        type="button"
        class="limit-btn"
        bind:this={inspectorButton}
        aria-haspopup="dialog"
        aria-expanded={isPanelOpen}
        title={currentModelLabel}
        aria-label={$t("workspace.limit") +
          " " +
          $tokenLimit.tokens.toLocaleString($locale)}
        onpointerdown={(e) => e.stopPropagation()}
        onclick={() => {
          fromInspector = true;
          isPanelOpen = !isPanelOpen;
        }}
      >
        {$tokenLimit.tokens.toLocaleString($locale)}
        <ChevronDown size={13} />
      </button>
    </div>
    <div class="model-caption">{currentModelLabel}</div>
    <div class="dial" title={$t("tokens.buttonHint")}>
      <svg viewBox="0 0 220 119" aria-hidden="true">
        {#each Array(64) as _, i (i)}
          {@const value =
            i === 0
              ? 0
              : ((i + 0.5) * Math.max(tokenEstimate, $tokenLimit.tokens)) / 64}
          {@const color =
            value >= tokenEstimate
              ? "--bg-lighter"
              : value > $tokenLimit.tokens
                ? "--error"
                : value < breakdown.tree
                  ? "--accent"
                  : value < breakdown.tree + breakdown.attachments
                    ? "--violet"
                    : "--apricot"}
          <path
            d="M4 110H23"
            transform={"rotate(" + (180 * i) / 63 + " 110 110)"}
            stroke={"var(" + color + ")"}
            stroke-width="2.85"
            stroke-linecap="round"
          />
        {/each}
      </svg>
      <div class="dial-caption">
        <strong
          class={level === "ok"
            ? "text-[var(--text-primary)]"
            : LEVEL_COLOR[level]}
          >{percent > 999 ? "999+" : displayPercent}%</strong
        >
        <span
          >≈ {tokenEstimate.toLocaleString($locale)}
          {$t("tokens.unit", { count: tokenEstimate })}</span
        >
      </div>
    </div>
    {#each [{ label: $t("tokens.tree"), value: breakdown.tree, color: "--accent" }, { label: $t("tokens.attachments"), value: breakdown.attachments, color: "--violet" }, { label: $t("tokens.prompt"), value: breakdown.prompt, color: "--apricot" }] as item (item.color)}
      <div class="token-row">
        <i style:background={"var(" + item.color + ")"}></i>{item.label}<span
          >{item.value.toLocaleString($locale)}</span
        >
      </div>
    {/each}
  </div>
  <TagPanel {editor} />
  <Forest />
</section>
<footer class="status-bar">
  {#if info && $activeFile}
    <span
      class="save-info flex min-w-0 items-center gap-1.5"
      role="status"
      aria-label={$t("editor.saveStatus")}
    >
      {#if info.status === "saving"}
        <Save size={13} class="animate-pulse text-[var(--warning)]" />
        <span class="text-[var(--accent-hover)]">{$t("editor.saving")}</span>
      {:else if info.status === "error"}
        <TriangleAlert size={13} class="text-[var(--error)]" />
        <span class="truncate text-[var(--error)]" title={info.error}>
          {$t("editor.notSaved", { reason: info.error })}
        </span>
        <button
          type="button"
          onclick={info.retry}
          class="ml-1 rounded px-1.5 py-0.5 text-[var(--text-secondary)] underline hover:text-[var(--text-primary)]"
        >
          {$t("common.retry")}
        </button>
      {:else if info.status === "saved"}
        <CircleCheck size={13} class="text-[var(--success)]" />
        <span class="text-[var(--text-secondary)]">{$t("editor.saved")}</span>
      {:else}
        <span class="h-1.5 w-1.5 rounded-full bg-[var(--warning)]"></span>
        <span title={$t("editor.dirtyHint")}>{$t("editor.dirty")}</span>
      {/if}
    </span>
    <span class="hidden md:inline"
      >{$t("common.chars", { count: info.chars })}</span
    >
  {/if}
  <div class="ml-auto flex shrink-0 items-center gap-2">
    <span class="hidden md:inline">
      {$t("projects.prompts", { count: $promptFiles.length })}
    </span>
    <span class="hidden md:inline">·</span>
    <span class="hidden md:inline">
      {$t("projects.attachments", { count: $attachedFiles.length })}
    </span>
    <!-- На узком экране счётчики слева скрыты — и разделитель вместе с ними. -->
    <span class="hidden md:inline">·</span>
    <div data-tour="tokens" class="relative" bind:this={panelContainer}>
      <button
        bind:this={panelButton}
        type="button"
        onclick={() => {
          fromInspector = false;
          isPanelOpen = !isPanelOpen;
        }}
        aria-haspopup="dialog"
        aria-expanded={isPanelOpen}
        class="flex items-center gap-1.5 rounded px-1.5 font-mono tabular-nums hover:bg-[var(--bg-light)] {LEVEL_COLOR[
          level
        ]}"
        title={$t("tokens.buttonHint")}
      >
        {#if isTreeLoading}
          <LoaderCircle
            size={11}
            class="animate-spin text-[var(--text-tertiary)]"
          />
        {/if}
        ≈ {tokenEstimate.toLocaleString($locale)} / {formatTokensShort(
          $tokenLimit.tokens,
        )}
        {$t("tokens.unit", { count: tokenEstimate })}
        <span class="text-[var(--text-tertiary)]">· {displayPercent}%</span>
      </button>

      {#if isPanelOpen}
        <div
          use:menu={{
            onClose: () => (isPanelOpen = false),
            returnFocus: fromInspector ? inspectorButton : panelButton,
          }}
          role="dialog"
          aria-label={$t("tokens.panel")}
          data-tour="tokens-panel"
          class:from-inspector={fromInspector}
          tabindex="-1"
          class="menu-panel absolute right-0 bottom-full z-[var(--layer-dropdown)] mb-2 w-72 max-h-[calc(100dvh-60px)] overflow-y-auto animate-fade-in p-3 text-label"
        >
          <dl class="space-y-1 font-mono tabular-nums">
            {#each [{ label: $t("tokens.prompt"), value: breakdown.prompt }, { label: $t("tokens.attachments"), value: breakdown.attachments }, { label: $t("tokens.tree"), value: breakdown.tree }] as row (row.label)}
              <div class="flex justify-between gap-3">
                <dt class="font-sans text-[var(--text-secondary)]">
                  {row.label}
                </dt>
                <dd>{row.value.toLocaleString($locale)}</dd>
              </div>
            {/each}
            <div
              class="flex justify-between gap-3 border-t border-[var(--border)] pt-1 font-semibold"
            >
              <dt class="font-sans">{$t("tokens.total")}</dt>
              <dd class={LEVEL_COLOR[level]}>
                {tokenEstimate.toLocaleString($locale)}
              </dd>
            </div>
          </dl>

          <div
            class="mt-2 h-1.5 overflow-hidden rounded bg-[var(--bg-lighter)]"
            role="meter"
            aria-label={$t("tokens.meter")}
            aria-valuemin={0}
            aria-valuemax={$tokenLimit.tokens}
            aria-valuenow={tokenEstimate}
          >
            <div
              class="h-full {LEVEL_BAR[level]}"
              style="width: {Math.min(percent, 100)}%"
            ></div>
          </div>
          {#if level === "over"}
            <p class="mt-1.5 text-[var(--error)]">
              {$t("tokens.over", { count: tokenEstimate - $tokenLimit.tokens })}
            </p>
          {/if}

          <span class="mt-3 block text-[var(--text-secondary)]">
            {$t("tokens.model")}
          </span>
          <Dropdown
            label={$t("tokens.model")}
            fullWidth
            widthClass="w-full"
            triggerClass="mt-1"
          >
            {#snippet trigger()}
              <span class="truncate"
                >{currentModelLabel} — {formatTokensShort(
                  $tokenLimit.tokens,
                )}</span
              >
            {/snippet}
            {#each MODEL_PRESETS as model (model.id)}
              <button
                type="button"
                role="menuitem"
                class="menu-item"
                aria-current={$tokenLimitSetting.modelId === model.id}
                onclick={() => setModel(model.id)}
              >
                <span class="flex-1"
                  >{model.labelKey ? $t(model.labelKey) : model.label} — {formatTokensShort(
                    model.contextTokens,
                  )}</span
                >
                {#if $tokenLimitSetting.modelId === model.id}
                  <Check size={14} class="text-[var(--accent)]" />
                {/if}
              </button>
            {/each}
            <div class="menu-sep"></div>
            <button
              type="button"
              role="menuitem"
              class="menu-item"
              aria-current={$tokenLimitSetting.modelId === CUSTOM_MODEL_ID}
              onclick={() => setModel(CUSTOM_MODEL_ID)}
            >
              <span class="flex-1">{$t("tokens.customLimit")}</span>
              {#if $tokenLimitSetting.modelId === CUSTOM_MODEL_ID}
                <Check size={14} class="text-[var(--accent)]" />
              {/if}
            </button>
          </Dropdown>

          {#if $tokenLimitSetting.modelId === CUSTOM_MODEL_ID}
            <label
              class="mt-2 block text-[var(--text-secondary)]"
              for="token-custom"
            >
              {$t("tokens.limitLabel")}
            </label>
            <input
              id="token-custom"
              type="number"
              min="1"
              step="1000"
              value={$tokenLimitSetting.customTokens}
              onchange={(event) => setCustomTokens(event.currentTarget.value)}
              class="input input-sm mt-1 w-full font-mono"
            />
          {/if}

          <p class="mt-2 text-caption leading-snug text-[var(--text-tertiary)]">
            {$t("tokens.note", { date: MODELS_CHECKED_AT })}
          </p>
        </div>
      {/if}
    </div>
  </div>
</footer>

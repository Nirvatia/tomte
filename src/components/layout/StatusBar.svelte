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
  import Dropdown from "../ui/Dropdown.svelte";
  import {
    activeFile,
    pendingContextWrites,
    selectedFileIds,
    selectedProjectFiles,
    attachedFiles,
    editorHtml,
    filteredTreePathSet,
    promptFiles,
    projectTreeNodes,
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
    ok: "tone-secondary",
    warn: "tone--warning",
    over: "tone--error",
  } as const;
  const LEVEL_BAR = {
    ok: "accent-fill",
    warn: "status__fill--warning",
    over: "status__fill--error",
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

  import { promptContext, inspectorOpen } from "../../stores";
  import { codeIndex } from "../../utils/symbols";
  $effect(() => {
    void $projectTreeNodes;
    codeIndex.set([]);
  });
  import { notifyError } from "$lib/notify";
  import { valuesRevision } from "../../utils/templates";
  import { summary, counting } from "../../utils/budget";
  import { assemble, filled } from "../../utils/export/assembly";
  import { estimateTokens } from "../../utils/tokens";
  import { t as w } from "$lib/i18n";
  let exact = $state(false);
  let reserve = $state(0),
    framing = $state(0);
  $effect(() => {
    const ctx = {
        ...$promptContext,
        ids: [...$selectedFileIds],
        paths: $selectedProjectFiles,
      },
      html = $editorHtml;
    void $projectTreeNodes;
    void $filteredTreePathSet;
    void $attachedFiles;
    void $tokenLimitSetting;
    void $valuesRevision;
    const controller = new AbortController();
    let cancelled = false;
    counting.set(true);
    summary.set(null);
    const timer = setTimeout(async () => {
      try {
        const result = await assemble(
          filled(html),
          "md",
          ctx,
          false,
          true,
          controller.signal,
        );
        if (cancelled) return;
        summary.set(result);
        exact = result.exact;
        reserve = result.reserve;
        framing = result.framingTokens;
        const attachments = result.files
          .filter((f) => f.label !== null)
          .reduce(
            (a, f) => a + estimateTokens(f.content ?? f.dataUrl ?? ""),
            0,
          );
        const tree = result.files
          .filter((f) => f.label === null)
          .reduce((a, f) => a + estimateTokens(f.content ?? ""), 0);
        breakdown = {
          prompt: result.promptTokens,
          tree,
          attachments,
          total: result.used + result.reserve,
        };
      } catch (error) {
        if (!cancelled) notifyError(String(error));
      } finally {
        if (!cancelled) counting.set(false);
      }
    }, RECOMPUTE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  });
  let size = $state(
    Number(globalThis.localStorage?.getItem("tomte:right")) || 0,
  );
  function resize(width: number) {
    size = width ? Math.min(460, Math.max(230, width)) : 0;
    localStorage.setItem("tomte:right", String(size));
  }
  $effect(() => {
    document.documentElement.style.setProperty(
      "--side-width",
      size ? size + "px" : "clamp(254px,20vw,320px)",
    );
  });
</script>

<svelte:window onpointerdown={handlePointerDown} />

<section class="context" aria-label={$t("workspace.context")}>
  <button
    class="resize-right"
    aria-label={$t("workspace.context") + " ↔"}
    onpointerdown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
    onpointermove={(e) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId))
        resize(window.innerWidth - e.clientX);
    }}
    ondblclick={() => resize(0)}
    onkeydown={(e) => {
      if (["ArrowLeft", "ArrowRight", "Home"].includes(e.key)) {
        e.preventDefault();
        resize(
          e.key === "Home"
            ? 0
            : (size || e.currentTarget.parentElement!.clientWidth) +
                (e.key === "ArrowLeft" ? 16 : -16),
        );
      }
    }}
  ></button>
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
    <div class="status__model">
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
    <button
      title={$summary?.workerUnavailable
        ? $t("studio.workerUnavailable")
        : undefined}
      class="model-caption"
      onclick={() => inspectorOpen.set(true)}
      >{currentModelLabel} · {exact ? "o200k_base" : $w("studio.estimate")} ↗</button
    >
    {#if $summary?.workerUnavailable}<p class="secondary-caption">
        {$t("studio.workerUnavailable")}
      </p>{/if}
    <div class="dial" title={$t("tokens.buttonHint")}>
      <button
        class="open-budget"
        aria-label={$t("studio.remaining")}
        onclick={() => inspectorOpen.set(true)}
      ></button>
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
                : value >= tokenEstimate - reserve
                  ? "--text-tertiary"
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
        <strong class={level === "ok" ? "status__value" : LEVEL_COLOR[level]}
          >{percent > 999 ? "999+" : displayPercent}%</strong
        >
        <span
          >Markdown {exact ? "" : "≈ "}{(
            tokenEstimate - reserve
          ).toLocaleString($locale)}</span
        >
      </div>
    </div>
    <div class="status__details">
      <span>{$t("studio.reserve")} {reserve.toLocaleString($locale)}</span><span
        >{$t("studio.remaining")}
        {($tokenLimit.tokens - tokenEstimate).toLocaleString($locale)}</span
      >
    </div>
    {#each [{ label: $t("tokens.tree"), value: breakdown.tree, color: "--accent" }, { label: $t("tokens.attachments"), value: breakdown.attachments, color: "--violet" }, { label: $t("tokens.prompt"), value: breakdown.prompt, color: "--apricot" }] as item (item.color)}
      <div class="token-row">
        <i style:background={"var(" + item.color + ")"}></i>{item.label}<span
          >≈ {item.value.toLocaleString($locale)}</span
        >
      </div>
    {/each}
    {#if framing}<p class="secondary-caption">
        {$t("studio.framing")} ≈ {framing.toLocaleString($locale)}
      </p>{/if}
  </div>
  <TagPanel {editor} />
  <Forest />
</section>
<footer class="status-bar">
  {#if info && $activeFile}
    <span class="save-info" role="status" aria-label={$t("editor.saveStatus")}>
      {#if info.status === "saving" || $pendingContextWrites > 0}
        <Save size={13} class="status__saving" />
        <span class="tone-bright">{$t("editor.saving")}</span>
      {:else if info.status === "error"}
        <TriangleAlert size={13} class="tone--error" />
        <span class="status__error" title={info.error}>
          {$t("editor.notSaved", { reason: info.error })}
        </span>
        <button type="button" onclick={info.retry} class="status__retry">
          {$t("common.retry")}
        </button>
      {:else if info.status === "saved"}
        <CircleCheck size={13} class="tone--success" />
        <span class="tone-secondary">{$t("editor.saved")}</span>
      {:else}
        <span class="status__unsaved"></span>
        <span title={$t("editor.dirtyHint")}>{$t("editor.dirty")}</span>
      {/if}
    </span>
    <span class="status__desktop"
      >{$t("common.chars", { count: info.chars })}</span
    >
  {/if}
  <div class="status__counters">
    <span class="status__desktop">
      {$t("projects.prompts", { count: $promptFiles.length })}
    </span>
    <span class="status__desktop">·</span>
    <span class="status__desktop">
      {$t("projects.attachments", { count: $attachedFiles.length })}
    </span>
    <!-- На узком экране счётчики слева скрыты — и разделитель вместе с ними. -->
    <span class="status__desktop">·</span>
    <div data-tour="tokens" class="popup-anchor" bind:this={panelContainer}>
      <button
        bind:this={panelButton}
        type="button"
        onclick={() => {
          fromInspector = false;
          isPanelOpen = !isPanelOpen;
        }}
        aria-haspopup="dialog"
        aria-expanded={isPanelOpen}
        class="status__budget {LEVEL_COLOR[level]}"
        title={$t("tokens.buttonHint")}
      >
        {#if $counting}
          <LoaderCircle size={11} class="status__counting" />
        {/if}
        {exact ? "" : "≈ "}{tokenEstimate.toLocaleString($locale)} / {formatTokensShort(
          $tokenLimit.tokens,
        )}
        {$t("tokens.unit", { count: tokenEstimate })}
        <span class="tone-muted">· {displayPercent}%</span>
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
          class="menu-panel status__panel"
        >
          <button
            class="btn btn-outline status__settings"
            onclick={() => {
              isPanelOpen = false;
              inspectorOpen.set(true);
            }}>{$t("workspace.context")} ↗</button
          >
          <dl class="status__breakdown">
            {#each [{ label: $t("tokens.prompt"), value: breakdown.prompt }, { label: $t("tokens.attachments"), value: breakdown.attachments }, { label: $t("tokens.tree"), value: breakdown.tree }, { label: $w("studio.framing"), value: framing }] as row (row.label)}
              <div class="status__item">
                <dt class="status__label">
                  {row.label}
                </dt>
                <dd>≈ {row.value.toLocaleString($locale)}</dd>
              </div>
            {/each}
            <div class="summary-pair">
              <dt>Markdown</dt>
              <dd>
                {exact ? "" : "≈ "}{(tokenEstimate - reserve).toLocaleString(
                  $locale,
                )}
              </dd>
            </div>
            <div class="summary-pair">
              <dt>{$t("studio.reserve")}</dt>
              <dd>{reserve.toLocaleString($locale)}</dd>
            </div>
            <div class="status__total">
              <dt class="status__unit">{$t("tokens.total")}</dt>
              <dd class={LEVEL_COLOR[level]}>
                {exact ? "" : "≈ "}{tokenEstimate.toLocaleString($locale)}
              </dd>
            </div>
            <div class="summary-pair">
              <dt>{$t("studio.remaining")}</dt>
              <dd>
                {($tokenLimit.tokens - tokenEstimate).toLocaleString($locale)}
              </dd>
            </div>
          </dl>
          <p class="status__note">
            {$t("studio.approxParts")}
          </p>
          {#if $summary?.workerUnavailable}<p>
              {$t("studio.workerUnavailable")}
            </p>{/if}
          <div
            class="status__meter"
            role="meter"
            aria-label={$t("tokens.meter")}
            aria-valuemin={0}
            aria-valuemax={$tokenLimit.tokens}
            aria-valuenow={tokenEstimate}
          >
            <div
              class="status__fill {LEVEL_BAR[level]}"
              style="width: {Math.min(percent, 100)}%"
            ></div>
          </div>
          {#if level === "over"}
            <p class="status__over-limit">
              {$t("tokens.over", { count: tokenEstimate - $tokenLimit.tokens })}
            </p>
          {/if}

          <span class="status__model-field">
            {$t("tokens.model")}
          </span>
          <Dropdown
            label={$t("tokens.model")}
            fullWidth
            widthClass="full-width"
            triggerClass="detail-offset"
          >
            {#snippet trigger()}
              <span class="ellipsis"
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
                <span class="flex-space"
                  >{model.labelKey ? $t(model.labelKey) : model.label} — {formatTokensShort(
                    model.contextTokens,
                  )}</span
                >
                {#if $tokenLimitSetting.modelId === model.id}
                  <Check size={14} class="tone--accent" />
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
              <span class="flex-space">{$t("tokens.customLimit")}</span>
              {#if $tokenLimitSetting.modelId === CUSTOM_MODEL_ID}
                <Check size={14} class="tone--accent" />
              {/if}
            </button>
          </Dropdown>

          {#if $tokenLimitSetting.modelId === CUSTOM_MODEL_ID}
            <label class="status__limit-field" for="token-custom">
              {$t("tokens.limitLabel")}
            </label>
            <input
              id="token-custom"
              type="number"
              min="1"
              step="1000"
              value={$tokenLimitSetting.customTokens}
              onchange={(event) => setCustomTokens(event.currentTarget.value)}
              class="input input-sm status__input"
            />
          {/if}

          <p class="status__hint">
            {exact ? "o200k_base" : $t("studio.estimate")} · {$t(
              "tokens.note",
              { date: MODELS_CHECKED_AT },
            )}
          </p>
        </div>
      {/if}
    </div>
  </div>
</footer>

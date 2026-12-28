<script lang="ts">
  import {
    activeFile,
    activeProject,
    projectTreeNodes,
    filteredTreePathSet,
    treeOrigin,
    promptFiles,
    promptContext,
    attachedFiles,
    patchContext,
    inspectorOpen,
  } from "../../stores";
  import { t as w } from "$lib/i18n";
  import { t } from "$lib/i18n";
  import ModalShell from "../ui/ModalShell.svelte";
  import { Settings2, X } from "@lucide/svelte";
  const ctx = $derived($promptContext);
  let compact = $state(
    globalThis.localStorage?.getItem("tomte:compact") === "true",
  );
  $effect(() => {
    document.documentElement.classList.toggle("compact", compact);
    globalThis.localStorage?.setItem("tomte:compact", String(compact));
  });
  import { summary as report, counting } from "../../utils/budget";
  import { tokenLimit } from "$lib/tokenLimit";
  import { MODEL_PRESETS } from "$lib/models";
  import { modes, sourceView, include } from "../../utils/rules";
  import { estimateTokens } from "../../utils/tokens";
  import type { Mode } from "../../types";
  const paths = $derived([
    ...new Set([
      ...ctx.paths,
      ...($report?.requested ?? []),
      ...($report?.issues.flatMap((i) => (i.path ? [i.path] : [])) ?? []),
    ]),
  ]);
  let sorted = $state(true);
  const reserve = $derived(ctx.reserve ?? [0, 0, 0]);
  const costs = $derived(
    new Map(
      $report?.files.map((f) => [
        f.id,
        estimateTokens(f.content ?? f.dataUrl ?? ""),
      ]),
    ),
  );
  function adjust(i: number, n: number) {
    const next = [...reserve];
    next[i] = Math.max(0, Math.floor(n || 0));
    patchContext({ reserve: next });
  }
  import Library from "../templates/Library.svelte";
  import { assemble, filled, excludeIssue } from "../../utils/export/assembly";
  import { editorHtml } from "../../stores";
  import type { PromptContext } from "../../types";

  import {
    optimizeContext,
    applySuggestions,
    type Suggestion,
  } from "../../utils/optimize";
  import { valuesRevision } from "../../utils/templates";
  import { tokenLimitSetting } from "$lib/tokenLimit";
  let target = $state<number | undefined>(),
    reduceTests = $state(true),
    allowExclude = $state(true),
    signature = $state(true),
    compactText = $state(false),
    includeExtras = $state(false);
  const fileId = $derived($activeFile?.id);
  const projectId = $derived($activeProject?.id);
  const inputs = $derived({
    fileId,
    projectId,
    ctx,
    html: $editorHtml,
    revision: $valuesRevision,
    origin: $treeOrigin,
    tree: $projectTreeNodes,
    filters: $filteredTreePathSet,
    attachments: $attachedFiles,
    model: $tokenLimitSetting.modelId,
    modelLimit: $tokenLimit.tokens,
    limit: target ?? $tokenLimit.tokens,
    target,
    reduceTests,
    allowExclude,
    signature,
    compactText,
    includeExtras,
  });
  let undo = $state.raw<{
    previous: PromptContext;
    applied: PromptContext;
    fileId?: string;
  } | null>(null);
  let plan = $state.raw<{
    inputs: typeof inputs;
    candidate: PromptContext;
    choices: Suggestion[];
    used: number;
    exact: boolean;
  } | null>(null);
  const current = $derived(plan?.inputs === inputs ? plan : null);
  let running = $state.raw<AbortController | null>(null);
  const working = $derived(!!running);
  function cancel() {
    if (running) plan = null;
    running?.abort();
    running = null;
  }
  $effect(() => {
    void inputs;
    void $inspectorOpen;
    plan = null;
    proposal = null;
    return cancel;
  });

  async function calculate(toggle?: Suggestion) {
    if (working || !Number.isSafeInteger(inputs.limit) || inputs.limit < 1)
      return;
    const start = inputs;
    const controller = new AbortController();
    running = controller;
    try {
      const html = filled(start.html);
      let candidate, choices, result;
      if (toggle && current) {
        choices = current.choices.map((s) =>
          s === toggle ? { ...s, enabled: !s.enabled } : s,
        );
        candidate = applySuggestions(start.ctx, choices, start.origin);
        result = await assemble(
          html,
          "md",
          candidate,
          false,
          true,
          controller.signal,
        );
      } else {
        plan = null;
        ({ candidate, choices, result } = await optimizeContext(
          start.ctx,
          html,
          start,
          controller.signal,
        ));
      }
      if (controller.signal.aborted || inputs !== start) return;
      const problem = result.issues.find((i) => i.fatal);
      if (problem) {
        plan = null;
        notifyError(problem.text);
        return;
      }
      plan = {
        inputs: start,
        candidate,
        choices,
        used: result.used + result.reserve,
        exact: result.exact,
      };
    } catch (error) {
      if (!controller.signal.aborted) {
        plan = null;
        notifyError(String(error));
      }
    } finally {
      if (running === controller) running = null;
    }
  }

  function applyPlan() {
    if (working || !current || !current.choices.some((item) => item.enabled))
      return;
    const previous = ctx;
    patchContext(current.candidate, true);
    undo = { previous, applied: $promptContext, fileId };
    plan = null;
  }
  let proposal = $state.raw<{
    path: string;
    mode: Mode;
    before: number;
    after: number;
  } | null>(null);
  async function compare(path: string, mode: Mode) {
    if (
      mode !== "exclude" &&
      ctx.paths.includes(path) &&
      (ctx.origins?.[path] ?? "legacy") !== $treeOrigin
    ) {
      sourceView.set({ path, rule: { mode } });
      return;
    }
    const original = inputs;
    const draft = structuredClone(ctx);
    if (!draft.paths.includes(path)) draft.paths.push(path);
    draft.rules = {
      ...draft.rules,
      [path]: { mode, pinned: ctx.rules?.[path]?.pinned },
    };
    draft.origins = { ...draft.origins, [path]: $treeOrigin };
    const before = $report?.used ?? 0;
    const after = await assemble(filled($editorHtml), "md", draft, false, true);
    if (original !== inputs) return;
    const error = after.issues.find(
      (i) => i.fatal && (!i.path || i.path === path),
    );
    if (error) {
      notifyError(error.text);
      return;
    }
    proposal = { path, mode, before, after: after.used };
  }
  import { notifyError } from "$lib/notify";
  function pin(path: string) {
    const current = ctx.rules?.[path] ?? { mode: "full" };
    patchContext({
      rules: { ...ctx.rules, [path]: { ...current, pinned: !current.pinned } },
    });
  }
</script>

<button
  type="button"
  class="icon-btn"
  title={$t("workspace.context")}
  aria-label={$t("workspace.context")}
  onclick={() => inspectorOpen.set(true)}><Settings2 size={16} /></button
>
{#if $inspectorOpen}
  <ModalShell
    width="dialog-large"
    label={$t("workspace.context")}
    onClose={() => inspectorOpen.set(false)}
  >
    <div class="studio inspector-dialog">
      <header>
        <h2>{$t("workspace.context")} · {$activeFile?.name}</h2>
        <button
          aria-label={$t("common.close")}
          onclick={() => inspectorOpen.set(false)}><X size={16} /></button
        >
      </header>
      <div class="tools">
        <label
          ><input type="checkbox" bind:checked={compact} />
          {$w("studio.compactView")}</label
        >
        <select
          aria-label={$w("studio.copyContextFrom")}
          onchange={(e) => {
            const f = $promptFiles.find((f) => f.id === e.currentTarget.value);
            if (f) patchContext(f.context ?? {}, true);
            e.currentTarget.value = "";
          }}
        >
          <option value="">{$w("studio.copyContextFromMore")}</option>
          {#each $promptFiles.filter((f) => f.id !== $activeFile?.id) as f (f)}<option
              value={f.id}>{f.name}</option
            >{/each}
        </select>
        <button onclick={() => patchContext({ paths: [], ids: [], rules: {} })}
          >{$w("studio.clearSelection")}</button
        >
      </div>
      {#if $counting}<p>{$t("common.loading")}</p>{:else if $report}
        <p class="inspector-summary">
          {$report.exact ? "o200k_base" : "≈"} · Markdown {$report.used.toLocaleString()}
          + {$w("studio.reserve")}
          {$report.reserve} · {$w("studio.remaining")}
          {(
            $tokenLimit.tokens -
            $report.used -
            $report.reserve
          ).toLocaleString()}
        </p>
        {#if $report.workerUnavailable}<p>
            {$t("studio.workerUnavailable")}
          </p>{/if}
        <p class="secondary-caption">
          {$t("studio.framing")} ≈ {$report.framingTokens} · {$t(
            "studio.approxParts",
          )}
        </p>
        {#each $report.issues as issue, idx (idx)}<p class="tone--warning">
            {issue.text}
          </p>{/each}
        {#if $report.files.some((f) => f.type === "image")}<p>
            {$w("studio.markdownIncludesImageDataSeparateUp")}
          </p>{/if}
      {/if}
      <details>
        <summary>{$w("studio.reserveAndCompareModels")}</summary>
        <div class="tools reserve-inputs">
          {#each [$w("studio.response"), $w("studio.system"), $w("studio.conversation")] as label, i (i)}
            <label
              >{label}
              <input
                type="number"
                min="0"
                value={reserve[i]}
                onchange={(e) => adjust(i, +e.currentTarget.value)}
              /></label
            >
          {/each}
        </div>
        <dl class="model-comparison">
          {#each MODEL_PRESETS as model (model)}
            <div>
              <dt>{model.label}</dt>
              <dd>
                ≈ {(
                  model.contextTokens -
                  ($report?.used ?? 0) -
                  reserve.reduce((a, b) => a + b, 0)
                ).toLocaleString()}
              </dd>
            </div>{/each}
        </dl>
      </details>
      {#if $report && ($report.groups.size || $report.mapTokens)}
        <details>
          <summary
            >{$t("codeMap.title")} · ≈ {$report.mapTokens} · {$t(
              "studio.sources",
            )}</summary
          >
          {#each [...$report.groups] as [name, num] (name)}<div class="row">
              <span>{name}</span>≈ {num.toLocaleString()}
            </div>{/each}
        </details>{/if}
      {#key $activeFile?.id}<Library />{/key}
      <details>
        <summary>{$w("studio.optimizeContext")}</summary>
        <div class="tools">
          <label
            ><input type="checkbox" bind:checked={signature} />
            {$w("studio.signatures")}</label
          >
          <label
            ><input type="checkbox" bind:checked={reduceTests} />
            {$w("studio.testsFirst")}</label
          >
          <label
            ><input type="checkbox" bind:checked={allowExclude} />
            {$w("studio.exclude")}</label
          >
          <label
            ><input type="checkbox" bind:checked={compactText} />{$t(
              "studio.compactText",
            )}</label
          >
          <label
            ><input type="checkbox" bind:checked={includeExtras} />{$t(
              "studio.includeExtras",
            )}</label
          >
          {#if working}<button onclick={cancel}>{$t("common.cancel")}</button
            >{/if}
        </div>
        <div class="tools">
          <input
            type="number"
            min="1"
            placeholder={String($tokenLimit.tokens)}
            bind:value={target}
          />
          <button
            disabled={working ||
              !Number.isSafeInteger(inputs.limit) ||
              inputs.limit < 1}
            onclick={() => calculate()}
            >{working ? $t("common.loading") : $w("studio.calculate")}</button
          >
          {#if current}
            <button
              disabled={working || !current.choices.some((s) => s.enabled)}
              onclick={applyPlan}>{$w("studio.apply")}</button
            >
          {/if}
          {#if undo && undo.applied === ctx && undo.fileId === fileId}
            <button
              disabled={working}
              onclick={() => {
                if (undo) patchContext(undo.previous, true);
                undo = null;
              }}>{$t("common.undo")}</button
            >
          {/if}
        </div>
        {#if current}
          {#each current.choices as item (JSON.stringify( [item.path, item.attachment] ))}
            <div class="row">
              <input
                type="checkbox"
                aria-label={item.path}
                checked={item.enabled}
                disabled={working}
                onchange={() => calculate(item)}
              />
              <details style="flex:1;min-width:0">
                <summary
                  >{item.attachment
                    ? $t("tokens.attachments") + " · "
                    : ""}{item.path} → {item.rule.compactText
                    ? $t("studio.compactText")
                    : modes()[item.rule.mode]} · ≈ −{item.saving}</summary
                >
                <pre>− {item.before}</pre>
                <pre>+ {item.after}</pre>
              </details>
            </div>
          {/each}
          <pre>{current.exact ? "" : "≈ "}{current.used} / {inputs.limit}</pre>
          {#if current.used > inputs.limit}<p class="tone--warning">
              {$t("tokens.over", { count: current.used - inputs.limit })}
            </p>{/if}
        {/if}
      </details>
      <label
        ><input type="checkbox" bind:checked={sorted} />
        {$w("studio.sortByTokenUse")}</label
      >
      {#each [...paths].sort( (a, b) => (sorted ? (costs.get("tree_" + b) ?? 0) - (costs.get("tree_" + a) ?? 0) : a.localeCompare(b)) ) as path (path)}
        <div class="row">
          <span
            ><button
              onclick={() =>
                sourceView.set({ path, rule: $report?.rules?.[path] })}
              >{path}</button
            >
            ≈ {costs.get("tree_" + path) ?? "—"}</span
          >
          <button onclick={() => pin(path)} aria-label={$w("studio.pin")}
            >{ctx.rules?.[path]?.pinned ? "★" : "☆"}</button
          ><select
            aria-label={path}
            value={$report?.rules?.[path]?.mode ??
              ctx.rules?.[path]?.mode ??
              "full"}
            onchange={(e) => {
              const m = e.currentTarget.value as Mode;
              if (m === "range")
                sourceView.set({ path, rule: $report?.rules?.[path] });
              else {
                e.currentTarget.value =
                  $report?.rules?.[path]?.mode ??
                  ctx.rules?.[path]?.mode ??
                  "full";
                void compare(path, m);
              }
            }}
          >
            {#each Object.entries(modes()) as [k, v] (k)}<option value={k}
                >{v}</option
              >{/each}</select
          ><button
            aria-label={$t("common.close")}
            onclick={() => excludeIssue({ path, text: path })}>×</button
          >
        </div>
        {#if proposal?.path === path}
          <div class="tools">
            {modes()[proposal.mode]} · {proposal.before} → {proposal.after} ({proposal.after -
              proposal.before})
            <button
              onclick={() => {
                if (proposal) include([path], proposal.mode);
                proposal = null;
              }}>{$t("studio.apply")}</button
            >
            <button onclick={() => (proposal = null)}
              >{$t("common.cancel")}</button
            >
          </div>{/if}
      {/each}
      {#each ctx.ids as id (id)}
        <div class="row">
          <span
            >{$attachedFiles.find((f) => f.id === id)?.name ?? id} · ≈ {costs.get(
              id,
            ) ?? "—"}</span
          ><button
            aria-label={$t("common.close")}
            onclick={() =>
              patchContext({ ids: ctx.ids.filter((i) => i !== id) })}>×</button
          >
        </div>
      {/each}
    </div>
  </ModalShell>
{/if}

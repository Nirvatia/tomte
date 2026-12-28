<script lang="ts">
  import { copyText } from "../../utils/copyText";
  import {
    sourceView,
    previousSources,
    include,
    modes,
    normalize,
    relocations,
    fingerprint,
  } from "../../utils/rules";
  import {
    activeProject,
    projectTreeNodes,
    promptContext,
    patchContext,
    selectedProjectFilePaths,
    treeOrigin,
    filteredTreePathSet,
  } from "../../stores";
  import { getSelectedTreeFilesAsAttachments } from "../../utils/projectTree";
  import { flatten } from "../../utils/export/assembly";
  import { t as w } from "$lib/i18n";
  import { locale, t } from "$lib/i18n";
  import ModalShell from "../ui/ModalShell.svelte";
  import { untrack, tick } from "svelte";
  import type { Mode } from "../../types";
  import { updateProject } from "../../utils/project/core";
  function star(path: string) {
    void updateProject((p) => ({
      ...p,
      favorites: p.favorites?.includes(path)
        ? p.favorites.filter((v) => v !== path)
        : [...(p.favorites ?? []), path],
    }));
  }
  let mode = $state<Mode>("full"),
    text = $state<string | null>(null),
    error = $state(""),
    ranges = $state<number[][]>([]),
    start = 0,
    limit = $state(400);
  const ruleForView = $derived(
    $sourceView ? $promptContext.rules?.[$sourceView.path] : undefined,
  );
  const detached = $derived(
    !!$sourceView &&
      ($sourceView.edit
        ? ($sourceView.origin ?? "legacy") !== $treeOrigin
        : $promptContext.paths.includes($sourceView.path) &&
          !$selectedProjectFilePaths.has($sourceView.path)),
  );
  const restoring = $derived(
    !!$sourceView?.edit &&
      $promptContext.rules?.[$sourceView.path]?.mode === "exclude",
  );
  const changed = $derived(
    !!ruleForView?.fingerprint &&
      text !== null &&
      fingerprint(text) !== ruleForView.fingerprint,
  );
  const suggested = $derived(
    changed && ruleForView && text ? relocations(text, ruleForView) : [],
  );
  let oldLines = $state.raw<string[]>([]);
  const lines = $derived(text?.split("\n") ?? []);
  let relocated = $state<Record<number, number[]>>({});
  let options = $derived.by(() => {
    void $locale;
    return modes();
  });
  $effect(() => {
    const src = $sourceView,
      nodes = $projectTreeNodes;
    if (!src) return;
    let valid = true;
    const rule = untrack(() => $promptContext.rules?.[src.path]);
    oldLines = [];
    const prior = rule && previousSources.get(rule);
    if (prior)
      void prior
        .text()
        .then((value) => {
          if (valid && fingerprint(value) === rule?.fingerprint)
            oldLines = value.split("\n");
        })
        .catch(() => {
          /* The current source remains available. */
        });
    relocated = {};
    mode = src.rule?.mode ?? rule?.mode ?? "full";
    ranges = src.rule?.ranges ?? rule?.ranges ?? [];
    text = null;
    error = "";
    start = 0;
    limit = Math.max(400, (src.line ?? 0) + 100);
    if (!src.paths)
      void getSelectedTreeFilesAsAttachments(
        flatten(nodes).filter((n) => n.path === src.path),
        [src.path],
      )
        .then(async ([file]) => {
          if (!valid) return;
          text = file.content ?? "";
          await tick();
          if (src.line)
            document
              .getElementById("source-" + src.line)
              ?.scrollIntoView({ block: "center" });
        })
        .catch((e) => {
          if (valid) error = String(e);
        });
    return () => {
      valid = false;
    };
  });
  function select(n: number, shift: boolean) {
    mode = "range";
    if (shift && start) ranges = normalize([...ranges, [start, n]]);
    else {
      start = n;
      ranges = normalize([...ranges, [n, n]]);
    }
  }
</script>

{#if $sourceView}
  {@const src = $sourceView}
  <ModalShell
    width="dialog-wide"
    label={src.path}
    onClose={() => sourceView.set(null)}
  >
    <div class="studio">
      <h2>
        {#if src.edit}
          <select
            value={src.path}
            onchange={(e) =>
              sourceView.set({ ...src, path: e.currentTarget.value })}
          >
            {#each flatten($projectTreeNodes) as file (file.path)}<option
                value={file.path}>{file.path}</option
              >{/each}</select
          >
        {:else}{src.path}{/if}
        <button title={$t("studio.favorites")} onclick={() => star(src.path)}
          >{$activeProject?.favorites?.includes(src.path) ? "★" : "☆"}</button
        >
        <button onclick={() => copyText(src.path)}>{$t("common.copy")}</button>
      </h2>
      {#if detached}<p role="status">{$w("studio.detached")}</p>{/if}
      {#if $filteredTreePathSet.has(src.path)}<p>
          {$w("studio.filteredOut")}
        </p>{/if}
      <div class="tools">
        <select bind:value={mode} aria-label={$t("workspace.context")}
          >{#each Object.entries(options) as [k, v] (k)}<option value={k}
              >{v}</option
            >{/each}</select
        >
        <button
          class="primary"
          disabled={(mode !== "exclude" &&
            detached &&
            ($filteredTreePathSet.has(src.path) || text === null)) ||
            (mode === "range" &&
              (!!src.paths || !ranges.length || text === null))}
          onclick={() => {
            if (src.edit) {
              if (restoring && mode !== "exclude") {
                const rules = { ...$promptContext.rules };
                delete rules[src.path];
                patchContext({ rules });
              }
              src.edit(
                src.path,
                mode,
                ranges.map((pair) => pair.join("-")).join(","),
                text ? fingerprint(text) : "",
              );
            } else
              include(
                src.paths ?? [src.path],
                mode,
                $state.snapshot(ranges),
                text ?? undefined,
              );
            sourceView.set(null);
          }}
          >{mode === "exclude"
            ? options.exclude
            : restoring
              ? $w("studio.restoreRef")
              : detached
                ? $w("studio.relink")
                : $w("studio.addToContext")}</button
        >
        <button onclick={() => sourceView.set(null)}
          >{$t("common.close")}</button
        >
      </div>
      {#if src.paths}
        {#if mode === "range"}
          {#each src.paths as path (path)}<button
              onclick={() =>
                sourceView.set({
                  path,
                  rule: {
                    mode: "range",
                    ranges: $promptContext.rules?.[path]?.ranges ?? [],
                  },
                })}>{path} ↗</button
            >{/each}
        {:else}{src.paths.length} · {src.paths.slice(0, 20).join(", ")}{/if}
      {:else if error}{error}
      {:else if text !== null}
        {#if changed}<p class="tone--warning">
            {$t("studio.fileChangedCheckLines")}
          </p>
          {#each suggested as suggestion, i (i)}
            {@const pair = suggestion.range}
            {@const original = ruleForView?.ranges?.[suggestion.index] ?? []}
            <div class="row">
              <span>L{original.join("–")} → L{pair.join("–")}</span>
              <button
                aria-pressed={relocated[suggestion.index]?.[0] === pair[0]}
                onclick={() => {
                  mode = "range";
                  relocated[suggestion.index] = pair;
                  ranges = normalize(
                    (ruleForView?.ranges ?? []).map(
                      (range, i) => relocated[i] ?? range,
                    ),
                  );
                  limit = Math.max(limit, pair[1]);
                  tick().then(() =>
                    document
                      .getElementById("source-" + pair[0])
                      ?.scrollIntoView({ block: "center" }),
                  );
                }}>{$t("studio.apply")}</button
              >
            </div>
            <div class="compare-snippet">
              {#if oldLines.length}<pre>− L{original[0] + "\n"}{oldLines
                    .slice(
                      Math.max(0, original[0] - 3),
                      Math.min(original[1] + 2, original[0] + 12),
                    )
                    .join("\n")}</pre>{/if}
              <pre>+ L{pair[0] + "\n"}{lines
                  .slice(
                    Math.max(0, pair[0] - 3),
                    Math.min(pair[1] + 2, pair[0] + 12),
                  )
                  .join("\n")}</pre>
            </div>
          {/each}
        {/if}
        <div class="tools">
          Shift + {$w("studio.clickForRange")}
          {ranges.map((a) => a.join("–")).join(", ")}
          <button
            onclick={() => {
              relocated = {};
              ranges = [];
              start = 0;
            }}>×</button
          >
        </div>
        <div class="source-lines">
          {#each lines.slice(0, limit) as line, i (i)}
            <button
              id={"source-" + (i + 1)}
              class:chosen={ranges.some(([a, b]) => i + 1 >= a && i + 1 <= b) ||
                src.line === i + 1}
              onclick={(e) => select(i + 1, e.shiftKey)}
              ><b>{i + 1}</b>{line}</button
            >
          {/each}
          {#if limit < lines.length}<button onclick={() => (limit += 500)}
              >+500</button
            >{/if}
        </div>
      {:else}{$t("common.loading")}{/if}
    </div></ModalShell
  >
{/if}

<style lang="scss">
  .compare-snippet {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
    gap: 16px;
  }
  .compare-snippet pre {
    overflow: auto;
    max-height: 12rem;
  }
  .source-lines {
    max-height: 53dvh;
    overflow: auto;
  }
  .source-lines button {
    display: block;
    width: max-content;
    min-width: 100%;
    text-align: left;
    white-space: pre;
    font: 13px/1.6 var(--font-mono);
    background: none;
    border-radius: 0;
    padding: 3px 8px;
    max-width: none;
  }
  .source-lines b {
    display: inline-block;
    width: 5em;
    text-align: right;
    padding-right: 1em;
    color: var(--text-tertiary);
    user-select: none;
  }
  .source-lines button:hover {
    background: var(--hover);
    color: var(--text-primary);
  }
  .source-lines .chosen {
    background: var(--accent-dim);
    color: var(--accent-hover);
  }
</style>

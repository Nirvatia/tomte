<script lang="ts">
  import ModalShell from "../ui/ModalShell.svelte";
  import { t } from "$lib/i18n";
  import { X, Copy, Check, Folder, LoaderCircle } from "@lucide/svelte";
  import { projectTreeNodes, projectTreeRootName } from "../../stores";
  import Dependencies from "./Dependencies.svelte";
  import {
    codeIndex,
    outline,
    invalidRange,
    inspectNode,
    type Indexed,
  } from "../../utils/symbols";
  import {
    promptContext,
    patchContext,
    filteredTreePathSet,
    readyTreeFilters,
    editorHtml,
    treeOrigin,
  } from "../../stores";
  import {
    allowedInMap,
    coverage,
    isEnvironmentFile,
  } from "../../utils/mapCoverage";
  import { copyText } from "../../utils/copyText";
  import { flatten, resolveSources } from "../../utils/export/assembly";
  import { estimateTokens } from "../../utils/tokens";
  import { sourceView, include, normalize } from "../../utils/rules";
  import { t as w } from "$lib/i18n";
  import { untrack } from "svelte";
  import type { Editor } from "@tiptap/core";
  import type { TreeNode } from "../../utils/projectTree";
  import CodeMapFolderItem from "./CodeMapFolderItem.svelte";

  interface Props {
    editor?: Editor | null;
    isOpen?: boolean;
    onClose?: () => void;
  }
  let { editor, isOpen = false, onClose = () => {} }: Props = $props();

  let selectedNode = $state.raw<TreeNode | null>(null);
  let level = $state("signature"),
    selected = $state(false),
    query = $state(""),
    omitted = $state<string[]>([]);
  let index = $state.raw<Indexed[]>([]),
    progress = $state(""),
    seq = 0;
  let report = $state<{
    noContent: string[];
    failed: string[];
    environment: string[];
  } | null>(null);
  let generateError = $state(""),
    copied = $state(false),
    isGenerating = $state(false);
  const selection = $derived.by(() => {
    void $treeOrigin;
    return resolveSources(
      new DOMParser().parseFromString(isOpen ? $editorHtml : "", "text/html"),
      $promptContext,
    );
  });
  const filtered = $derived(
    index.filter(
      (f) =>
        !$filteredTreePathSet.has(f.path) &&
        allowedInMap(selection, f.path) &&
        (!selected || selection.requested.has(f.path)),
    ),
  );
  const rules = $derived(
    Object.fromEntries(
      [...selection.requested].map((path) => [path, selection.rules[path]]),
    ),
  );
  const invalid = $derived(
    level === "full" &&
      filtered.find(
        (f) =>
          invalidRange(f, rules[f.path]) ||
          selection.issues.some((i) => i.fatal && i.path === f.path),
      ),
  );
  const generatedMap = $derived(
    invalid ? "" : outline(filtered, level, omitted, rules),
  );
  const root = $derived<TreeNode>({
    name: $projectTreeRootName || "root",
    path: "",
    type: "directory",
    children: $projectTreeNodes,
  });
  function folders(node: TreeNode): TreeNode[] {
    return [
      node,
      ...node.children
        .filter((child) => child.type === "directory")
        .flatMap(folders),
    ];
  }
  const directories = $derived(isOpen ? folders(root) : []);
  function cancel() {
    seq++;
    isGenerating = false;
  }
  function handleSelect(node: TreeNode) {
    cancel();
    selectedNode = node;
    index = [];
    report = null;
    generateError = "";
    progress = "";
    copied = false;
  }
  $effect(() => {
    const current = root;

    if (!isOpen) {
      cancel();
      return;
    }
    const cfg = untrack(() => $promptContext.map);
    level = cfg?.level ?? "signature";
    selected = cfg?.selected ?? false;
    omitted = cfg?.omitted ?? [];
    function lookup(node: TreeNode): TreeNode | undefined {
      if (node.path === cfg?.folder) return node;
      for (const n of node.children) {
        const found = lookup(n);
        if (found) return found;
      }
    }
    handleSelect(lookup(current) ?? current);
  });
  async function handleGenerate() {
    if (!selectedNode) return;
    const tree = $projectTreeNodes;
    const token = ++seq;
    isGenerating = true;
    const filters = await readyTreeFilters();
    if (seq !== token || tree !== $projectTreeNodes) return;
    const nodes = flatten(selectedNode.children).filter(
      (n) =>
        !filters.excluded.has(n.path) &&
        (!selected || selection.requested.has(n.path)),
    );
    patchContext({
      map: {
        folder: selectedNode.path,
        level,
        selected,
        omitted: $state.snapshot(omitted),
      },
    });
    const files: Indexed[] = [],
      failed: string[] = [...filters.failures],
      noContent: string[] = [],
      environment: string[] = [];
    index = [];
    report = null;
    for (const [i, n] of nodes.entries()) {
      if (seq !== token || tree !== $projectTreeNodes) return;
      if ($filteredTreePathSet.has(n.path)) continue;
      if (isEnvironmentFile(n.path)) environment.push(n.path);
      if (!allowedInMap(selection, n.path)) continue;
      progress = i + 1 + " / " + nodes.length;
      try {
        const f = await inspectNode(n);
        if (f) files.push(f);
        else noContent.push(n.path);
      } catch {
        failed.push(n.path);
      }
      if (i % 20 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    if (seq !== token || tree !== $projectTreeNodes) return;
    index = files;
    codeIndex.set(files);
    report = { failed, noContent, environment };
    isGenerating = false;
  }
  function insert() {
    if (!editor || !generatedMap) return;
    let range: { from: number; to: number } | undefined;
    editor.state.doc.forEach((n, pos) => {
      if (n.type.name === "codeMapBlock")
        range = { from: pos, to: pos + n.nodeSize };
    });
    const block = {
      type: "codeMapBlock",
      attrs: {
        "data-coverage": coverage(filtered, level === "full", selection),
      },
      content: [{ type: "text", text: generatedMap }],
    };
    if (range) editor.commands.insertContentAt(range, block);
    else editor.commands.insertContent(block);
    if (selectedNode)
      patchContext({
        map: {
          folder: selectedNode.path,
          level,
          selected,
          omitted: $state.snapshot(omitted),
        },
      });
    onClose();
  }
  async function handleCopy() {
    if (!generatedMap) return;
    const text = generatedMap;
    if (
      await copyText(text, {
        message: $w("studio.maskMap"),
        current: () => isOpen && text === generatedMap,
      })
    ) {
      copied = true;
      setTimeout(() => (copied = false), 2000);
    }
  }
</script>

{#if isOpen}
  <ModalShell
    label={$t("codeMap.dialog")}
    {onClose}
    width="max-w-5xl"
    panelClass="flex h-[90dvh] sm:h-[80vh] flex-col"
  >
    <div
      class="flex shrink-0 items-center justify-between border-b border-[var(--border)] px-6 py-4"
    >
      <h3
        class="flex items-center gap-2 text-lg font-bold text-[var(--text-primary)]"
      >
        <Folder size={20} class="text-[var(--accent)]" />
        {$t("codeMap.title")}
      </h3>
      <button
        type="button"
        onclick={onClose}
        class="icon-btn"
        aria-label={$t("common.close")}
      >
        <X size={18} />
      </button>
    </div>

    <div
      class="studio shrink-0"
      style="padding:4px 14px;max-height:34dvh;overflow:auto"
    >
      <div class="tools">
        <select
          class="sm:hidden"
          aria-label={$t("codeMap.pickFolder")}
          value={selectedNode?.path ?? ""}
          onchange={(e) =>
            handleSelect(
              directories.find((n) => n.path === e.currentTarget.value) ?? root,
            )}
        >
          {#each directories as folder (folder.path)}<option value={folder.path}
              >{folder.path || $w("studio.wholeProject")}</option
            >{/each}
        </select>
        <button class="hidden sm:block" onclick={() => handleSelect(root)}
          >{$w("studio.wholeProject")}</button
        >
        <label
          ><input
            type="checkbox"
            bind:checked={selected}
            onchange={() => handleSelect(selectedNode ?? root)}
          />
          {$w("studio.selectionOnly")}</label
        >
        <select bind:value={level} aria-label={$t("codeMap.title")}
          ><option value="tree">{$w("studio.structure")}</option><option
            value="names">{$w("studio.names")}</option
          ><option value="signature">{$w("studio.signatures")}</option><option
            value="docs">{$w("studio.docsAndImports")}</option
          ><option value="full">{$w("studio.full")}</option></select
        >
        {#if isGenerating}<button onclick={cancel}>{progress} ×</button>{/if}
        {#if generatedMap}<input
            bind:value={query}
            placeholder={$t("studio.mapSearch")}
            aria-label={$t("studio.mapSearch")}
          /><button onclick={insert}>{$w("studio.insertOrUpdate")}</button>
          ≈ {estimateTokens(generatedMap)} / {estimateTokens(
            index.map((f) => f.text).join(""),
          )}
        {/if}
      </div>
    </div>
    <div class="flex min-h-0 flex-1 overflow-hidden">
      <div
        class="hidden sm:flex w-1/3 min-w-0 flex-col border-r border-[var(--border)]"
      >
        <div
          class="border-b border-[var(--border)] px-4 py-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)]"
        >
          {$t("codeMap.pickFolder")}
        </div>
        <div class="flex-1 overflow-y-auto p-2">
          {#if $projectTreeNodes.length === 0}
            <div class="p-4 text-center text-sm text-[var(--text-tertiary)]">
              {$t("codeMap.emptyTree")}
            </div>
          {:else}
            {#each $projectTreeNodes as node (node.path)}
              {#if node.type === "directory"}
                <CodeMapFolderItem
                  {node}
                  selectedPath={selectedNode?.path || ""}
                  onSelect={handleSelect}
                />
              {/if}
            {/each}
          {/if}
        </div>
      </div>

      <div class="flex w-full sm:w-2/3 min-w-0 flex-col bg-[var(--bg-darkest)]">
        <div
          class="flex flex-wrap gap-2 items-center justify-between border-b border-[var(--border)] px-4 py-2"
        >
          <span
            class="min-w-0 break-all text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)]"
          >
            {selectedNode
              ? $t("codeMap.mapFor", { name: selectedNode.name })
              : $t("codeMap.result")}
          </span>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              onclick={handleGenerate}
              disabled={!selectedNode || isGenerating}
              class="flex items-center gap-1 rounded px-3 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-lighter)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              {#if isGenerating}
                <LoaderCircle size={14} class="animate-spin" />
                <span>{$t("codeMap.generating")}</span>
              {:else}
                <span>{$t("codeMap.generate")}</span>
              {/if}
            </button>
            {#if generatedMap}
              <button
                type="button"
                onclick={handleCopy}
                class="flex items-center gap-1 rounded px-3 py-1 text-xs font-medium transition-colors {copied
                  ? 'text-[var(--success)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-lighter)] hover:text-[var(--text-primary)]'}"
              >
                {#if copied}
                  <Check size={14} />
                  <span>{$t("common.copied")}</span>
                {:else}
                  <Copy size={14} />
                  <span>{$t("common.copy")}</span>
                {/if}
              </button>
            {/if}
          </div>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
          {#if report && (report.noContent.length > 0 || report.failed.length > 0)}
            <div
              class="mb-3 rounded bg-[var(--warning)]/10 px-3 py-2 text-xs text-[var(--text-secondary)]"
              role="status"
            >
              {#if report.noContent.length > 0}
                <p>
                  {$t("codeMap.skippedNoContent", {
                    count: report.noContent.length,
                  })}
                </p>
              {/if}
              {#if report.failed.length > 0}
                <p class="mt-1">
                  {$t("codeMap.failed", {
                    files:
                      report.failed.length > 5
                        ? $t("codeMap.andMore", {
                            files: report.failed.slice(0, 5).join(", "),
                            count: report.failed.length - 5,
                          })
                        : report.failed.join(", "),
                  })}
                </p>
              {/if}
            </div>
          {/if}
          {#if report?.environment.length}<p
              role="status"
              class="text-sm text-[var(--warning)]"
            >
              {$w("studio.skipEnvironment")}
              {report.environment.join(", ")}
            </p>{/if}
          {#if invalid}<p role="alert">
              {$w("studio.checkRange")} · {invalid.path}
            </p>
          {:else if generateError}
            <p class="text-sm text-[var(--error)]" role="alert">
              {generateError}
            </p>
          {:else if report && !generatedMap}
            <p class="text-sm text-[var(--text-tertiary)]">
              {$t("codeMap.nothingSupported")}
            </p>
          {/if}
          {#if generatedMap}
            <div class="studio" style="padding:0">
              <Dependencies files={filtered} />{#each filtered as file (file)}
                {@const found = file.symbols.filter((s) =>
                  (file.path + " " + s.label)
                    .toLowerCase()
                    .includes(query.toLowerCase()),
                )}
                {#if found.length || file.path
                    .toLowerCase()
                    .includes(query.toLowerCase())}
                  <details open={!!query}>
                    <summary>{file.path} · {found.length}</summary>
                    <button onclick={() => sourceView.set({ path: file.path })}
                      >{file.path} ↗</button
                    >
                    {#each found as symbol, idx (idx)}
                      {@const key =
                        file.path + ":" + symbol.line + symbol.label}
                      <div
                        class="row"
                        style:padding-left={Math.min(symbol.depth ?? 0, 5) *
                          16 +
                          "px"}
                      >
                        <input
                          type="checkbox"
                          checked={!omitted.includes(key)}
                          aria-label={symbol.label}
                          onchange={(e) =>
                            (omitted = e.currentTarget.checked
                              ? omitted.filter((k) => k !== key)
                              : [...omitted, key])}
                        />
                        <span
                          ><button
                            onclick={() =>
                              sourceView.set({
                                path: file.path,
                                line: symbol.line,
                              })}>{symbol.label}</button
                          ></span
                        >
                        <button
                          title={$t("workspace.context")}
                          onclick={() =>
                            include(
                              [file.path],
                              "range",
                              normalize([
                                ...($promptContext.rules?.[file.path]?.ranges ??
                                  []),
                                [symbol.line, symbol.end],
                              ]),
                              file.text,
                            )}
                          >+ L{symbol.line}–{symbol.end} · ≈ {symbol.cost}</button
                        >
                      </div>
                    {/each}
                  </details>
                {/if}
              {/each}
            </div>
            <pre
              class="font-mono text-xs text-[var(--text-primary)] whitespace-pre-wrap">{generatedMap}</pre>
          {:else if !report && !generateError}
            <div
              class="flex h-full items-center justify-center text-sm text-[var(--text-tertiary)]"
            >
              {selectedNode
                ? $t("codeMap.pressGenerate")
                : $t("codeMap.pickFolderLeft")}
            </div>
          {/if}
        </div>
      </div>
    </div>
  </ModalShell>
{/if}

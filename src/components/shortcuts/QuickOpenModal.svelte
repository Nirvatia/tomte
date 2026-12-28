<script lang="ts">
  import { t } from "$lib/i18n";
  import { FileText, Search } from "@lucide/svelte";

  import ModalShell from "../ui/ModalShell.svelte";
  import { autofocus } from "$lib/actions/autofocus";
  import {
    promptSearch,
    editorHtml,
    activeFileId,
    isQuickOpenOpen,
    promptFiles,
  } from "../../stores";
  import { pinPromptFile } from "../../utils/projectActions";

  let query = $state("");
  let highlighted = $state(0);

  import { t as w } from "$lib/i18n";
  import {
    projectTreeNodes,
    filteredTreePathSet,
    readyTreeFilters,
    attachedFiles,
    activeProject,
  } from "../../stores";
  import { codeIndex, inspectNode, type Indexed } from "../../utils/symbols";
  import { flatten } from "../../utils/export/assembly";
  import { sourceView } from "../../utils/rules";
  import { estimateTokens } from "../../utils/tokens";
  import {
    loadProjectSummaries,
    type ProjectSummary,
  } from "../../utils/projectDb";
  import { switchProject } from "../../utils/project/projects";
  import { updateProject } from "../../utils/project/core";
  let scope = $state("all"),
    loading = $state(false),
    skip = $state<string[]>([]),
    recent = $state.raw<ProjectSummary[]>([]);
  let ext = $state(""),
    min = $state(0),
    tokens = $state(0),
    seq = 0;
  $effect(() => {
    if ($isQuickOpenOpen)
      void loadProjectSummaries().then(
        (all) =>
          (recent = all
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, 8)),
      );
  });
  async function scan() {
    scope = "source";
    const key = ++seq,
      root = $projectTreeNodes;
    loading = true;
    skip = [];
    const list: Indexed[] = [];
    const filters = await readyTreeFilters();
    if (key !== seq || root !== $projectTreeNodes) {
      loading = false;
      return;
    }
    skip = [...filters.failures];
    for (const n of flatten(root)) {
      if (key !== seq || root !== $projectTreeNodes) break;
      if ($filteredTreePathSet.has(n.path)) continue;
      const f = await inspectNode(n).catch(() => null);
      if (key !== seq || root !== $projectTreeNodes) break;
      if (f) list.push(f);
      else skip.push(n.path);
    }
    if (key === seq && root === $projectTreeNodes) codeIndex.set(list);
    loading = false;
  }
  const duplicates = $derived.by(() => {
    const map = new Map<string, string[]>();
    for (const f of $attachedFiles) {
      const value = f.content ?? f.dataUrl;
      if (value !== undefined)
        map.set(value, [...(map.get(value) ?? []), f.name]);
    }
    return [...map.values()].filter((names) => names.length > 1);
  });
  const limit = 180;
  const matches = $derived.by(() => {
    if (!$isQuickOpenOpen) return [];
    const q = query.trim().toLowerCase();
    const items: {
      id: string;
      name: string;
      path?: string;
      line?: number;
      term?: string;
    }[] = [];
    if (scope === "recent")
      return recent
        .filter((p) => p.name.toLowerCase().includes(q))
        .map((p) => ({ id: p.id, name: p.name }));
    if (scope !== "source" && scope !== "stars")
      for (const f of $promptFiles) {
        if (items.length > limit) break;
        const name = (f.folder ? f.folder + "/" : "") + f.name;
        if (name.toLowerCase().includes(q)) {
          items.push({ id: f.id, name });
          continue;
        }
        const doc = new DOMParser().parseFromString(
          f.id === $activeFileId ? $editorHtml : f.content,
          "text/html",
        );
        const block = Array.from(
          doc.body.querySelectorAll("p,h1,h2,h3,h4,h5,h6,pre"),
        ).find((n) => n.textContent?.toLowerCase().includes(q));
        if (block) {
          const text = block.textContent ?? "";
          const at = text.toLowerCase().indexOf(q);
          items.push({
            id: f.id,
            name: name + " · " + text.slice(Math.max(0, at - 20), at + 65),
            term: text.slice(at, at + q.length),
          });
        }
      }
    if (scope === "prompts" || (!q && scope === "all")) return items;
    const lookup = new Map($codeIndex.map((f) => [f.path, f]));
    for (const n of flatten($projectTreeNodes)) {
      if (items.length > limit) break;
      if (scope === "stars" && !$activeProject?.favorites?.includes(n.path))
        continue;
      const f = $filteredTreePathSet.has(n.path)
        ? undefined
        : lookup.get(n.path);
      if (
        scope === "source" &&
        ((ext.trim() &&
          !n.path.toLowerCase().endsWith(ext.trim().toLowerCase())) ||
          (min &&
            (n.fileRef instanceof File
              ? n.fileRef.size
              : (n.bytes ?? (f ? new Blob([f.text]).size : 0))) < min) ||
          (tokens && (!f || estimateTokens(f.text) < tokens)))
      )
        continue;
      const path = n.path;
      if (path.toLowerCase().includes(q))
        items.push({ path, id: "path:" + path, name: path });
      if (f && q) {
        const lines = f.text.split("\n");
        for (let i = 0; i < lines.length && items.length <= limit; i++)
          if (lines[i].toLowerCase().includes(q))
            items.push({
              id: i + ":" + path,
              path,
              line: i + 1,
              name:
                path + " · L" + (i + 1) + " " + lines[i].trim().slice(0, 90),
            });
      }
    }
    return items;
  });
  const results = $derived(matches.slice(0, limit));
  async function folder() {
    const id = $activeFileId;
    const name = prompt(
      $w("studio.promptFolder"),
      $activeProject?.files.find((f) => f.id === id)?.folder ?? "",
    );
    if (name !== null)
      await updateProject((p) => ({
        ...p,
        files: p.files.map((f) => (f.id === id ? { ...f, folder: name } : f)),
      }));
  }
  $effect(() => {
    void query;
    void scope;
    void results;
    highlighted = 0;
    document.getElementById("quick-open-results")?.scrollTo(0, 0);
  });

  function close() {
    seq++;
    isQuickOpenOpen.set(false);
    query = "";
  }

  function open(fileId: string) {
    const item = results.find((f) => f.id === fileId);
    close();
    if (scope === "recent") void switchProject(fileId);
    else if (item && "path" in item && typeof item.path === "string")
      sourceView.set({
        path: item.path,
        line: "line" in item ? Number(item.line) : undefined,
      });
    else
      void pinPromptFile(fileId).then(() => {
        if (
          item &&
          "term" in item &&
          typeof item.term === "string" &&
          $activeFileId === fileId
        )
          promptSearch.set({ id: fileId, term: item.term });
      });
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const count = results.length || 1;
      highlighted = (highlighted + step + count) % count;
      document
        .getElementById("quick-open-" + results[highlighted]?.id)
        ?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      const file = results[highlighted];
      if (file) open(file.id);
    }
  }
</script>

{#if $isQuickOpenOpen}
  <ModalShell
    label={$t("hotkeys.quickOpen")}
    onClose={close}
    placement="top"
    panelClass="max-h-[84dvh]"
  >
    <div
      class="flex items-center gap-2 mx-3 mt-3 rounded-lg bg-[var(--field)] px-4 text-[var(--text-tertiary)]"
    >
      <Search size={17} /><input
        use:autofocus
        bind:value={query}
        onkeydown={handleKeydown}
        type="text"
        placeholder={scope === "prompts"
          ? $t("quickOpen.placeholder")
          : $t("studio.searchHint")}
        aria-label={$t("quickOpen.input")}
        aria-controls="quick-open-results"
        aria-activedescendant={results[highlighted]
          ? `quick-open-${results[highlighted].id}`
          : undefined}
        class="w-full bg-transparent px-1 py-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none"
      />
      <kbd class="font-mono text-caption">Esc</kbd>
    </div>
    <div class="studio" style="padding:4px 12px;max-height:32dvh;overflow:auto">
      <div class="tools">
        <select bind:value={scope} aria-label={$t("hotkeys.quickOpen")}
          ><option value="all">{$w("studio.everywhere")}</option><option
            value="prompts">{$w("studio.prompts")}</option
          ><option value="source">{$w("studio.sources")}</option><option
            value="stars">★ {$t("studio.favorites")}</option
          ><option value="recent">{$w("studio.recentProjects")}</option></select
        >
        <button onclick={() => (loading ? seq++ : scan())}
          >{loading ? $t("common.cancel") : $w("studio.searchCode")}</button
        >
        <button onclick={folder}>{$w("studio.promptFolder")}</button>
      </div>
      {#if scope === "source"}<div class="tools">
          <input style="width:5em" placeholder=".ts" bind:value={ext} /><label
            >≥ <input style="width:6em" type="number" bind:value={min} /> B</label
          ><label
            >≥ <input style="width:6em" type="number" bind:value={tokens} /> T</label
          >
        </div>{/if}
      {#if skip.length}<p>{$w("studio.unread")} · {skip.join(", ")}</p>{/if}
      {#each duplicates as names, i (i)}<p>
          {$w("studio.duplicates")} · {names.join(" = ")}
        </p>{/each}
    </div>
    {#if matches.length > limit}<p
        class="px-4 pb-1 text-xs text-[var(--text-secondary)]"
        role="status"
      >
        {$t("studio.limitedResults", { count: limit })}
      </p>{/if}
    <ul
      id="quick-open-results"
      role="listbox"
      class="max-h-80 space-y-1 overflow-y-auto p-3"
    >
      {#each results as file, index (file.id)}
        <li
          id="quick-open-{file.id}"
          role="option"
          aria-selected={index === highlighted}
          class="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2.5 text-ui {index ===
          highlighted
            ? 'bg-[var(--accent-dim)] text-[var(--text-primary)]'
            : 'text-[var(--text-secondary)]'}"
          onclick={() => open(file.id)}
          onkeydown={() => {}}
          onmousemove={() => (highlighted = index)}
        >
          <FileText size={14} class="shrink-0" />
          <span class="truncate">{file.name}</span>
          {#if file.id === $activeFileId}
            <span class="ml-auto text-caption text-[var(--text-tertiary)]"
              >{$t("quickOpen.open")}</span
            >
          {/if}
        </li>
      {:else}
        <li class="px-4 py-3 text-ui text-[var(--text-tertiary)]">
          {$t("common.nothingFound")}
        </li>
      {/each}
    </ul>
  </ModalShell>
{/if}

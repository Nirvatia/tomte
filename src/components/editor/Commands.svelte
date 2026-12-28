<script lang="ts">
  import { watchTransactions } from "$lib/tiptap/transactions";
  import type { Editor } from "@tiptap/core";
  import { t as w } from "$lib/i18n";
  import { t } from "$lib/i18n";
  import { codeIndex } from "../../utils/symbols";
  import {
    projectTreeNodes,
    treeOrigin,
    promptContext,
    patchContext,
    activeFileId,
    projectTreeString,
    treeFilters,
    treeScope,
    isCodeMapOpen,
    isQuickOpenOpen,
    inspectorOpen,
    filteredTreePathSet,
  } from "../../stores";
  import { loadTags } from "../../utils/tags";
  import { flatten } from "../../utils/export/assembly";
  import { estimateTokens } from "../../utils/tokens";
  import { fingerprint, modes } from "../../utils/rules";
  let { editor }: { editor: Editor | null } = $props();
  let term = $state(""),
    start = 0,
    choice = $state(0),
    mode = $state("full"),
    pos = $state("");
  import { requestConfirm } from "../../stores/confirm";
  interface Entry {
    path?: string;
    label: string;
    run: () => unknown;
  }
  const results = $derived.by((): Entry[] => {
    const e = editor;
    if (!e || !term) return [];
    const q = term.slice(1).toLowerCase();
    if (term[0] === "/") {
      const entries: Entry[] = [
        {
          label: $w("studio.heading"),
          run: () => e.commands.toggleHeading({ level: 2 }),
        },
        { label: $w("studio.list"), run: () => e.commands.toggleBulletList() },
        {
          label: $w("studio.checklist"),
          run: () => e.commands.toggleTaskList(),
        },
        {
          label: $w("studio.table"),
          run: () => e.commands.insertTable({ rows: 3, cols: 3 }),
        },
        { label: $w("studio.code"), run: () => e.commands.toggleCodeBlock() },
        {
          label: $w("studio.variable"),
          run: () => e.commands.insertContent("{{name}}"),
        },
        { label: $w("studio.sources"), run: () => isQuickOpenOpen.set(true) },
        { label: $t("workspace.context"), run: () => inspectorOpen.set(true) },
        {
          label: $t("tree.insert"),
          run: () => e.commands.insertProjectTree($projectTreeString),
        },
        { label: $t("codeMap.title"), run: () => isCodeMapOpen.set(true) },
        {
          label: $w("studio.divider"),
          run: () => e.commands.setHorizontalRule(),
        },
        ...loadTags().map((tag) => ({
          label: tag.name,
          run: () =>
            e.commands.insertContent({ type: "text", text: tag.value }),
        })),
      ];
      return entries.filter(
        (item) =>
          !(
            $treeFilters.ready &&
            $treeScope !== "all" &&
            item.label === $t("tree.insert")
          ) && item.label.toLowerCase().includes(q),
      );
    }
    const found: Entry[] = [];
    function add(
      path: string,
      label: string,
      text?: string,
      lines = "",
      bytes?: number,
    ) {
      if (!label.toLowerCase().includes(q) || $filteredTreePathSet.has(path))
        return;
      const [a, b] = lines.split("-").map(Number);
      const measured = lines
        ? text
            ?.split("\n")
            .slice(a - 1, b)
            .join("\n")
        : mode === "path"
          ? path
          : mode === "signature"
            ? $codeIndex
                .find((f) => f.path === path)
                ?.symbols.map((s) => s.label)
                .join("\n")
            : text;
      const cost =
        measured === undefined
          ? bytes === undefined
            ? " · ?"
            : (mode === "signature" ? " · ≤ ≈ " : " · ≈ ") +
              Math.ceil(bytes / 3)
          : " · ≈ " + estimateTokens(measured);
      found.push({
        path,
        label: label + cost,
        run: () =>
          e!.commands.insertContent([
            {
              type: "sourceRef",
              attrs: {
                path,
                "data-origin": $treeOrigin,
                label,
                mode: lines ? "range" : mode,
                lines,
                version: lines && text ? fingerprint(text) : "",
              },
            },
            { type: "text", text: " " },
          ]),
      });
    }
    for (const f of $codeIndex)
      for (const s of f.symbols)
        if (found.length < 30)
          add(f.path, f.path + " · " + s.label, f.text, s.line + "-" + s.end);
    for (const n of flatten($projectTreeNodes))
      if (found.length < 60)
        add(
          n.path,
          n.path,
          $codeIndex.find((f) => f.path === n.path)?.text,
          "",
          n.fileRef instanceof File ? n.fileRef.size : n.bytes,
        );
    return found;
  });
  async function accept(i: number) {
    const item = results[i],
      e = editor;
    if (!item || !e) return;
    const to = e.state.selection.from;
    const from = start;
    const owner = $activeFileId,
      ctx = $promptContext,
      origin = $treeOrigin;
    const doc = e.state.doc;
    term = "";
    if (item.path && ctx.rules?.[item.path]?.mode === "exclude") {
      if (
        !(await requestConfirm({
          message: $t("studio.restoreRef") + " " + item.path,
        }))
      )
        return;
      if (
        e.isDestroyed ||
        e !== editor ||
        $activeFileId !== owner ||
        ctx !== $promptContext ||
        origin !== $treeOrigin ||
        !e.state.doc.eq(doc)
      )
        return;
      const rules = { ...ctx.rules };
      delete rules[item.path];
      patchContext({ rules });
    }
    e.chain().focus().deleteRange({ from, to }).run();
    item.run();
  }
  $effect(() => {
    const e = editor;
    if (!e || e.isDestroyed) return;
    function refresh() {
      if (!e || e.isDestroyed) return;
      const { $from: point, empty } = e.state.selection;
      const match =
        empty &&
        point.parent.isTextblock &&
        !e.isActive("codeBlock") &&
        !e.isActive("code") &&
        !point.parent.type.spec.code &&
        point.parent
          .textBetween(0, point.parentOffset, undefined, " ")
          .match(/(?:^(\/[^\s/]*)|(?:^|\s)(@[\w.\p{L}-]*))$/u);
      term = match ? (match[1] ?? match[2]) : "";
      choice = 0;
      if (!term) return;
      start = point.pos - term.length;
      const r = e.view.coordsAtPos(point.pos);
      pos =
        "left:" +
        Math.max(4, Math.min(innerWidth - 360, r.left)) +
        "px;top:" +
        Math.max(4, Math.min(innerHeight - 290, r.bottom + 6)) +
        "px";
    }
    function key(event: KeyboardEvent) {
      if (
        !term ||
        !results.length ||
        !["Enter", "Escape", "ArrowUp", "ArrowDown"].includes(event.key)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") term = "";
      else if (event.key === "Enter") accept(choice);
      else {
        choice =
          (choice + results.length + (event.key === "ArrowUp" ? -1 : 1)) %
          results.length;
        requestAnimationFrame(() =>
          document
            .querySelector(".command-choice")
            ?.scrollIntoView({ block: "nearest" }),
        );
      }
    }
    const dom = e.view.dom;
    const stop = watchTransactions(e, refresh);
    dom.addEventListener("keydown", key, true);
    return () => {
      stop();
      dom.removeEventListener("keydown", key, true);
      term = "";
    };
  });
</script>

{#if term && results.length}
  <div
    class="studio menu-panel commands__panel"
    style={pos + ";max-height:270px;max-width:95vw;width:350px;padding:8px"}
  >
    {#if term.startsWith("@")}<select
        bind:value={mode}
        aria-label={$t("workspace.context")}
        ><option value="full">{modes().full}</option><option value="path"
          >{modes().path}</option
        ><option value="signature">{modes().signature}</option></select
      >{/if}
    {#each results as item, i (i)}<button
        style="text-align:left;width:100%;margin-top:3px"
        class:primary={choice === i}
        class:command-choice={choice === i}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => accept(i)}>{item.label}</button
      >{/each}
  </div>
{/if}

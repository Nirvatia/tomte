<script lang="ts">
  import { markdownSearch } from "./markdownSearch";
  import { watchTransactions } from "$lib/tiptap/transactions";
  import { untrack } from "svelte";
  import type { Editor } from "@tiptap/core";
  import { closeHistory } from "@tiptap/pm/history";
  import { t as w } from "$lib/i18n";
  import { t } from "$lib/i18n";
  import { activeFileId, promptSearch } from "../../stores";
  import { saveFileVersion } from "../../utils/project/versions";
  import { Search, ListChecks, Link, X, BookOpen } from "@lucide/svelte";
  let { editor }: { editor: Editor | null } = $props();
  let rev = $state(0),
    find = $state(false),
    query = $state(""),
    replacement = $state(""),
    index = $state(0),
    field = $state<HTMLInputElement>();
  let floating = $state(""),
    image = $state(false);
  $effect(() => {
    const e = editor;
    if (!e || e.isDestroyed) return;
    function refresh() {
      if (!e || e.isDestroyed) return;
      untrack(() => rev++);
      image = e.isActive("image");
      const sel = e.state.selection;
      floating = "";
      if (sel.empty || !e.isFocused || e.isActive("codeBlock")) return;
      const r = e.view.coordsAtPos(sel.from);
      if (r.top < 90 || r.top > window.innerHeight) return;
      floating =
        "top:" +
        Math.max(4, r.top - 52) +
        "px;left:" +
        Math.max(4, Math.min(window.innerWidth - 226, r.left - 50)) +
        "px";
    }
    function hide() {
      floating = "";
    }
    const stop = watchTransactions(e, refresh);
    window.addEventListener("scroll", hide, true);
    return () => {
      stop();
      window.removeEventListener("scroll", hide, true);
    };
  });
  let focusMarkdown = $state(false);
  const markdown = $derived(
    $markdownMode === "md" || ($markdownMode === "split" && focusMarkdown)
      ? $markdownSearch
      : null,
  );
  function trackFocus(event: FocusEvent) {
    const target = event.target;
    if (target === $markdownSearch?.area) focusMarkdown = true;
    else if (target instanceof Element && target.closest(".tiptap-prose"))
      focusMarkdown = false;
  }
  const hits = $derived.by(() => {
    void rev;
    const result: { from: number; to: number }[] = [];
    if (markdown && query) {
      const text = markdown.text;
      for (
        let i = text.indexOf(query);
        i >= 0;
        i = text.indexOf(query, i + query.length)
      )
        result.push({ from: i, to: i + query.length });
      return result;
    }
    if (editor && !editor.isDestroyed && query)
      editor.state.doc.descendants((node, pos) => {
        if (!node.isTextblock) return;
        // Inline marks split a word into several text nodes. Atoms still occupy one position.
        const str = node.textBetween(0, node.content.size, "", "\u0000");
        for (
          let i = str.indexOf(query);
          i >= 0;
          i = str.indexOf(query, i + query.length)
        )
          result.push({ from: pos + 1 + i, to: pos + 1 + i + query.length });
        return false;
      });
    return result;
  });
  $effect(() => {
    const request = $promptSearch;
    const e = editor;
    if (!request || request.id !== $activeFileId || !e || e.isDestroyed) return;
    const frame = requestAnimationFrame(() => {
      if (e !== editor || e.isDestroyed || request !== $promptSearch) return;
      if (markdown && !markdown.text.includes(request.term))
        $markdownMode = "visual";
      query = request.term;
      find = true;
      index = 0;
      promptSearch.set(null);
      requestAnimationFrame(() => jump(0));
    });
    return () => cancelAnimationFrame(frame);
  });
  function jump(step: number) {
    document
      .querySelectorAll(".fold-block")
      .forEach((n) => n.classList.remove("fold-block"));
    if (!hits.length) return;
    index = (index + step + hits.length) % hits.length;
    if (markdown) {
      const { area, text } = markdown;
      const { from, to } = hits[index];
      area.setSelectionRange(from, to);
      const line = text.slice(0, from).split("\n").length - 1;
      area.scrollTop =
        line * parseFloat(getComputedStyle(area).lineHeight) -
        area.clientHeight / 2;
    } else editor?.chain().setTextSelection(hits[index]).scrollIntoView().run();
  }
  async function replace(all: boolean) {
    const e = editor,
      id = $activeFileId;
    if (!e || !id || !hits.length) return;
    const draft = markdown;
    const state = e.state,
      selected = all ? [...hits] : [hits[index] ?? hits[0]];
    if (all && !(await saveFileVersion(id, true))) return;
    if (e !== editor || e.isDestroyed || !e.state.doc.eq(state.doc)) return;
    if (draft !== markdown || id !== $activeFileId) return;
    if (draft) {
      let text = draft.text;
      for (const hit of selected.reverse())
        text = text.slice(0, hit.from) + replacement + text.slice(hit.to);
      await draft.update(text);
      index = 0;
      jump(0);
      return;
    }
    const tr = closeHistory(e.state.tr);
    for (const hit of selected.reverse())
      tr.insertText(replacement, hit.from, hit.to);
    e.view.dispatch(tr);
    e.view.dispatch(closeHistory(e.state.tr));
    index = 0;
  }
  function link() {
    if (!editor) return;
    const href = prompt("URL", editor.getAttributes("link").href ?? "https://");
    if (href === null) return;
    const chain = editor.chain().focus().extendMarkRange("link");
    if (!href.trim()) chain.unsetLink().run();
    else if (/^(https?:\/\/|mailto:|tel:|#)/i.test(href))
      chain.setLink({ href }).run();
  }
  function open() {
    find = true;
    requestAnimationFrame(() => {
      field?.focus();
      field?.select();
    });
  }
  function closeFind() {
    find = false;
    if (markdown) markdown.area.focus({ preventScroll: true });
    else editor?.commands.focus();
  }
  function keys(e: KeyboardEvent) {
    if (document.querySelector('[role="dialog"]')) return;
    if ((e.ctrlKey || e.metaKey) && ["f", "h"].includes(e.key.toLowerCase())) {
      e.preventDefault();
      open();
    }
    if (e.key === "Escape" && find) {
      e.preventDefault();
      closeFind();
    }
  }
  import { estimateTokens } from "../../utils/tokens";
  import { markdownMode } from "../../stores";
  let toc = $state(false),
    drag = $state(-1),
    drop = $state(-1);
  const current = $derived.by(() => {
    void rev;
    const pos = editor && !editor.isDestroyed ? editor.state.selection.from : 0;
    return sections.filter((s) => s.pos <= pos && pos < s.end).at(-1)?.pos;
  });
  let showBlocks = $state(false);
  const sections = $derived.by(() => {
    void rev;
    const rows: { pos: number; name: string; level: number; end: number }[] =
      [];
    if (editor && !editor.isDestroyed) {
      const doc = editor.state.doc;
      doc.forEach((node, pos) => {
        if (showBlocks || node.type.name === "heading")
          rows.push({
            pos,
            name: showBlocks
              ? node.textContent.slice(0, 55) || node.type.name
              : node.textContent,
            level: showBlocks ? 1 : node.attrs.level,
            end: doc.content.size,
          });
      });
      rows.forEach(
        (r, i) =>
          (r.end =
            rows.slice(i + 1).find((n) => n.level <= r.level)?.pos ??
            doc.content.size),
      );
    }
    return rows;
  });
  const selected = $derived.by(() => {
    void rev;
    if (!editor || editor.isDestroyed) return 0;
    const { doc, selection } = editor.state;
    return estimateTokens(doc.textBetween(selection.from, selection.to, "\n"));
  });
  async function move(i: number, to: number) {
    const e = editor,
      id = $activeFileId,
      r = sections[i];
    if (!e || !r || !id || to < 0 || (to >= r.pos && to <= r.end)) return;
    const doc = e.state.doc;
    if (!(await saveFileVersion(id, true))) return;
    if (e !== editor || e.isDestroyed || !e.state.doc.eq(doc)) return;
    const part = doc.slice(r.pos, r.end);
    const tr = closeHistory(e.state.tr).delete(r.pos, r.end);
    e.view.dispatch(tr.replace(tr.mapping.map(to), tr.mapping.map(to), part));
  }
  function fold(i: number) {
    if (!editor) return;
    const e = editor,
      r = sections[i];
    e.state.doc.forEach((_, pos) => {
      if (pos > r.pos && pos < r.end)
        (e.view.nodeDOM(pos) as HTMLElement)?.classList.toggle("fold-block");
    });
  }
</script>

<svelte:window onfocusin={trackFocus} onkeydown={keys} />
{#if editor}
  <button
    class="icon-btn"
    title={$w("studio.documentAndModes")}
    onclick={() => (toc = !toc)}><BookOpen size={16} /></button
  >
  {#if toc}
    <div
      class="studio menu-panel fixed z-40 top-16 right-3 max-w-[94vw]"
      style="width:390px;max-height:75vh;overflow:auto"
    >
      <div class="tools">
        <button
          onclick={() => {
            markdownMode.set("visual");
            toc = false;
          }}>{$w("studio.visual")}</button
        >
        <button
          onclick={() => {
            markdownMode.set("md");
            toc = false;
          }}>Markdown</button
        >
        <button
          onclick={() => {
            markdownMode.set("split");
            toc = false;
          }}>{$w("studio.split")}</button
        ><button onclick={() => (toc = false)}>×</button>
      </div>
      <label
        ><input type="checkbox" bind:checked={showBlocks} />
        {$t("studio.allBlocks")}</label
      >
      {#each sections as r, i (r.pos)}
        <div
          class="row"
          style:padding-left={r.level * 6 + "px"}
          role="group"
          draggable="true"
          ondragstart={() => (drag = i)}
          ondragend={() => {
            drag = -1;
            drop = -1;
          }}
          aria-current={current === r.pos ? "location" : undefined}
          style:background={current === r.pos ? "var(--bg-lighter)" : undefined}
          style:box-shadow={drop === i && drag !== i
            ? "inset 0 " + (drag < i ? "-2px" : "2px") + " var(--accent)"
            : undefined}
          ondragover={(e) => {
            e.preventDefault();
            drop = i;
          }}
          ondrop={(e) => {
            e.preventDefault();
            void move(drag, drag < i ? r.end : r.pos);
            drop = -1;
            drag = -1;
          }}
        >
          {#if !showBlocks}<button onclick={() => fold(i)}>±</button>{/if}<span
            ><button
              onclick={() => {
                editor
                  ?.chain()
                  .focus()
                  .setTextSelection(r.pos + 1)
                  .scrollIntoView()
                  .run();
                toc = false;
              }}>{r.name || "#"}</button
            ></span
          >
          <button onclick={() => move(i, sections[i - 1]?.pos ?? -1)}>↑</button
          ><button
            onclick={() =>
              move(i, sections.find((n) => n.pos >= r.end)?.end ?? -1)}
            >↓</button
          >
        </div>
      {/each}
    </div>
  {/if}
  {@const search = $w("studio.findAndReplace")}
  <button class="icon-btn" title={search} aria-label={search} onclick={open}
    ><Search size={16} /></button
  >
  <button
    class="icon-btn"
    title={$w("studio.checklist")}
    onclick={() => editor?.chain().focus().toggleTaskList().run()}
    ><ListChecks size={17} /></button
  >
  {#if find}
    <div
      class="editor-tools fixed z-40 top-16 right-3 max-w-[94vw]"
      role="search"
    >
      <input
        bind:this={field}
        bind:value={query}
        placeholder={search}
        oninput={() => {
          index = 0;
          queueMicrotask(() => jump(0));
        }}
        onkeydown={(e) => {
          if (e.key === "Enter") jump(e.shiftKey ? -1 : 1);
        }}
      />
      <span>{hits.length ? index + 1 : 0}/{hits.length}</span>
      <button onclick={() => jump(-1)}>↑</button><button onclick={() => jump(1)}
        >↓</button
      >
      <input bind:value={replacement} placeholder={$w("studio.replaceWith")} />
      <button onclick={() => replace(false)}>{$w("studio.replace")}</button>
      <button onclick={() => replace(true)}>{$w("studio.allInDocument")}</button
      >
      <button aria-label={$t("common.close")} onclick={closeFind}
        ><X size={14} /></button
      >
    </div>
  {/if}
  {#if floating}
    <div
      class="editor-tools fixed z-40"
      style={floating}
      role="toolbar"
      tabindex="-1"
      onmousedown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
    >
      {#if image}
        <input
          type="range"
          min="40"
          max="900"
          aria-label={$w("studio.width")}
          onchange={(e) =>
            editor?.commands.updateAttributes("image", {
              width: Number(e.currentTarget.value),
              height: null,
            })}
        />
        <button
          onclick={() =>
            editor?.commands.updateAttributes("image", {
              width: null,
              height: null,
            })}>1:1</button
        >
      {:else}
        <span>≈ {selected}</span><button
          onclick={() => editor?.chain().focus().toggleBold().run()}
          ><b>B</b></button
        >
        <button onclick={() => editor?.chain().focus().toggleItalic().run()}
          ><i>I</i></button
        >
        <button onclick={() => editor?.chain().focus().toggleCode().run()}
          >&lt;/&gt;</button
        >
        <button aria-label="URL" onclick={link}><Link size={14} /></button>
      {/if}
    </div>
  {/if}
{/if}

<script lang="ts">
  import { Marked } from "marked";
  import DOMPurify from "dompurify";
  import { htmlToMarkdown } from "../../utils/export/md";
  import { createDocument } from "@tiptap/core";
  import { markdownSearch } from "./markdownSearch";
  import { activeFileId, markdownMode } from "../../stores";
  import { t as w } from "$lib/i18n";
  import { requestConfirm } from "../../stores/confirm";
  import type { Editor } from "@tiptap/core";
  let { editor, html }: { editor: Editor | null; html: string } = $props();
  let draft = $state(""),
    previous = "",
    key = "",
    ready = $state(false),
    busy = $state(false);
  $effect(() => {
    const id = $activeFileId ?? "";
    if (id !== key || previous !== html) {
      draft = htmlToMarkdown(html);
      previous = html;
      key = id;
      ready = false;
    }
  });
  let area = $state<HTMLTextAreaElement>();
  $effect(() => {
    if (area) markdownSearch.set({ area, text: draft, update });
    return () => markdownSearch.set(null);
  });
  $effect(() => {
    if (!editor || editor.isDestroyed) return;
    const pane = editor.view.dom.closest<HTMLElement>(".document-scroll");
    const md = area;
    if ($markdownMode !== "split" || !pane || !md) return;
    let ignore: HTMLElement | undefined,
      frame = 0;
    function align(from: HTMLElement, to: HTMLElement) {
      if (ignore === from) return;
      ignore = to;
      const ratio =
        from.scrollTop / Math.max(1, from.scrollHeight - from.clientHeight);
      to.scrollTop = ratio * (to.scrollHeight - to.clientHeight);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        ignore = undefined;
      });
    }
    const followText = () => align(md, pane),
      followEditor = () => align(pane, md);
    pane.addEventListener("scroll", followEditor);
    md.addEventListener("scroll", followText);
    followEditor();
    return () => {
      cancelAnimationFrame(frame);
      pane.removeEventListener("scroll", followEditor);
      md.removeEventListener("scroll", followText);
    };
  });
  // Raw HTML supported by the editor still goes through DOMPurify. Custom
  // XML tags typed in prompts are text, even when marked tokenizes a whole block.
  const parser = new Marked({
    renderer: {
      html({ text }) {
        return text.replace(
          /<(\/?)([a-z][\w:.-]*)(?=[\s/>])/gi,
          (start, slash, name) =>
            /^(p|br|div|span|b|strong|em|i|u|s|del|strike|mark|a|code|pre|blockquote|h[1-6]|ul|ol|li|hr|img|table|colgroup|col|thead|tbody|tfoot|tr|th|td|input)$/i.test(
              name,
            )
              ? start
              : "&lt;" + slash + name,
        );
      },
    },
  });
  function parse(value: string) {
    const safe = DOMPurify.sanitize(parser.parse(value, { async: false }), {
      FORBID_TAGS: ["style", "iframe", "script", "form", "object"],
      FORBID_ATTR: ["style", "data-source", "data-map"],
    });
    const doc = new DOMParser().parseFromString(safe, "text/html");
    for (const input of doc.querySelectorAll<HTMLInputElement>(
      "li > input[type=checkbox],li > p > input[type=checkbox]",
    )) {
      const li = input.closest("li")!;
      if (li.parentElement?.tagName === "UL") {
        li.parentElement.dataset.type = "taskList";
        li.dataset.type = "taskItem";
        li.dataset.checked = String(input.checked);
        input.remove();
      }
    }
    return doc.body.innerHTML;
  }

  // Compare an untouched round trip, so intentional user edits do not count as loss.
  function conversionRisk(e: Editor, original: string) {
    const before = e.state.doc;
    const after = createDocument(parse(htmlToMarkdown(original)), e.schema);
    if (before.eq(after)) return "";
    const features = new Set<string>();
    const source = new DOMParser().parseFromString(original, "text/html");
    for (const n of source.querySelectorAll(
      '[style]:not(table,col), [colspan]:not([colspan="1"]), [rowspan]:not([rowspan="1"]), [data-map], [data-source], [data-type="project-tree"], mark,u,img',
    )) {
      features.add(n.getAttribute("data-type") ?? n.tagName);
    }
    const a = before.textBetween(0, before.content.size, "\n"),
      b = after.textBetween(0, after.content.size, "\n");
    if (a !== b) {
      let i = 0;
      while (i < a.length && a[i] === b[i]) i++;
      return (
        $w("studio.markdownTextLoss") +
        "\n" +
        a.slice(Math.max(0, i - 24), i + 48) +
        " → " +
        b.slice(Math.max(0, i - 24), i + 48)
      );
    }
    return (
      $w("studio.markdownMaySimplifyStylesAndLinksSa") +
      " " +
      [...features].join(", ")
    );
  }

  async function update(value: string) {
    const e = editor,
      id = $activeFileId;
    if (!e || !id || e.isDestroyed) return;
    draft = value;
    if (busy) return;
    const original = e.state.doc;
    if (!ready) {
      const warning = conversionRisk(e, e.getHTML());
      if (warning) {
        busy = true;
        const accepted = await requestConfirm({ message: warning });
        busy = false;
        if (
          e.isDestroyed ||
          e !== editor ||
          $activeFileId !== id ||
          original !== e.state.doc
        )
          return;
        if (!accepted) {
          draft = htmlToMarkdown(html);
          $markdownMode = "visual";
          return;
        }
      }
    }
    const { from } = e.state.selection;
    const chain = e.chain();
    // Carry the original through the very first edit. Autosave writes both
    // versions together without making the textarea wait on IndexedDB.
    if (!ready) chain.setMeta("markdownCheckpoint", e.getHTML());
    chain.setContent(parse(draft), { emitUpdate: true }).run();
    if (!original.eq(e.state.doc)) ready = true;
    e.commands.setTextSelection(Math.min(from, e.state.doc.content.size));
    previous = e.getHTML();
  }
</script>

<textarea
  bind:this={area}
  class="md-edit"
  aria-label="Markdown"
  spellcheck="false"
  value={draft}
  oninput={(e) => update(e.currentTarget.value)}></textarea>

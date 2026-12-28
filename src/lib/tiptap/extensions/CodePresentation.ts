import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import type { Node } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { get } from "svelte/store";
import { t as words } from "$lib/i18n";
import { t, translate } from "$lib/i18n";
import { copyText } from "../../../utils/copyText";
import { notifyInfo } from "$lib/notify";

// Only decorate the editor view. Stored HTML, clipboard text and exports stay clean.
function codeView(
  node: Node,
  view: EditorView,
  getPos: () => number | undefined,
) {
  const dom = document.createElement("div");
  dom.className = "code-frame";
  const header = document.createElement("div");
  header.contentEditable = "false";
  header.className = "code-heading";
  const label = document.createElement("span");
  const button = document.createElement("button");
  button.type = "button";
  const unsubscribe = t.subscribe((message) => {
    label.textContent = node.attrs.language || message("workspace.block");
    button.textContent = message("common.copy");
  });
  const contentDOM = document.createElement("code");
  button.onmousedown = (e) => e.preventDefault();
  button.onclick = async () => {
    const text = contentDOM.textContent ?? "";
    if (
      await copyText(text, {
        fill: true,
        current: () => !view.isDestroyed && contentDOM.textContent === text,
      })
    )
      notifyInfo(translate("common.copied"));
  };
  const pre = document.createElement("pre");
  pre.append(contentDOM);
  const select = document.createElement("select");
  const w = get(words);
  select.ariaLabel = w("studio.blockLanguage");
  for (const lang of new Set(
    [
      "plaintext",
      "typescript",
      "javascript",
      "python",
      "cpp",
      "java",
      "rust",
      "go",
      "bash",
      "json",
      "xml",
      "css",
      "sql",
      "markdown",
      node.attrs.language,
    ].filter(Boolean),
  ))
    select.add(new Option(lang, lang));
  select.value = node.attrs.language || "plaintext";
  select.onchange = () => {
    const pos = getPos();
    if (pos !== undefined)
      view.dispatch(
        view.state.tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          language: select.value,
        }),
      );
  };
  const lines = document.createElement("button");
  lines.textContent = "#";
  lines.type = "button";
  lines.title = w("studio.lineNumbers");
  const gutter = document.createElement("span");
  gutter.contentEditable = "false";
  gutter.className = "numbers";
  gutter.setAttribute("aria-hidden", "true");
  gutter.dataset.lines = node.textContent
    .split("\n")
    .map((_, i) => i + 1)
    .join("\n");
  if (localStorage.getItem("tomte:lines") === "true") pre.prepend(gutter);
  lines.onclick = () => {
    if (gutter.parentNode) gutter.remove();
    else pre.prepend(gutter);
    localStorage.setItem("tomte:lines", String(!!gutter.parentNode));
  };
  header.append(select, lines, button);
  dom.append(header, pre);
  return {
    dom,
    contentDOM,
    destroy: unsubscribe,
    stopEvent: (event: Event) =>
      header.contains(event.target as globalThis.Node),
  };
}

export const CodePresentation = Extension.create({
  name: "codePresentation",
  addProseMirrorPlugins() {
    return [new Plugin({ props: { nodeViews: { codeBlock: codeView } } })];
  },
});

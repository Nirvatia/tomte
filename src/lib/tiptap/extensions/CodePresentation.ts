import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import type { Node } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { t, translate } from "$lib/i18n";
import { notifyInfo, notifyError } from "$lib/notify";

// Only decorate the editor view. Stored HTML, clipboard text and exports stay clean.
function codeView(node: Node) {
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
    try {
      await navigator.clipboard.writeText(contentDOM.textContent ?? "");
      notifyInfo(translate("common.copied"));
    } catch {
      notifyError(translate("common.copyFailed"));
    }
  };
  const pre = document.createElement("pre");
  pre.append(contentDOM);
  header.append(label, button);
  dom.append(header, pre);
  return {
    dom,
    contentDOM,
    destroy: unsubscribe,
    stopEvent: (event: Event) =>
      header.contains(event.target as globalThis.Node),
  };
}

// A small lexical palette for common code fragments. Bound the work on long pasted files.
const tokens =
  /(\/\/[^\n]*|#[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60[^\x60\n]*\x60)|\b(const|let|var|class|function|import|from|export|return|if|else|for|while|def|async|await|try|catch|throw|new|type|interface|public|private|void)\b|\b(true|false|undefined|null|\d+)\b|\b\w+(?=\s*\()/g;
const kinds = ["comment", "string", "keyword", "literal"];
function highlight(doc: Node) {
  const marks: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return;
    if (node.content.size > 24000 || marks.length >= 3000) return false;
    for (const match of node.textContent.matchAll(tokens)) {
      const kind = kinds[match.slice(1).findIndex(Boolean)] ?? "function";
      const start = pos + 1 + match.index;
      marks.push(
        Decoration.inline(start, start + match[0].length, {
          class: "syntax-" + kind,
        }),
      );
      if (marks.length >= 3000) break;
    }
    return false;
  });
  return DecorationSet.create(doc, marks);
}
export const CodePresentation = Extension.create({
  name: "codePresentation",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        state: {
          init: (_, state) => highlight(state.doc),
          apply: (tr, prev) => (tr.docChanged ? highlight(tr.doc) : prev),
        },
        props: {
          nodeViews: { codeBlock: codeView },
          decorations(state) {
            return this.getState(state);
          },
        },
      }),
    ];
  },
});

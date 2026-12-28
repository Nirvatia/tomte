import { closeHistory } from "@tiptap/pm/history";
import {
  Extension,
  wrappingInputRule,
  type Editor,
  type JSONContent,
} from "@tiptap/core";
import { Fragment, type Node as DocNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";

export const ListInput = Extension.create({
  name: "listInput",
  priority: 110,
  addKeyboardShortcuts() {
    return {
      "Mod-Shift-7": () => {
        toggleListKind(this.editor, true);
        return true;
      },
      "Mod-Shift-8": () => {
        toggleListKind(this.editor, false);
        return true;
      },
    };
  },
  addInputRules() {
    return [
      wrappingInputRule({
        type: this.editor.schema.nodes.bulletList,
        find: /^\s*[•–—]\s$/,
      }),
      wrappingInputRule({
        type: this.editor.schema.nodes.orderedList,
        find: /^(\d{1,8})\)\s$/,
        getAttributes: (m) => ({ start: Number(m[1]) }),
        joinPredicate: (m, n) => n.attrs.start + n.childCount === Number(m[1]),
      }),
    ];
  },
});

// Recognize complete lists only. Keep prose, mixed snippets and code intact.
export function parseList(text: string): JSONContent[] | null {
  const lines = text.replace(/\r/g, "").replace(/\n+$/, "").split("\n");
  const result: JSONContent[] = [];
  const stack: { indent: number; list: JSONContent; next: number }[] = [];
  for (const line of lines) {
    const m = /^([ \t]*)(?:[-*+•–—]|(\d{1,8})[.)])[ \t]+(.*)$/.exec(line);
    if (!m) return null;
    const indent = m[1].replace(/\t/g, "    ").length;
    const start = m[2] === undefined ? undefined : Number(m[2]);
    const type = start === undefined ? "bulletList" : "orderedList";
    while (stack.length && stack.at(-1)!.indent > indent) stack.pop();
    let level = stack.at(-1);
    if (
      level &&
      level.indent === indent &&
      (level.list.type !== type ||
        (start !== undefined && level.next !== start && start !== 1))
    ) {
      stack.pop();
      level = stack.at(-1);
    }
    if (!level || level.indent !== indent) {
      if (stack.length > 12) return null;
      const list: JSONContent = {
        type,
        content: [],
        attrs: start === undefined ? undefined : { start },
      };
      if (level) level.list.content!.at(-1)!.content!.push(list);
      else result.push(list);
      level = { indent, list, next: start ?? 1 };
      stack.push(level);
    }
    level.list.content!.push({
      type: "listItem",
      content: [
        {
          type: "paragraph",
          content: m[3] ? [{ type: "text", text: m[3] }] : [],
        },
      ],
    });
    level.next++;
  }
  return result;
}

export function plainText(node: DocNode, level = 0): string {
  if (node.isText) return node.text!;
  if (node.type.name === "hardBreak") return "\n";
  const parts: string[] = [];
  const name = node.type.name;
  const list = name === "bulletList" || name === "orderedList";
  node.forEach((child, _, i) => {
    const marker =
      name === "orderedList" ? Number(node.attrs.start) + i + ". " : "- ";
    const prefix = list ? "  ".repeat(level) + marker : "";
    parts.push(prefix + plainText(child, list ? level + 1 : level));
  });
  return parts.join(
    node.inlineContent ? "" : name === "tableRow" ? "\t" : "\n",
  );
}

function context(editor: Editor) {
  const { $from } = editor.state.selection;
  let depth = $from.depth;
  while (
    depth > 0 &&
    !["orderedList", "bulletList"].includes($from.node(depth).type.name)
  )
    depth--;
  const inList = depth > 0;
  if (!inList) {
    if (
      !$from.depth ||
      $from.parent.type.name !== "paragraph" ||
      $from.parent.content.size
    )
      return;
    depth = $from.depth;
  }
  const current = $from.node(depth);
  const parent = $from.node(depth - 1);
  const pos = $from.before(depth);
  let from = pos,
    adjacent = true;
  for (let i = $from.index(depth - 1) - 1; i >= 0; i--) {
    const prev = parent.child(i);
    from -= prev.nodeSize;
    if (prev.type.name === "orderedList")
      return {
        current,
        pos,
        inList,
        depth,
        previous: prev,
        from,
        adjacent,
        next: Number(prev.attrs.start) + prev.childCount,
      };
    if (prev.type.name !== "paragraph" || prev.content.size) adjacent = false;
  }
  if (inList) return { current, pos, inList, depth, next: undefined };
}

export function listContext(editor: Editor) {
  const ctx = context(editor);
  if (!ctx) return null;
  const ordered = ctx.current.type.name === "orderedList";
  return {
    ordered,
    inList: ctx.inList,
    next: ctx.next,
    start: ordered ? Number(ctx.current.attrs.start) : 1,
    indent: ctx.inList && editor.can().sinkListItem("listItem"),
    outdent: ctx.inList && editor.can().liftListItem("listItem"),
  };
}

// A restart in the middle splits at the current item; continuing across
// empty paragraphs rejoins both ranges, so later insertions renumber them.
export function setNumber(editor: Editor, start: number, resume = false) {
  const ctx = context(editor);
  if (!ctx || !Number.isInteger(start) || start < 1 || start > 99999999) return;
  const { current, pos, inList, depth } = ctx;
  const { schema, selection, tr } = editor.state;
  const index = inList && !resume ? selection.$from.index(depth) : 0;
  const relative = inList
    ? selection.from - selection.$from.before(depth + 1)
    : 2;
  const children: DocNode[] = [];
  if (inList) current.forEach((n) => children.push(n));
  else children.push(schema.nodes.listItem.create(null, current));
  let from = pos;
  const blocks: DocNode[] = [];
  if (index)
    blocks.push(current.copy(Fragment.fromArray(children.slice(0, index))));
  let content = Fragment.fromArray(children.slice(index));
  let cursor = pos + (blocks[0]?.nodeSize ?? 0) + 1 + relative;
  if (resume && ctx.previous && ctx.adjacent) {
    from = ctx.from;
    start = ctx.previous.attrs.start;
    content = ctx.previous.content.append(content);
    cursor = from + ctx.previous.nodeSize - 1 + relative;
  }
  blocks.push(schema.nodes.orderedList.create({ start }, content));
  tr.replaceWith(from, pos + current.nodeSize, blocks);
  tr.setSelection(TextSelection.near(tr.doc.resolve(cursor)));
  editor.view.dispatch(closeHistory(tr.scrollIntoView()));
  editor.view.dispatch(closeHistory(editor.state.tr));
  editor.view.focus();
}

// Converting a selected run should leave neighboring items and inline marks intact.
export function toggleListKind(editor: Editor, ordered: boolean) {
  const { selection, schema, tr } = editor.state;
  const { $from, $to } = selection;
  const ctx = context(editor);
  const target = ordered ? schema.nodes.orderedList : schema.nodes.bulletList;
  if (
    ctx?.inList &&
    !selection.empty &&
    ctx.current.type !== target &&
    $from.depth > ctx.depth &&
    $to.depth > ctx.depth &&
    $from.sharedDepth($to.pos) >= ctx.depth
  ) {
    const { current, pos, depth } = ctx;
    const first = $from.index(depth),
      last = $to.index(depth);
    const blocks: DocNode[] = [];
    const children: DocNode[] = [];
    current.forEach((n) => children.push(n));
    if (first)
      blocks.push(current.copy(Fragment.fromArray(children.slice(0, first))));
    blocks.push(target.create(null, children.slice(first, last + 1)));
    if (last + 1 < children.length) {
      const attrs = ordered
        ? {}
        : { start: Number(current.attrs.start) + last + 1 };
      blocks.push(current.type.create(attrs, children.slice(last + 1)));
    }
    tr.replaceWith(pos, pos + current.nodeSize, blocks);
    const shift = first ? 2 : 0;
    tr.setSelection(
      TextSelection.between(
        tr.doc.resolve(selection.from + shift),
        tr.doc.resolve(selection.to + shift),
      ),
    );
    editor.view.dispatch(closeHistory(tr.scrollIntoView()));
    editor.view.dispatch(closeHistory(editor.state.tr));
    editor.view.focus();
    return;
  }
  const chain = editor.chain().focus();
  if (ordered) chain.toggleOrderedList().run();
  else chain.toggleBulletList().run();
}

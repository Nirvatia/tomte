import type { Editor } from "@tiptap/core";

export function insertTag(editor: Editor, value: string) {
  const current = editor.getText();
  const prefix = current.length && !current.endsWith("\n") ? "\n" : "";
  const text = prefix + value + "\n";
  // Tiptap treats strings containing tags as HTML. Make these explicitly literal.
  const content = /[<&]/.test(text)
    ? text
        .split(/\r?\n/)
        .flatMap((line, i) => [
          ...(i ? [{ type: "hardBreak" }] : []),
          ...(line ? [{ type: "text", text: line }] : []),
        ])
    : text;
  editor.chain().focus().insertContent(content).run();
}

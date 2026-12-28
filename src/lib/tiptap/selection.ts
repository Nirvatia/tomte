import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

export function syncSelection(view: EditorView) {
  // Native cursor movement can run just before the asynchronous selectionchange.
  // Read the active DOM selection for keyboard commands, never for a menu.
  const dom = view.dom.ownerDocument.getSelection();
  if (
    view.hasFocus() &&
    dom &&
    !view.composing &&
    dom.anchorNode &&
    dom.focusNode &&
    view.dom.contains(dom.anchorNode) &&
    view.dom.contains(dom.focusNode)
  ) {
    const a = view.posAtDOM(dom.anchorNode, dom.anchorOffset);
    const b = view.posAtDOM(dom.focusNode, dom.focusOffset);
    const { doc, selection } = view.state;
    if (
      a >= 0 &&
      b >= 0 &&
      selection instanceof TextSelection &&
      (a !== selection.anchor || b !== selection.head)
    ) {
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.between(doc.resolve(a), doc.resolve(b)),
        ),
      );
    }
  }
}

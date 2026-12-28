import type { Editor } from "@tiptap/core";

// A blur transaction can be dispatched while Svelte removes the old view.
// Its sibling toolbars may still be mounted at that point.
export function watchTransactions(editor: Editor, refresh: () => void) {
  let live = true;
  function handle({
    transaction,
  }: {
    transaction: import("@tiptap/pm/state").Transaction;
  }) {
    if (transaction.getMeta("blur")) {
      queueMicrotask(() => {
        if (live && !editor.isDestroyed) refresh();
      });
    } else if (live && !editor.isDestroyed) refresh();
  }
  function stop() {
    live = false;
    editor.off("transaction", handle);
    editor.off("destroy", stop);
  }
  editor.on("transaction", handle);
  editor.on("destroy", stop);
  return stop;
}

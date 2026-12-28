import { closeHistory } from "@tiptap/pm/history";
import { Extension, type Editor } from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";
import { Plugin, TextSelection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import {
  CellSelection,
  TableMap,
  isInTable,
  selectedRect,
  selectionCell,
  moveTableColumn,
  moveTableRow,
  deleteCellSelection,
  __insertCells,
} from "@tiptap/pm/tables";
import { translate } from "$lib/i18n";
import { requestConfirm } from "../../stores/confirm";

export const CellFocus = Extension.create({
  name: "cellFocus",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          decorations(state) {
            if (!isInTable(state) || state.selection instanceof CellSelection)
              return null;
            const cell = selectionCell(state);
            return DecorationSet.create(state.doc, [
              Decoration.node(cell.pos, cell.pos + cell.nodeAfter!.nodeSize, {
                class: "active-cell",
              }),
            ]);
          },
        },
      }),
    ];
  },
});

export function tableContext(state: EditorState) {
  if (!isInTable(state)) return null;
  const { left, top, right, bottom, map } = selectedRect(state);
  return {
    left,
    top,
    right,
    bottom,
    width: map.width,
    height: map.height,
    cell: state.selection instanceof CellSelection,
  };
}
export function addAt(editor: Editor, axis: "row" | "col", after: boolean) {
  const { left, top, right, bottom, tableStart } = selectedRect(editor.state);
  const row = axis === "row";
  const y = row && after ? bottom : top,
    x = !row && after ? right : left;
  const chain = editor.chain();
  const add = row
    ? after
      ? chain.addRowAfter()
      : chain.addRowBefore()
    : after
      ? chain.addColumnAfter()
      : chain.addColumnBefore();
  add
    .command(({ tr }) => {
      const table = tr.doc.nodeAt(tableStart - 1)!;
      const map = TableMap.get(table);
      const offset = map.map[y * map.width + x];
      if (offset === undefined) return false;
      tr.setSelection(
        TextSelection.near(tr.doc.resolve(tableStart + offset + 1)),
      );
      closeHistory(tr.scrollIntoView());
      return true;
    })
    .run();
  editor.view.dispatch(closeHistory(editor.state.tr));
  editor.view.focus();
}
export function selectAxis(editor: Editor, row: boolean) {
  const $cell = selectionCell(editor.state);
  const sel = row
    ? CellSelection.rowSelection($cell)
    : CellSelection.colSelection($cell);
  editor.view.dispatch(editor.state.tr.setSelection(sel));
  editor.view.focus();
}
export function clearCells(editor: Editor) {
  if (!(editor.state.selection instanceof CellSelection)) {
    const cell = selectionCell(editor.state);
    editor.view.dispatch(editor.state.tr.setSelection(new CellSelection(cell)));
  }
  deleteCellSelection(editor.state, editor.view.dispatch);
  editor.view.focus();
}
export function moveAxis(editor: Editor, row: boolean, delta: number) {
  const { top, left } = selectedRect(editor.state);
  const from = row ? top : left;
  const move = row ? moveTableRow : moveTableColumn;
  move({ from, to: from + delta })(editor.state, editor.view.dispatch);
  editor.view.focus();
}

export function pasteCells(view: EditorView, text: string) {
  if (!isInTable(view.state) || !text.includes("\t")) return false;
  const grid = text
    .replace(/\r\n?/g, "\n")
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => line.split("\t"));
  const width = grid[0].length;
  if (
    width < 2 ||
    grid.some((row) => row.length !== width) ||
    width * grid.length > 10000
  )
    return false;
  const { state } = view;
  const { schema } = state;
  const { tableStart, table, map, left, top } = selectedRect(state);
  let occupied = false;
  const rows = grid.map((row, y) =>
    Fragment.fromArray(
      row.map((value, x) => {
        const r = top + y,
          c = left + x;
        const old =
          r < map.height && c < map.width
            ? table.nodeAt(map.map[r * map.width + c])
            : null;
        if (
          old &&
          (old.content.size > 2 ||
            old.attrs.colspan > 1 ||
            old.attrs.rowspan > 1)
        )
          occupied = true;
        const sample =
          old ?? (r < map.height ? table.nodeAt(map.map[r * map.width]) : null);
        const type = sample?.type ?? schema.nodes.tableCell;
        return type.create(
          { colwidth: old?.attrs.colwidth?.slice(0, 1) ?? null },
          schema.nodes.paragraph.create(
            null,
            value ? schema.text(value) : null,
          ),
        );
      }),
    ),
  );
  const apply = () => {
    if (view.isDestroyed || view.state.doc !== state.doc) return;
    __insertCells(
      view.state,
      (tr) => view.dispatch(closeHistory(tr)),
      tableStart,
      { left, top, right: left + width, bottom: top + rows.length },
      { width, height: rows.length, rows },
    );
    view.dispatch(closeHistory(view.state.tr));
    view.focus();
  };
  if (occupied)
    void requestConfirm({
      title: translate("editing.replace"),
      message: translate("editing.overwrite"),
      confirmText: translate("editing.apply"),
    }).then((ok) => {
      if (ok) apply();
    });
  else apply();
  return true;
}

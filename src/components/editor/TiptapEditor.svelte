<script module lang="ts">
  const positions = new Map<string, { pos: number; top: number }>();
</script>

<script lang="ts">
  import { sourceView } from "../../utils/rules";
  import { activeFileId, treeOrigin } from "../../stores";
  import { onMount, onDestroy } from "svelte";
  import { notifyInfo } from "$lib/notify";
  import { translate } from "$lib/i18n";
  import { syncSelection } from "$lib/tiptap/selection";
  import { parseList } from "$lib/tiptap/lists";
  import { pasteCells } from "$lib/tiptap/tables";
  import { closeHistory } from "@tiptap/pm/history";
  import { Editor } from "@tiptap/core";

  import { buildExtensions } from "../../lib/tiptap/config";
  import { imageFilesFromClipboard } from "../../utils/files";

  interface Props {
    content?: string;
    editable?: boolean;
    onReady?: (editor: Editor) => void;
    onUpdate?: (data: {
      checkpoint?: string;
      html: string;
      text: string;
      charCount: number;
    }) => void;
    /** Вставка картинок из буфера в редактор. Вставку текста редактор обрабатывает сам. */
    onPasteImages?: (files: File[]) => void;
    /** Число символов после программной загрузки текста (смена файла), без сохранения. */
    onContentLoaded?: (charCount: number) => void;
    /** Клик по метке вложения [IMAGE_n]/[FILE_n] (этап 5.9). */
    onAttachmentRefClick?: (label: string) => void;
  }

  let {
    content = "",
    editable = true,
    onReady = () => {},
    onUpdate = () => {},
    onContentLoaded = () => {},
    onPasteImages,
    onAttachmentRefClick = () => {},
  }: Props = $props();

  let editor: Editor | null = $state(null);
  let editorElement: HTMLDivElement;

  let literalPaste = false;
  let allowTabExit = false;
  let key = "";
  let scroller: HTMLElement | null = null;
  onMount(() => {
    key = $activeFileId ?? "";
    scroller = editorElement.closest(".document-scroll");

    editor = new Editor({
      onSelectionUpdate: () => {
        allowTabExit = false;
      },
      element: editorElement,
      extensions: buildExtensions(),
      content,
      editable,
      editorProps: {
        handleDOMEvents: {
          beforeinput(view, event) {
            // A click in the padding of a resizable table can put the native caret outside the cells.
            const anchor = window.getSelection()?.anchorNode;
            if (
              event.isComposing ||
              event.inputType !== "insertText" ||
              !event.data ||
              !(anchor instanceof HTMLElement) ||
              !anchor.classList.contains("tableWrapper") ||
              !view.dom.contains(anchor)
            )
              return false;
            event.preventDefault();
            view.dispatch(
              view.state.tr.insertText(event.data).scrollIntoView(),
            );
            return true;
          },
        },
        attributes: {
          class: "tiptap-prose",
          spellcheck: "true",
        },
        // Клик по метке вложения: открываем превью, курсор не трогаем.
        handleClick: (_view, _pos, event) => {
          const path = (event.target as HTMLElement)
            ?.closest?.("[data-source]")
            ?.getAttribute("path");
          if (path) {
            const ref = (event.target as HTMLElement).closest("[data-source]")!;
            const pos = _view.posAtDOM(ref, 0);
            const source = [pos, pos - 1].find(
              (i) =>
                i >= 0 && _view.state.doc.nodeAt(i)?.type.name === "sourceRef",
            );
            sourceView.set({
              path,
              origin: ref.getAttribute("data-origin") ?? "legacy",
              rule: {
                mode: (ref.getAttribute("mode") ||
                  "full") as import("../../types").Mode,
                ranges: ref.getAttribute("lines")
                  ? ref
                      .getAttribute("lines")!
                      .split(",")
                      .map((pair) => pair.split("-").map(Number))
                  : [],
              },
              line:
                Number(ref.getAttribute("lines")?.split("-")[0]) || undefined,
              edit:
                source === undefined
                  ? undefined
                  : (newPath, mode, lines, version) => {
                      if (_view.isDestroyed) return;
                      const node = _view.state.doc.nodeAt(source);
                      if (
                        node?.type.name !== "sourceRef" ||
                        node.attrs.path !== path
                      )
                        return;
                      const tr = _view.state.tr;
                      if (mode === "exclude")
                        tr.delete(source, source + node.nodeSize);
                      else
                        tr.setNodeMarkup(source, undefined, {
                          ...node.attrs,
                          path: newPath,
                          "data-origin": $treeOrigin,
                          mode,
                          lines,
                          version,
                          label: newPath === path ? node.attrs.label : newPath,
                        });
                      _view.dispatch(tr);
                    },
            });
            return true;
          }
          const ref = (event.target as HTMLElement | null)?.closest?.(
            ".attachment-ref",
          );
          if (!ref) return false;
          const label = ref.getAttribute("data-label");
          if (label) onAttachmentRefClick(label);
          return true;
        },
        handleKeyDown: (view, event) => {
          if (
            event.key === "Enter" ||
            event.key === "Tab" ||
            event.key === "Backspace" ||
            event.key === "Delete" ||
            event.metaKey ||
            event.ctrlKey
          )
            syncSelection(view);
          if (
            event.key === "Tab" &&
            !event.shiftKey &&
            !allowTabExit &&
            editor?.isActive("listItem") &&
            !editor.isActive("table") &&
            !editor.can().sinkListItem("listItem")
          ) {
            allowTabExit = true;
            notifyInfo(translate("editing.tabHint"));
            return true;
          }
          allowTabExit = false;
          literalPaste =
            event.shiftKey &&
            (event.ctrlKey || event.metaKey) &&
            event.code === "KeyV";
          return false;
        },
        handlePaste: (view, event) => {
          syncSelection(view);
          const text = event.clipboardData?.getData("text/plain");
          if (literalPaste) {
            literalPaste = false;
            return false;
          }
          if (
            text &&
            editor &&
            !view.state.selection.$from.parent.type.spec.code &&
            !editor.isActive("codeBlock") &&
            !editor.isActive("code")
          ) {
            if (pasteCells(view, text)) return true;
            if (
              !event.clipboardData?.getData("text/html") &&
              !editor.isActive("listItem") &&
              view.state.selection.$from.parent.type.name === "paragraph"
            ) {
              const list = parseList(text);
              if (list) {
                view.dispatch(closeHistory(view.state.tr));
                const inserted = editor.commands.insertContent(list);
                view.dispatch(closeHistory(view.state.tr));
                return inserted;
              }
            }
          }
          if (!onPasteImages) return false;
          const files = imageFilesFromClipboard(event.clipboardData);
          if (files.length === 0) return false;
          onPasteImages(files);
          return true; // ProseMirror не вставляет ту же картинку второй раз
        },
      },
      onUpdate: ({ editor: currentEditor, transaction }) => {
        onUpdate({
          checkpoint: transaction.getMeta("markdownCheckpoint"),
          html: currentEditor.getHTML(),
          text: currentEditor.getText(),
          charCount: currentEditor.storage.characterCount.characters(),
        });
      },
    });

    const prev = positions.get(key);
    if (prev)
      editor.commands.setTextSelection(
        Math.min(editor.state.doc.content.size, prev.pos),
      );
    if (scroller) scroller.scrollTop = prev?.top ?? 0;
    onReady(editor);
    onContentLoaded(editor.storage.characterCount.characters());
  });

  onDestroy(() => {
    if (key && editor)
      positions.set(key, {
        pos: editor.state.selection.from,
        top: scroller?.scrollTop ?? 0,
      });
    editor?.destroy();
  });

  $effect(() => {
    if (editor && editable !== editor.isEditable) {
      editor.setEditable(editable);
    }
  });

  export function getEditor(): Editor | null {
    return editor;
  }
</script>

<div bind:this={editorElement} class="tiptap-wrapper"></div>

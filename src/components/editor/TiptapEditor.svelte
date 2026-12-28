<script lang="ts">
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
  onMount(() => {
    editor = new Editor({
      onSelectionUpdate: () => {
        allowTabExit = false;
      },
      element: editorElement,
      extensions: buildExtensions(),
      content,
      editable,
      editorProps: {
        attributes: {
          class: "tiptap-prose",
          spellcheck: "true",
        },
        // Клик по метке вложения: открываем превью, курсор не трогаем.
        handleClick: (_view, _pos, event) => {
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
      onUpdate: ({ editor: currentEditor }) => {
        onUpdate({
          html: currentEditor.getHTML(),
          text: currentEditor.getText(),
          charCount: currentEditor.storage.characterCount.characters(),
        });
      },
    });

    onReady(editor);
    onContentLoaded(editor.storage.characterCount.characters());
  });

  onDestroy(() => {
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

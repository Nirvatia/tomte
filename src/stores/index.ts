import { emptyContext, type PromptContext } from "../types";
import {
  saveProject,
  SAVE_META,
  estimatePromptFileSize,
} from "../utils/projectDb";
import { notifyError } from "$lib/notify";
import { get, derived, readable, writable, type Readable } from "svelte/store";

import type { AttachedFile, ExportFormat, Project, PromptFile } from "../types";
import type { TreeNode } from "../utils/projectTree";
import { buildTreeString } from "../utils/treeText";
import { createTreeFilters, awaitFilters } from "./treeFilters";

/**
 * Как derived, но оповещает подписчиков, только когда выбранное значение
 * сменилось по ссылке. Обычный derived считает любые объекты изменёнными,
 * а activeProject обновляется на каждое автосохранение: без этого дерево
 * и вложения пересчитывались бы при каждом нажатии клавиши.
 */
const UNSET = Symbol("unset");

function select<T, R>(source: Readable<T>, pick: (value: T) => R): Readable<R> {
  // Начальное значение не важно: start вызывается до того, как подписчик его получит.
  return readable(undefined as R, (set) => {
    let last: R | typeof UNSET = UNSET;
    return source.subscribe((value) => {
      const next = pick(value);
      if (next !== last) {
        last = next;
        set(next);
      }
    });
  });
}

const EMPTY_FILES: PromptFile[] = [];
const EMPTY_ATTACHMENTS: AttachedFile[] = [];
const EMPTY_NODES: TreeNode[] = [];

// ═══ Проект ═══

/** Единственный источник данных проекта. Всё ниже про проект выводится из него. */
export const activeProject = writable<Project | null>(null);

export const promptFiles = select(
  activeProject,
  ($project) => $project?.files ?? EMPTY_FILES,
);

export const attachedFiles = select(
  activeProject,
  ($project) => $project?.attachments ?? EMPTY_ATTACHMENTS,
);

const projectTreeSource = select(
  activeProject,
  ($project) => $project?.projectTreeSource ?? null,
);

export const projectTreeNodes = derived(
  projectTreeSource,
  ($source) => $source?.nodes ?? EMPTY_NODES,
);

// Source IDs survive a refresh and a ZIP round trip. A newly connected
// tree after removal gets a different ID even if the display name matches.
export const treeOrigin = select(projectTreeSource, (s) =>
  s ? (s.sourceId ?? "legacy") : "",
);
export const projectTreeRootName = derived(
  projectTreeSource,
  ($source) => $source?.rootName ?? "",
);

const settings = select(activeProject, (p) => p?.treeFilter);
export const treeFilters = createTreeFilters(projectTreeNodes, settings);
export const filteredTreePathSet = derived(
  treeFilters,
  (state) => state.excluded,
);
export const readyTreeFilters = () => awaitFilters(treeFilters);

// ═══ Вкладки и активный файл ═══

export const activeFileId = writable<string | null>(null);
export const openFileIds = writable<string[]>([]);
export const previewFileId = writable<string | null>(null);

export const activeFile = derived(
  [activeProject, activeFileId],
  ([$project, $fileId]) => {
    if (!$project || !$fileId) return null;
    return $project.files.find((f) => f.id === $fileId) ?? null;
  },
);

/** HTML активного файла, как он сейчас в редакторе (в том числе ещё не сохранённый). */
export const editorHtml = writable<string>("");

/** Отложенное сохранение редактора: действия вызывают flush перед изменением проекта. */
export const pendingSaveController = writable<{
  flush: () => Promise<void>;
} | null>(null);

// ═══ Выбор для экспорта ═══

/** id вложений, отмеченных для экспорта. */
const blank = emptyContext();
export const promptContext = select(activeFile, (f) => f?.context ?? blank);
// Быстрые изменения выбора могут породить несколько транзакций подряд.
export const pendingContextWrites = writable(0);
export function patchContext(patch: Partial<PromptContext>, replace = false) {
  const project = get(activeProject),
    f = get(activeFile);
  if (!project || !f) return;
  const context: PromptContext = {
    ...(replace ? emptyContext() : (f.context ?? blank)),
    ...patch,
  };
  if (patch.paths) {
    const origin = get(treeOrigin);
    const oldPaths = new Set(f.context?.paths);
    context.origins = Object.fromEntries(
      context.paths.map((path) => [
        path,
        context.origins?.[path] ??
          (!replace && oldPaths.has(path) ? "legacy" : origin),
      ]),
    );
  }
  const now = new Date().toISOString();
  const file = { ...f, context, updatedAt: now };
  const next = {
    ...project,
    updatedAt: now,
    totalSize:
      project.totalSize +
      estimatePromptFileSize(file) -
      estimatePromptFileSize(f),
    files: project.files.map((item) => (item === f ? file : item)),
  };
  activeProject.set(next);
  pendingContextWrites.update((n) => n + 1);
  void saveProject(next, SAVE_META)
    .catch((e) => notifyError(String(e)))
    .finally(() => pendingContextWrites.update((n) => n - 1));
}
export function scoped<T>(
  fallback: T,
  read: (ctx: PromptContext) => T,
  write: (value: T) => Partial<PromptContext>,
) {
  const local = writable(fallback);
  const store = derived([activeFile, local], ([f, value]) =>
    f ? read(f.context ?? blank) : value,
  );
  function set(value: T) {
    if (get(activeFile)) patchContext(write(value));
    else local.set(value);
  }
  return {
    subscribe: store.subscribe,
    set,
    update: (fn: (old: T) => T) => set(fn(get(store))),
  };
}
export const selectedFileIds = scoped(
  new Set<string>(),
  (c) => new Set(c.ids),
  (value) => ({ ids: [...value] }),
);
export const inspectorOpen = writable(false);

/** Пути файлов дерева, отмеченных для экспорта. */
export const selectedProjectFiles = scoped<string[]>(
  [],
  (c) => c.paths,
  (paths) => {
    const ctx = get(promptContext),
      rules = { ...ctx.rules };
    for (const p of paths) if (rules[p]?.mode === "exclude") delete rules[p];
    return { paths, rules };
  },
);
export const selectedProjectFilePaths = derived(
  [selectedProjectFiles, promptContext, treeOrigin],
  ([paths, ctx, origin]): ReadonlySet<string> =>
    new Set(
      paths.filter((p) =>
        !origin ? !ctx.origins?.[p] : (ctx.origins?.[p] ?? "legacy") === origin,
      ),
    ),
);
/** Файл дерева, открытый в превью. */
export const previewFileFromTree = writable<AttachedFile | null>(null);

export const treeScope = scoped<"all" | "filtered" | "selected">(
  "all",
  (c) => c.treeScope ?? "all",
  (treeScope) => ({ treeScope }),
);
export const projectTreeString = derived(
  [projectTreeSource, treeScope, filteredTreePathSet, selectedProjectFilePaths],
  ([source, scope, filtered, selected]) => {
    if (!source) return "";
    function prune(nodes: TreeNode[]): TreeNode[] {
      return nodes.flatMap((n): TreeNode[] => {
        if (n.type === "file")
          return filtered.has(n.path) ||
            (scope === "selected" && !selected.has(n.path))
            ? []
            : [n];
        const children = prune(n.children);
        return children.length ? [{ ...n, children }] : [];
      });
    }
    return buildTreeString(
      source.rootName,
      scope === "all" ? source.nodes : prune(source.nodes),
    );
  },
);
export const totalFilesCount = derived(
  attachedFiles,
  ($files) => $files.length,
);
export const selectedFilesCount = derived(
  [attachedFiles, selectedFileIds],
  ([$files, $selectedIds]) =>
    $files.filter((f) => $selectedIds.has(f.id)).length,
);

export const exportFormat = writable<ExportFormat>("pdf");

// ═══ Модалки и панели ═══

export const isPreviewOpen = writable<boolean>(false);
export const isExtractorOpen = writable<boolean>(false);
export const isFileManagerOpen = writable<boolean>(false);
export const isProjectTreeOpen = writable<boolean>(false);
export const isProjectManagerOpen = writable<boolean>(false);
export const isTagManagerOpen = writable<boolean>(false);
export const isCodeMapOpen = writable<boolean>(false);
export const isExportMenuOpen = writable<boolean>(false);
/** Поиск файла промпта (Ctrl+K). */
export const isQuickOpenOpen = writable<boolean>(false);
/** Шпаргалка по горячим клавишам («?»). */
export const isShortcutsOpen = writable<boolean>(false);
/** История версий файла: id файла, если модалка открыта (этап 10.3). */
export const historyFileId = writable<string | null>(null);
/** Обучение при первом запуске (этап 5.8): тур по интерфейсу. */
export const isTourOpen = writable<boolean>(false);
/**
 * Внешняя замена текста активного файла (восстановление версии):
 * PromptEditor подхватывает и показывает без сохранения старого pending-текста.
 */
export const contentRestore = writable<{
  fileId: string;
  html: string;
  nonce: number;
} | null>(null);

// ═══ Теги ═══

/** Счётчик изменений тегов: теги лежат в localStorage, панели перечитывают их по смене версии. */
export const tagsVersion = writable<number>(0);

export const markdownMode = writable<"visual" | "md" | "split">("visual");

export const promptSearch = writable<{ id: string; term: string } | null>(null);

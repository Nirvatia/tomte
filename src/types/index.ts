/** docx-gost: DOCX с оформлением по ГОСТ 7.32-2017. */
export type ExportFormat = "md" | "pdf" | "docx" | "docx-gost" | "png";

export interface AttachedFile {
  refNumber?: number;
  id: string;
  name: string;
  size: number;
  /** binary: файл без содержимого (PDF, архив и т.п.), хранится только имя и размер. */
  type: "text" | "image" | "binary";
  content?: string;
  dataUrl?: string;
  ext?: string;
  width?: number;
  height?: number;
}

/**
 * Файл, уходящий в превью или экспорт.
 * label: метка плейсхолдера из редактора («IMAGE_2», «FILE_1»), посчитанная
 * по всем вложениям проекта, а не по отобранным. null — плейсхолдера нет
 * (например, файл из дерева проекта): файл подписывается только именем.
 * undefined — посчитать по списку, в котором файл передан.
 */
export interface ExportFile extends AttachedFile {
  label?: string | null;
}

export interface Tag {
  id: string;
  name: string;
  value: string;
  favorite?: boolean;
  createdAt?: string;
}

// ════════════════════════════════════════════
// IDE PROJECT MODULE
// ════════════════════════════════════════════

import type { TreeNode } from "../utils/projectTree";
import type { GithubRepoConfig } from "../utils/github";

/** Файл промпта (вкладка в редакторе) */
export type Mode = "full" | "path" | "signature" | "range" | "exclude";
export interface Rule {
  mode: Mode;
  ranges?: number[][];
  pinned?: boolean;
  compactText?: boolean;
  fingerprint?: string;
  anchors?: string[][];
}
export interface PromptContext {
  treeScope?: "all" | "selected" | "filtered";
  origins?: Record<string, string>;
  paths: string[];
  ids: string[];
  variables?: Record<
    string,
    { label: string; value: string; required: boolean }
  >;
  rules?: Record<string, Rule>;
  model?: import("../lib/tokenLimit").TokenLimitSetting;
  reserve?: number[];
  map?: {
    folder: string;
    level: string;
    selected: boolean;
    omitted?: string[];
  };
}
export function emptyContext(): PromptContext {
  return { paths: [], ids: [] };
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((x) => typeof x === "string");
}
function dictionary(value: unknown) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function validateContext(ctx: PromptContext) {
  const { paths, ids, model, reserve, rules, variables, map } = ctx;
  if (
    (ctx.treeScope !== undefined &&
      !["all", "selected", "filtered"].includes(ctx.treeScope)) ||
    (ctx.origins !== undefined &&
      (!dictionary(ctx.origins) ||
        Object.values(ctx.origins).some((id) => typeof id !== "string"))) ||
    !strings(paths) ||
    !strings(ids) ||
    new Set(paths).size !== paths.length ||
    new Set(ids).size !== ids.length ||
    (model !== undefined &&
      (!model ||
        typeof model.modelId !== "string" ||
        !Number.isSafeInteger(model.customTokens) ||
        model.customTokens < 1)) ||
    (reserve !== undefined &&
      (!Array.isArray(reserve) ||
        reserve.length !== 3 ||
        reserve.some((n) => !Number.isSafeInteger(n) || n < 0))) ||
    (map !== undefined &&
      (!map ||
        typeof map.folder !== "string" ||
        typeof map.level !== "string" ||
        typeof map.selected !== "boolean" ||
        (map.omitted !== undefined && !strings(map.omitted)))) ||
    (variables !== undefined &&
      (!dictionary(variables) ||
        Object.values(variables).some(
          (v) =>
            !v ||
            typeof v.value !== "string" ||
            typeof v.label !== "string" ||
            typeof v.required !== "boolean",
        ))) ||
    (rules !== undefined &&
      (!dictionary(rules) ||
        Object.values(rules).some(
          (r) =>
            !r ||
            !["full", "exclude", "signature", "range", "path"].includes(
              r.mode,
            ) ||
            (r.ranges !== undefined &&
              (!Array.isArray(r.ranges) ||
                r.ranges.some(
                  (pair) =>
                    !Array.isArray(pair) ||
                    pair.length !== 2 ||
                    !pair.every((n) => Number.isSafeInteger(n) && n > 0),
                ))) ||
            (r.anchors !== undefined &&
              (!Array.isArray(r.anchors) || !r.anchors.every(strings))) ||
            (r.fingerprint !== undefined &&
              typeof r.fingerprint !== "string") ||
            (r.pinned !== undefined && typeof r.pinned !== "boolean") ||
            (r.compactText !== undefined && typeof r.compactText !== "boolean"),
        )))
  )
    throw Error("Invalid context");
}
export function remap(
  context: PromptContext | undefined,
  ids: Map<string, string>,
) {
  if (!context) return;
  validateContext(context);
  return {
    ...structuredClone(context),
    ids: context.ids.map((id) => ids.get(id) ?? id),
  };
}
export interface PromptFile {
  context?: PromptContext;
  folder?: string;
  id: string;
  name: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Снапшот файла промпта (этап 10.3). Живут в проекте по fileId,
 * старейшие вытесняются при превышении лимита.
 */
export interface PromptFileVersion {
  auto?: boolean;
  id: string;
  content: string;
  createdAt: string;
}

/** Сколько версий одного файла храним. */
export const MAX_FILE_VERSIONS = 20;

/**
 * Фильтры выбора файлов дерева (этап 10.6): .gitignore + пресеты + свои
 * правила. Отсеянные файлы приглушены в дереве и не попадают в выбор,
 * экспорт и подсчёт токенов.
 */
export interface TreeFilterSettings {
  useGitignore: boolean;
  presets: string[];
  /** Свои правила, по одному на строку. */
  custom: string[];
}

/** Фильтр по умолчанию: .gitignore учитываем, пресеты и правила пусты. */
export const DEFAULT_TREE_FILTER: TreeFilterSettings = {
  useGitignore: true,
  presets: [],
  custom: [],
};

/** Источник дерева проекта (локальная папка или GitHub) */
export interface ProjectTreeSource {
  sourceId?: string;
  rootName: string;
  nodes: TreeNode[];
  fileCount: number;
}

/** Проект IDE: набор файлов промптов + вложения + дерево проекта */
export interface Project {
  favorites?: string[];
  attachmentCounters?: { FILE: number; IMAGE: number };
  id: string;
  name: string;
  files: PromptFile[];
  attachments: AttachedFile[];
  projectTreeSource?: ProjectTreeSource;
  githubConfig?: GithubRepoConfig;
  /** Снапшоты файлов: fileId → версии, от старых к новым. */
  fileVersions?: Record<string, PromptFileVersion[]>;
  /** Фильтры выбора файлов дерева (этап 10.6). */
  treeFilter?: TreeFilterSettings;
  totalSize: number;
  createdAt: string;
  updatedAt: string;
}

/** Лимит размера проекта в IndexedDB (50 МБ) */
export const PROJECT_SIZE_LIMIT = 50 * 1024 * 1024;

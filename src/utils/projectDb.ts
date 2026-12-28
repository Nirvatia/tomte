import { translate } from "$lib/i18n";
import { openDB, type IDBPDatabase, type IDBPTransaction } from "idb";

import type { Project, AttachedFile, ProjectTreeSource } from "../types";
import { mergeVersions } from "./versionHistory";
import { getPlaceholderPrefix } from "./files";
import { PROJECT_SIZE_LIMIT } from "../types";
import type { TreeNode } from "./projectTree";
import { notifyInfo } from "$lib/notify";
import { logError } from "$lib/log";

/*
 * Схема хранения (v2).
 *
 * Проект разнесён по трём хранилищам, чтобы автосохранение текста
 * не перезаписывало мегабайты вложений и файлов дерева:
 *
 *  - projects:    метаданные проекта и файлы промптов (лёгкая запись);
 *  - attachments: по записи на вложение, индекс по projectId;
 *  - trees:       дерево проекта вместе с содержимым файлов, одна запись на проект.
 *
 * Снаружи по-прежнему виден цельный Project: loadProject собирает его,
 * saveProject раскладывает. Второй аргумент saveProject говорит,
 * какие части реально изменились и должны быть записаны.
 */

const DB_NAME = "tomte-projects-db";
const DB_VERSION = 2;
const PROJECTS = "projects";
const ATTACHMENTS = "attachments";
const TREES = "trees";
const BY_PROJECT = "projectId";

type StoreName = typeof PROJECTS | typeof ATTACHMENTS | typeof TREES;
type UpgradeTx = IDBPTransaction<unknown, StoreName[], "versionchange">;

/** Запись в хранилище projects. */
interface StoredProjectMeta extends Omit<
  Project,
  "attachments" | "projectTreeSource"
> {
  /** Порядок вложений. Сами вложения лежат в attachments. */
  attachmentIds: string[];
  revision?: number;
  hasTree: boolean;
}

interface StoredAttachment extends AttachedFile {
  projectId: string;
}

interface StoredTree {
  projectId: string;
  source: ProjectTreeSource;
  snapshots?: Map<
    string,
    { bytes: ArrayBuffer; name: string; type: string; lastModified: number }
  >;
}

// WebKit в приватном режиме может отклонить File и заблокировать
// следующие транзакции. Сохраняем снимки до открытия транзакции,
// а при чтении поддерживаем и старые записи с File в самом узле.
async function snapshotTree(record: StoredTree) {
  const snapshots: NonNullable<StoredTree["snapshots"]> = new Map();
  const files: { path: string; file: File }[] = [];
  function copy(nodes: TreeNode[]): TreeNode[] {
    return nodes.map((node) => {
      if (typeof File !== "undefined" && node.fileRef instanceof File) {
        files.push({ path: node.path, file: node.fileRef });
        return { ...node, fileRef: undefined };
      }
      return node.children.length
        ? { ...node, children: copy(node.children) }
        : node;
    });
  }
  record.source.nodes = copy(record.source.nodes);
  for (let i = 0; i < files.length; i += 16) {
    await Promise.all(
      files.slice(i, i + 16).map(async ({ path, file }) => {
        const { name, type, lastModified } = file;
        snapshots.set(path, {
          name,
          type,
          lastModified,
          bytes: await file.arrayBuffer(),
        });
      }),
    );
  }
  if (snapshots.size) record.snapshots = snapshots;
}
function restoreSnapshots(record: StoredTree) {
  const { snapshots } = record;
  if (!snapshots) return;
  function restore(nodes: TreeNode[]) {
    for (const node of nodes) {
      const data = snapshots?.get(node.path);
      if (data)
        node.fileRef = new File([data.bytes], data.name, {
          type: data.type,
          lastModified: data.lastModified,
        });
      restore(node.children);
    }
  }
  restore(record.source.nodes);
}

/** Лёгкое описание проекта для списков: без вложений и дерева. */
export interface ProjectSummary {
  id: string;
  name: string;
  fileCount: number;
  attachmentCount: number;
  hasTree: boolean;
  totalSize: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Что записать помимо метаданных и файлов промптов (они пишутся всегда).
 *
 * attachments:
 *  - "all": перезаписать все вложения проекта;
 *  - { put, delete }: записать или удалить только указанные.
 * tree: записать дерево (или удалить, если его нет в проекте).
 */
export interface ProjectSaveChanges {
  attachments?: "all" | { put?: AttachedFile[]; delete?: Iterable<string> };
  tree?: boolean;
}

/** Только метаданные и промпты. Для автосохранения, переименований и т.п. */
export const SAVE_META: ProjectSaveChanges = {};
const SAVE_ALL: ProjectSaveChanges = { attachments: "all", tree: true };

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDB(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      async upgrade(db, oldVersion, _newVersion, tx) {
        if (!db.objectStoreNames.contains(PROJECTS)) {
          db.createObjectStore(PROJECTS, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(ATTACHMENTS)) {
          const store = db.createObjectStore(ATTACHMENTS, { keyPath: "id" });
          store.createIndex(BY_PROJECT, BY_PROJECT);
        }
        if (!db.objectStoreNames.contains(TREES)) {
          db.createObjectStore(TREES, { keyPath: BY_PROJECT });
        }
        if (oldVersion === 1) {
          await migrateV1(tx as unknown as UpgradeTx);
        }
      },
    });
    // Не кэшируем неудачное открытие: следующий вызов попробует снова.
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

/** v1 хранил проект целиком одной записью. Раскладываем по хранилищам. */
async function migrateV1(tx: UpgradeTx): Promise<void> {
  const projects = tx.objectStore(PROJECTS);
  const attachments = tx.objectStore(ATTACHMENTS);
  const trees = tx.objectStore(TREES);

  let cursor = await projects.openCursor();
  while (cursor) {
    const legacy = cursor.value as Project;
    const { meta, attachmentRecords, treeRecord } = splitProject(legacy);

    for (const record of attachmentRecords) {
      await attachments.put(record);
    }
    if (treeRecord) {
      await trees.put(treeRecord);
    }
    await cursor.update(meta);
    cursor = await cursor.continue();
  }
}

/** Убирает GitHub-токен из узлов дерева: он хранится только в githubConfig. */
export function stripGithubTokens(nodes: TreeNode[]): TreeNode[] {
  return nodes.map((node) => {
    let next = node;
    if (node.githubRef && "token" in node.githubRef) {
      const { owner, repo, branch } = node.githubRef;
      next = { ...node, githubRef: { owner, repo, branch } };
    }
    if (node.children?.length) {
      next = { ...next, children: stripGithubTokens(node.children) };
    }
    return next;
  });
}

// Only held by this open copy. Object spread carries the baseline forward,
// while IndexedDB, backups and project duplication never persist it.
const baseline = Symbol("project baseline");
type OpenProject = Project & { [baseline]?: StoredProjectMeta };
class DeletedProject extends Error {}

function toMeta(project: OpenProject): StoredProjectMeta {
  const {
    attachments,
    projectTreeSource,
    [baseline]: _base,
    ...rest
  } = project;
  return {
    ...rest,
    attachmentIds: (attachments ?? []).map((a) => a.id),
    hasTree: Boolean(projectTreeSource),
  };
}

function toAttachmentRecord(
  projectId: string,
  file: AttachedFile,
): StoredAttachment {
  return { ...file, projectId };
}

function toTreeRecord(project: Project): StoredTree | null {
  if (!project.projectTreeSource) return null;
  return {
    projectId: project.id,
    source: {
      ...project.projectTreeSource,
      nodes: stripGithubTokens(project.projectTreeSource.nodes ?? []),
    },
  };
}

function splitProject(project: Project) {
  return {
    meta: toMeta(project),
    attachmentRecords: (project.attachments ?? []).map((a) =>
      toAttachmentRecord(project.id, a),
    ),
    treeRecord: toTreeRecord(project),
  };
}

function fromAttachmentRecord(record: StoredAttachment): AttachedFile {
  const { projectId: _projectId, ...file } = record;
  return file;
}

function toSummary(meta: StoredProjectMeta): ProjectSummary {
  return {
    id: meta.id,
    name: meta.name,
    fileCount: meta.files?.length ?? 0,
    attachmentCount: meta.attachmentIds?.length ?? 0,
    hasTree: Boolean(meta.hasTree),
    totalSize: meta.totalSize ?? 0,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
  };
}

// Apply the local delta to the latest snapshot inside the write transaction.
// Keep the original local view as the next baseline: unobserved remote changes
// must not look like local deletions on the next save.
function mergeProject(
  base: StoredProjectMeta,
  local: StoredProjectMeta,
  remote: StoredProjectMeta,
) {
  const before = new Map(base.files.map((f) => [f.id, f]));
  const other = new Map(remote.files.map((f) => [f.id, f]));
  const files: Project["files"] = [];
  let conflict = false;
  for (const f of local.files) {
    const old = before.get(f.id);
    const current = other.get(f.id);
    other.delete(f.id);
    if (!old) {
      files.push(f);
      continue;
    }
    const same =
      JSON.stringify(old.context) === JSON.stringify(f.context) &&
      old.folder === f.folder;
    if (!current) {
      if (!same || old.content !== f.content || old.name !== f.name) {
        files.push(f);
        conflict = true;
      }
      continue;
    }
    if (same && old.content === f.content && old.name === f.name) {
      files.push(current);
      continue;
    }
    files.push({
      ...f,
      context:
        JSON.stringify(old.context) === JSON.stringify(f.context)
          ? current.context
          : f.context,
      folder: old.folder === f.folder ? current.folder : f.folder,
      content: old.content === f.content ? current.content : f.content,
      name: old.name === f.name ? current.name : f.name,
    });
    if (
      (old.content !== f.content &&
        current.content !== old.content &&
        current.content !== f.content) ||
      (JSON.stringify(old.context) !== JSON.stringify(f.context) &&
        JSON.stringify(old.context) !== JSON.stringify(current.context) &&
        JSON.stringify(current.context) !== JSON.stringify(f.context))
    ) {
      conflict = true;
      const id = crypto.randomUUID();
      files.push({
        ...current,
        id,
        name:
          current.name +
          " (" +
          translate("editing.copy") +
          " " +
          id.slice(0, 6) +
          ")",
      });
    }
  }
  for (const f of other.values()) {
    const old = before.get(f.id);
    if (
      !old ||
      JSON.stringify(f.context) !== JSON.stringify(old.context) ||
      f.content !== old.content ||
      f.name !== old.name
    )
      files.push(f);
  }
  const removed = new Set(
    base.attachmentIds.filter((id) => !local.attachmentIds.includes(id)),
  );
  const ids =
    remote.attachmentIds.join() === base.attachmentIds.join()
      ? [...local.attachmentIds]
      : remote.attachmentIds.filter((id) => !removed.has(id));
  for (const id of local.attachmentIds)
    if (!base.attachmentIds.includes(id) && !ids.includes(id)) ids.push(id);
  const size = (list: Project["files"]) =>
    list.reduce((sum, f) => sum + estimatePromptFileSize(f), 0);
  const meta = {
    ...local,
    files,
    attachmentIds: ids,
    totalSize:
      remote.totalSize +
      local.totalSize -
      base.totalSize +
      size(files) -
      size(remote.files) -
      size(local.files) +
      size(base.files),
    name: local.name === base.name ? remote.name : local.name,
  };
  for (const key of [
    "treeFilter",
    "favorites",
    "githubConfig",
    "hasTree",
  ] as const) {
    if (base[key] === local[key]) {
      if (key in remote) Object.assign(meta, { [key]: remote[key] });
      else delete meta[key];
    }
  }
  meta.fileVersions = mergeVersions(
    base.fileVersions,
    local.fileVersions,
    remote.fileVersions,
  );
  return { meta, conflict };
}

// Reconcile provisional labels against the high-water marks read under the
// IndexedDB write lock. Restoring a deleted file retains its reserved number.
function allocateNumbers(
  base: StoredProjectMeta,
  current: StoredProjectMeta,
  local: StoredProjectMeta,
  added: AttachedFile[],
) {
  const high = { FILE: 0, IMAGE: 0, ...current.attachmentCounters };
  const assigned = new Map<string, number>();
  const existing = new Set([...base.attachmentIds, ...current.attachmentIds]);
  for (const file of added) {
    if (existing.has(file.id) || !file.refNumber) continue;
    const kind = getPlaceholderPrefix(file);
    if (file.refNumber <= (base.attachmentCounters?.[kind] ?? 0)) continue;
    const number = Math.max(file.refNumber, high[kind] + 1);
    high[kind] = number;
    assigned.set(file.id, number);
  }
  const counters = {
    FILE: Math.max(high.FILE, local.attachmentCounters?.FILE ?? 0),
    IMAGE: Math.max(high.IMAGE, local.attachmentCounters?.IMAGE ?? 0),
  };
  if (current.attachmentCounters || local.attachmentCounters || assigned.size)
    local.attachmentCounters = counters;
  return assigned;
}

// Spreads created while the previous write is pending still share the same baseline.
const advancing = new WeakMap<StoredProjectMeta, Promise<StoredProjectMeta>>();
export async function saveProject(
  project: Project,
  changes: ProjectSaveChanges = SAVE_ALL,
) {
  const start = (project as OpenProject)[baseline];
  const pending = start?.id === project.id ? advancing.get(start) : undefined;
  const task = (async () => {
    if (pending && start) {
      const earlier = await pending;
      // Attachment additions publish after commit, unlike ordinary editor
      // updates. If they overlap another write, merge against the snapshot
      // that supplied the provisional counters and the visible file list.
      const independent =
        changes.attachments !== undefined ||
        earlier.attachmentIds.length !== start.attachmentIds.length ||
        earlier.attachmentIds.some((id, i) => id !== start.attachmentIds[i]);
      (project as OpenProject)[baseline] = independent ? start : earlier;
    }
    await persistProject(project, changes);
  })();
  if (start?.id === project.id) {
    const next = task.then(
      () => (project as OpenProject)[baseline] ?? start,
      () => start,
    );
    advancing.set(start, next);
    try {
      await task;
    } finally {
      if (advancing.get(start) === next) advancing.delete(start);
    }
  } else await task;
}
async function persistProject(
  project: Project,
  changes: ProjectSaveChanges = SAVE_ALL,
): Promise<void> {
  const treeRecord = changes.tree ? toTreeRecord(project) : null;
  try {
    // File.arrayBuffer() должен завершиться до открытия транзакции.
    if (treeRecord) await snapshotTree(treeRecord);
    const db = await getDB();
    const tx = db.transaction([PROJECTS, ATTACHMENTS, TREES], "readwrite");
    const store = tx.objectStore(PROJECTS);
    const local = toMeta(project);
    const base = (project as OpenProject)[baseline];
    const current =
      base?.id === project.id
        ? ((await store.get(project.id)) as StoredProjectMeta | undefined)
        : undefined;
    if (base?.id === project.id && !current)
      throw new DeletedProject(translate("editing.removed"));
    const diverged = base && current && current.revision !== base.revision;
    const puts =
      changes.attachments === "all"
        ? project.attachments
        : (changes.attachments?.put ?? []);
    const assigned =
      base && current
        ? allocateNumbers(base, current, local, puts)
        : new Map<string, number>();
    function numbered(file: AttachedFile) {
      const refNumber = assigned.get(file.id);
      return refNumber !== undefined && refNumber !== file.refNumber
        ? { ...file, refNumber }
        : file;
    }
    const { meta, conflict } = diverged
      ? mergeProject(base, local, current)
      : { meta: local, conflict: false };
    meta.revision = (current?.revision ?? 0) + 1;
    const ops: Promise<unknown>[] = [store.put(meta)];

    const attachmentStore = tx.objectStore(ATTACHMENTS);
    if (changes.attachments === "all") {
      const oldKeys = await attachmentStore
        .index(BY_PROJECT)
        .getAllKeys(project.id);
      const keep = new Set(meta.attachmentIds);
      for (const key of oldKeys) {
        if (!keep.has(key as string)) ops.push(attachmentStore.delete(key));
      }
    } else if (changes.attachments) {
      for (const id of changes.attachments.delete ?? []) {
        ops.push(attachmentStore.delete(id));
      }
    }
    const retained = new Set(meta.attachmentIds);
    for (const file of puts) {
      if (retained.has(file.id))
        ops.push(
          attachmentStore.put(toAttachmentRecord(project.id, numbered(file))),
        );
    }

    if (changes.tree) {
      const treeStore = tx.objectStore(TREES);
      ops.push(
        treeRecord ? treeStore.put(treeRecord) : treeStore.delete(project.id),
      );
    }

    await Promise.all([...ops, tx.done]);
    if (assigned.size) project.attachments = project.attachments.map(numbered);
    if (local.attachmentCounters)
      project.attachmentCounters = local.attachmentCounters;
    // After a merge the in-memory view can still differ from the database.
    // Reconcile it on subsequent writes until this copy is reloaded.
    if (diverged) local.revision = -1;
    (project as OpenProject)[baseline] = local;
    if (conflict) notifyInfo(translate("editing.conflict"));
  } catch (error) {
    if (error instanceof DeletedProject) throw error;
    logError("Failed to save project to IndexedDB", error);
    throw new Error(translate("errors.saveQuota"));
  }
}

export async function loadProject(id: string): Promise<Project | null> {
  const db = await getDB();
  const tx = db.transaction([PROJECTS, ATTACHMENTS, TREES], "readonly");
  const [meta, attachmentRecords, treeRecord] = await Promise.all([
    tx.objectStore(PROJECTS).get(id) as Promise<StoredProjectMeta | undefined>,
    tx.objectStore(ATTACHMENTS).index(BY_PROJECT).getAll(id) as Promise<
      StoredAttachment[]
    >,
    tx.objectStore(TREES).get(id) as Promise<StoredTree | undefined>,
    tx.done,
  ]);
  if (!meta) return null;

  const byId = new Map(attachmentRecords.map((r) => [r.id, r]));
  const ordered: AttachedFile[] = [];
  for (const attachmentId of meta.attachmentIds ?? []) {
    const record = byId.get(attachmentId);
    if (record) {
      ordered.push(fromAttachmentRecord(record));
      byId.delete(attachmentId);
    }
  }
  // Записи, которых нет в порядке (не должно случаться), не теряем.
  for (const record of byId.values()) {
    ordered.push(fromAttachmentRecord(record));
  }

  const {
    attachmentIds: _ids,
    hasTree: _hasTree,
    revision: _revision,
    ...rest
  } = meta;
  const project: OpenProject = {
    ...rest,
    attachments: ordered,
    [baseline]: meta,
  };
  if (treeRecord) {
    restoreSnapshots(treeRecord);
    project.projectTreeSource = treeRecord.source;
  }
  return project;
}

/** Список проектов без вложений и деревьев, свежие сверху. */
export async function loadProjectSummaries(): Promise<ProjectSummary[]> {
  const db = await getDB();
  const metas = (await db.getAll(PROJECTS)) as StoredProjectMeta[];
  return metas
    .map(toSummary)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function deleteProject(id: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction([PROJECTS, ATTACHMENTS, TREES], "readwrite");
  const attachmentStore = tx.objectStore(ATTACHMENTS);
  const keys = await attachmentStore.index(BY_PROJECT).getAllKeys(id);
  await Promise.all([
    tx.objectStore(PROJECTS).delete(id),
    tx.objectStore(TREES).delete(id),
    ...keys.map((key) => attachmentStore.delete(key)),
    tx.done,
  ]);
}

/** Размер строки в UTF-8 без создания Blob. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4; // суррогатная пара
      i++;
    } else bytes += 3;
  }
  return bytes;
}

function estimateTreeNodesSize(nodes: TreeNode[]): number {
  let size = 0;
  const stack: TreeNode[] = [...nodes];
  const hasFileGlobal = typeof File !== "undefined";

  while (stack.length > 0) {
    const node = stack.pop()!;
    size += 160 + (node.name?.length ?? 0) + (node.path?.length ?? 0);

    if (hasFileGlobal && node.fileRef instanceof File) {
      size += node.fileRef.size;
    } else if (node.fileRef) {
      size += 1024;
    }

    if (node.githubRef) {
      size += 80;
    }
    for (const child of node.children ?? []) stack.push(child);
  }
  return size;
}

/** Оценка размера файла промпта (используется и для дельты при наборе). */
export function estimatePromptFileSize(file: {
  name?: string;
  content?: string;
  context?: unknown;
}): number {
  return (
    (file.context ? utf8ByteLength(JSON.stringify(file.context)) : 0) +
    160 +
    (file.name?.length ?? 0) +
    utf8ByteLength(file.content ?? "")
  );
}

export function calculateProjectSize(project: Project): number {
  let size = 1024;
  size += project.id?.length ?? 0;
  size += project.name?.length ?? 0;

  for (const file of project.files ?? []) {
    size += estimatePromptFileSize(file);
  }

  for (const attachment of project.attachments ?? []) {
    size +=
      220 + (attachment.name?.length ?? 0) + (attachment.ext?.length ?? 0);
    if (attachment.content) {
      size += utf8ByteLength(attachment.content);
    }
    if (attachment.dataUrl) {
      size += attachment.dataUrl.length;
    }
  }

  if (project.projectTreeSource) {
    size += 160 + (project.projectTreeSource.rootName?.length ?? 0);
    size += estimateTreeNodesSize(project.projectTreeSource.nodes ?? []);
  }

  if (project.githubConfig) {
    size += 160;
    size += project.githubConfig.owner?.length ?? 0;
    size += project.githubConfig.repo?.length ?? 0;
    size += project.githubConfig.branch?.length ?? 0;
    size += project.githubConfig.token?.length ?? 0;
  }

  return size;
}

export function checkProjectSize(project: Project): {
  ok: boolean;
  size: number;
  limit: number;
} {
  const size = calculateProjectSize(project);
  return {
    ok: size <= PROJECT_SIZE_LIMIT,
    size,
    limit: PROJECT_SIZE_LIMIT,
  };
}

export function createEmptyProject(
  name: string = translate("projects.untitled"),
): Project {
  const now = new Date().toISOString();
  const mainFile = {
    id: crypto.randomUUID(),
    name: "main",
    context: { paths: [], ids: [] },
    content: "",
    createdAt: now,
    updatedAt: now,
  };

  const project: Project = {
    id: crypto.randomUUID(),
    name,
    files: [mainFile],
    attachments: [],
    totalSize: 0,
    createdAt: now,
    updatedAt: now,
  };
  project.totalSize = calculateProjectSize(project);
  return project;
}

/**
 * Проект для старта: preferredId (последний открытый), если он ещё есть,
 * иначе самый свежий, иначе новый пустой.
 */
export async function initializeActiveProject(
  preferredId?: string | null,
): Promise<Project> {
  try {
    if (preferredId) {
      const preferred = await loadProject(preferredId);
      if (preferred) return preferred;
    }
    const summaries = await loadProjectSummaries();
    for (const summary of summaries) {
      const project = await loadProject(summary.id);
      if (project) return project;
    }
    const newProject = createEmptyProject();
    await saveProject(newProject);
    return newProject;
  } catch (error) {
    logError("Failed to initialize project", error);
    return createEmptyProject();
  }
}

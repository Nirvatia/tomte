import { previousSources } from "../rules";
import { requestConfirm } from "../../stores/confirm";
/**
 * Дерево проекта, GitHub и фильтры выбора файлов.
 * Часть projectActions (этап 15.1); снаружи импортируется через него.
 */
import { translate } from "$lib/i18n";
import { get } from "svelte/store";
import {
  type Project,
  type ProjectTreeSource,
  type TreeFilterSettings,
  PROJECT_SIZE_LIMIT,
} from "../../types";
import {
  type TreeNode,
  calculateStats,
  getTreeGithubConfig,
} from "../projectTree";
import {
  type GithubRepoConfig,
  fetchGithubTree,
  resolveGithubToken,
  clearRepoAccess,
} from "../github";
import {
  activeProject,
  projectTreeNodes,
  previewFileFromTree,
} from "../../stores";
import { decide } from "./decisions";
import {
  checkProjectSize,
  calculateProjectSize,
  saveProject,
} from "../projectDb";
import {
  flushPendingEditorSave,
  megabytes,
  nowIso,
  updateProject,
} from "./core";

// ════════════════════════════════════════════
// Дерево проекта
// ════════════════════════════════════════════

/**
 * Читает содержимое файлов дерева, чтобы сохранить его в базе.
 * Если суммарно не влезает в budgetBytes, возвращает null:
 * тогда дерево сохраняется без содержимого.
 */
async function materializeFiles(
  nodes: TreeNode[],
  budgetBytes: number,
): Promise<TreeNode[] | null> {
  let totalBytes = 0;
  const filesToCopy: { node: TreeNode; ref: File | FileSystemFileHandle }[] =
    [];

  function copyNodes(items: TreeNode[]): TreeNode[] {
    return items.map((item) => {
      if (item.type === "directory")
        return { ...item, children: copyNodes(item.children) };
      if (!item.fileRef) return item;
      const node = { ...item };
      filesToCopy.push({ node, ref: item.fileRef });
      return node;
    });
  }

  function readFailed(node: TreeNode, cause: unknown): Error {
    return new Error(
      translate("tree.errors.readImportFile", { path: node.path }),
      { cause },
    );
  }

  const result = copyNodes(nodes);
  const batchSize = 16;
  for (let index = 0; index < filesToCopy.length; index += batchSize) {
    const batch = filesToCopy.slice(index, index + batchSize);
    const files = await Promise.all(
      batch.map(async ({ node, ref }) => {
        try {
          return {
            node,
            file: ref instanceof File ? ref : await ref.getFile(),
          };
        } catch (cause) {
          throw readFailed(node, cause);
        }
      }),
    );
    totalBytes += files.reduce((total, { file }) => total + file.size, 0);
    if (totalBytes > budgetBytes) return null;

    await Promise.all(
      files.map(async ({ node, file }) => {
        try {
          // A File returned by a picker can still depend on the original on disk.
          node.fileRef = new File([await file.arrayBuffer()], file.name, {
            type: file.type,
            lastModified: file.lastModified,
          });
        } catch (cause) {
          throw readFailed(node, cause);
        }
      }),
    );
  }
  return result;
}

function stripFileRefs(nodes: TreeNode[]): TreeNode[] {
  return nodes.map((node) =>
    node.type === "directory"
      ? { ...node, children: stripFileRefs(node.children) }
      : { ...node, fileRef: undefined },
  );
}

function sourceKey(source: ProjectTreeSource) {
  const config = getTreeGithubConfig(source.nodes.filter((n) => !n.sourceKey));
  return config
    ? config.owner + "/" + config.repo + "@" + config.branch
    : source.rootName;
}
function leaves(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap((n) => (n.type === "file" ? [n] : leaves(n.children)));
}

async function compareSourceFile(previous: TreeNode, current: TreeNode) {
  const a = previous.fileRef,
    b = current.fileRef;
  if (a instanceof File && b instanceof File) {
    if (a.size !== b.size) return "~";
    try {
      const [oldBytes, newBytes] = await Promise.all([
        a.arrayBuffer(),
        b.arrayBuffer(),
      ]);
      const incoming = new Uint8Array(newBytes);
      return new Uint8Array(oldBytes).every((byte, i) => incoming[i] === byte)
        ? ""
        : "~";
    } catch {
      return "?";
    }
  }
  if (
    previous.githubRef &&
    current.githubRef &&
    previous.revision &&
    current.revision
  )
    return previous.revision === current.revision ? "" : "~";
  return "?";
}

function sourceNodes(nodes: TreeNode[], key: string, base: boolean) {
  return base
    ? nodes.filter((n) => !n.sourceKey)
    : (nodes.find((n) => n.sourceKey === key)?.children ?? []);
}

async function confirmSourceUpdate(
  previous: ProjectTreeSource,
  nodes: TreeNode[],
  key: string,
) {
  const base = sourceKey(previous) === key;
  const old = sourceNodes(previous.nodes, key, base);
  const before = new Map(leaves(old).map((n) => [n.path, n]));
  const changes: string[] = [];
  const unknown: string[] = [];
  for (const n of leaves(sourceNodes(nodes, key, base))) {
    const prior = before.get(n.path);
    before.delete(n.path);
    const marker = prior
      ? await compareSourceFile(prior, n)
      : n.fileRef || n.githubRef
        ? "+"
        : "?";
    if (marker === "?") unknown.push("? " + n.path);
    else if (marker) changes.push(marker + " " + n.path);
  }
  for (const path of before.keys()) changes.push("− " + path);
  return requestConfirm({
    title: old.length
      ? translate("studio.refreshSource")
      : translate("studio.addSource"),
    message: [
      key + " · " + changes.length,
      ...changes,
      ...(unknown.length
        ? [
            "",
            translate("studio.unverifiedFiles", { count: unknown.length }),
            ...unknown,
          ]
        : []),
    ].join("\n"),
  });
}

function combine(previous: ProjectTreeSource, next: ProjectTreeSource) {
  const key = sourceKey(next);
  const base = sourceKey(previous) === key;
  const group = previous.nodes.find((n) => n.sourceKey === key);
  let prefix = group?.path ?? "@" + key.replaceAll("/", "~");
  if (!base && !group)
    while (previous.nodes.some((n) => n.path === prefix)) prefix += "_";
  function wrap(nodes: TreeNode[]): TreeNode[] {
    return nodes.map((n) => ({
      ...n,
      path: prefix + "/" + n.path,
      remotePath: n.path,
      children: wrap(n.children),
    }));
  }
  const incoming = base ? next.nodes : wrap(next.nodes);
  const nodes: TreeNode[] = base
    ? [...incoming, ...previous.nodes.filter((n) => n.sourceKey)]
    : [
        ...previous.nodes.filter((n) => n !== group),
        {
          sourceKey: key,
          name: key,
          type: "directory",
          path: prefix,
          children: incoming,
        },
      ];
  return {
    sourceId: previous.sourceId ?? "legacy",
    rootName: previous.rootName,
    nodes,
    fileCount: calculateStats(nodes).totalFiles,
  };
}
export async function setProjectTreeSource(
  source: ProjectTreeSource,
  {
    projectId = get(activeProject)?.id,
    githubConfig,
    interactive = false,
  }: {
    interactive?: boolean;
    projectId?: string;
    githubConfig?: GithubRepoConfig | null;
  } = {},
): Promise<boolean> {
  if (!projectId) return false;
  const getTargetProject = () => {
    const project = get(activeProject);
    if (project?.id !== projectId) {
      throw new Error(translate("tree.errors.projectChanged"));
    }
    return project;
  };
  await flushPendingEditorSave();
  const project = getTargetProject();

  const previous = interactive ? project.projectTreeSource : undefined;
  const incomingKey = sourceKey(source);
  if (previous) {
    source = combine(previous, source);
    if (!githubConfig) githubConfig = undefined;
  }
  // Бюджет на содержимое дерева: что осталось от лимита проекта без старого дерева.
  const sizeWithoutTree = calculateProjectSize({
    ...project,
    projectTreeSource: undefined,
  });
  const materializedNodes = await materializeFiles(
    source.nodes,
    PROJECT_SIZE_LIMIT - sizeWithoutTree,
  );

  // Сравниваем именно снимок, который попадёт в проект, включая файлы
  // из FileSystemFileHandle. Дата и размер не гарантируют равенства.
  if (
    previous &&
    (getTargetProject().projectTreeSource !== previous ||
      !(await confirmSourceUpdate(
        previous,
        materializedNodes ?? stripFileRefs(source.nodes),
        incomingKey,
      )) ||
      getTargetProject().projectTreeSource !== previous)
  )
    return false;

  const withTree = (project: Project, nodes: TreeNode[]): Project => ({
    ...project,
    ...(githubConfig !== undefined
      ? { githubConfig: githubConfig ?? undefined }
      : {}),
    projectTreeSource: {
      sourceId: source.sourceId ?? crypto.randomUUID(),
      rootName: source.rootName,
      nodes,
      fileCount: source.fileCount,
    },
    updatedAt: nowIso(),
  });

  await flushPendingEditorSave();
  let updated = withTree(getTargetProject(), materializedNodes ?? source.nodes);
  let sizeCheck = materializedNodes && checkProjectSize(updated);

  if (!sizeCheck?.ok) {
    const structure = stripFileRefs(source.nodes);
    if (!checkProjectSize(withTree(getTargetProject(), structure)).ok) {
      throw new Error(translate("limits.treeTooBig"));
    }
    const confirmed = await decide().saveTreeStructureOnly({
      limit: megabytes(PROJECT_SIZE_LIMIT),
    });
    if (!confirmed) return false;

    await flushPendingEditorSave();
    updated = withTree(getTargetProject(), structure);
    sizeCheck = checkProjectSize(updated);
    if (!sizeCheck.ok) {
      throw new Error(translate("limits.treeTooBig"));
    }
  }

  if (previous && getTargetProject().projectTreeSource !== previous)
    return false;
  updated.totalSize = sizeCheck.size;
  await saveProject(updated, { tree: true });
  if (get(activeProject)?.id === projectId) {
    if (interactive && project.projectTreeSource) {
      const old = new Map(
        leaves(project.projectTreeSource.nodes).map((n) => [n.path, n.fileRef]),
      );
      for (const file of updated.files)
        for (const [path, rule] of Object.entries(file.context?.rules ?? {})) {
          const ref = old.get(path);
          if (
            rule.mode === "range" &&
            ref instanceof File &&
            !previousSources.has(rule)
          )
            previousSources.set(rule, ref);
        }
    }
    activeProject.set(updated);
    previewFileFromTree.set(null);
  }
  return true;
}

export async function clearProjectTreeSource(): Promise<void> {
  const updated = await updateProject(
    (project) => ({
      ...project,
      favorites: [],
      projectTreeSource: undefined,
      files: project.files.map((file) =>
        file.context?.map
          ? { ...file, context: { ...file.context, map: undefined } }
          : file,
      ),
    }),
    { tree: true },
  );
  if (updated) {
    clearRepoAccess(updated.id);
    previewFileFromTree.set(null);
  }
}

export async function restoreGithubTree(): Promise<boolean> {
  const project = get(activeProject);
  if (!project?.githubConfig) return false;

  const nodes = await fetchGithubTree(project.githubConfig);
  return setProjectTreeSource(
    {
      rootName: project.githubConfig.repo,
      nodes,
      fileCount: calculateStats(nodes).totalFiles,
    },
    { projectId: project.id },
  );
}

/**
 * Обновляет дерево проекта, перечитывая его из GitHub.
 * Работает только если текущее дерево построено из GitHub
 * (определяется по githubRef в узлах, а не по проекту в целом) —
 * локальное дерево никогда не будет перезаписано.
 * Возвращает false, если обновлять нечего.
 */
export async function refreshProjectTree(): Promise<boolean> {
  await flushPendingEditorSave();
  const project = get(activeProject);
  if (!project) return false;

  const nodes = get(projectTreeNodes);
  const groups = [
    nodes.filter((n) => !n.sourceKey),
    ...nodes.filter((n) => n.sourceKey).map((n) => n.children),
  ];
  let refreshed = false;
  for (const group of groups) {
    const config = getTreeGithubConfig(group);
    if (!config) continue;
    if (get(activeProject)?.id !== project.id) break;
    const freshNodes = await fetchGithubTree({
      ...config,
      token: resolveGithubToken(config),
    });
    const saved = await setProjectTreeSource(
      {
        rootName: config.repo,
        nodes: freshNodes,
        fileCount: calculateStats(freshNodes).totalFiles,
      },
      { projectId: project.id, interactive: true },
    );
    refreshed ||= saved;
  }
  return refreshed;
}

export async function setGithubConfig(config: GithubRepoConfig): Promise<void> {
  await updateProject((project) => ({ ...project, githubConfig: config }));
}

export async function clearGithubConfig(): Promise<void> {
  const id = get(activeProject)?.id;
  if (id) clearRepoAccess(id);
  await updateProject((project) => ({ ...project, githubConfig: undefined }));
}

/** Сохраняет настройки фильтра выбора файлов дерева (этап 10.6). */
export async function setTreeFilter(filter: TreeFilterSettings): Promise<void> {
  await updateProject((project) => ({ ...project, treeFilter: filter }));
}

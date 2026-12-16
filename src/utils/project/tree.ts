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
} from "../github";
import { activeProject, projectTreeNodes } from "../../stores";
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
  resetTreeSelection,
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

export async function setProjectTreeSource(
  source: ProjectTreeSource,
  {
    projectId = get(activeProject)?.id,
    githubConfig,
  }: { projectId?: string; githubConfig?: GithubRepoConfig | null } = {},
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

  // Бюджет на содержимое дерева: что осталось от лимита проекта без старого дерева.
  const sizeWithoutTree = calculateProjectSize({
    ...project,
    projectTreeSource: undefined,
  });
  const materializedNodes = await materializeFiles(
    source.nodes,
    PROJECT_SIZE_LIMIT - sizeWithoutTree,
  );

  const withTree = (project: Project, nodes: TreeNode[]): Project => ({
    ...project,
    ...(githubConfig !== undefined
      ? { githubConfig: githubConfig ?? undefined }
      : {}),
    projectTreeSource: {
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

  updated.totalSize = sizeCheck.size;
  await saveProject(updated, { tree: true });
  if (get(activeProject)?.id === projectId) {
    activeProject.set(updated);
    resetTreeSelection();
  }
  return true;
}

export async function clearProjectTreeSource(): Promise<void> {
  const updated = await updateProject(
    (project) => ({ ...project, projectTreeSource: undefined }),
    { tree: true },
  );
  if (updated) resetTreeSelection();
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

  const config = getTreeGithubConfig(get(projectTreeNodes));
  if (!config) return false; // дерево не из GitHub — обновлять нечего

  const freshNodes = await fetchGithubTree({
    ...config,
    token: resolveGithubToken(config),
  });
  return setProjectTreeSource(
    {
      rootName: config.repo,
      nodes: freshNodes,
      fileCount: calculateStats(freshNodes).totalFiles,
    },
    { projectId: project.id },
  );
}

export async function setGithubConfig(config: GithubRepoConfig): Promise<void> {
  await updateProject((project) => ({ ...project, githubConfig: config }));
}

export async function clearGithubConfig(): Promise<void> {
  await updateProject((project) => ({ ...project, githubConfig: undefined }));
}

/** Сохраняет настройки фильтра выбора файлов дерева (этап 10.6). */
export async function setTreeFilter(filter: TreeFilterSettings): Promise<void> {
  await updateProject((project) => ({ ...project, treeFilter: filter }));
}

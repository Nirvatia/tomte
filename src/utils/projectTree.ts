import type { AttachedFile } from "../types";

import {
  fetchGithubFileContent,
  type GithubRef,
  type GithubRepoConfig,
} from "./github";
import { logWarn } from "$lib/log";
import { translate } from "$lib/i18n";

export interface TreeNode {
  sourceKey?: string;
  remotePath?: string;
  revision?: string;
  bytes?: number;
  name: string;
  path: string;
  type: "file" | "directory";
  children: TreeNode[];
  fileRef?: File | FileSystemFileHandle;
  githubRef?: GithubRef;
}

// Текстовое представление дерева живёт в отдельном модуле без зависимостей,
// чтобы его могли использовать сторы (без циклического импорта).
export { treeToText, buildTreeString } from "./treeText";

export interface TreeStats {
  totalFiles: number;
  totalDirs: number;
  rootName: string;
}

const DEFAULT_IGNORE = [
  "node_modules",
  ".git",
  ".next",
  ".nuxt",
  "dist",
  "build",
  ".svelte-kit",
  ".turbo",
  ".cache",
  "__pycache__",
  ".venv",
  "venv",
  ".idea",
  ".vscode",
  "target",
  ".DS_Store",
  "coverage",
  ".nyc_output",
];

function shouldIgnoreEntry(
  name: string,
  isDirectory: boolean,
  ignore: readonly string[] | null,
): boolean {
  return (
    ignore !== null &&
    (ignore.includes(name) || (isDirectory && name.startsWith(".")))
  );
}

export async function readDirectoryRecursive(
  dirHandle: FileSystemDirectoryHandle,
  path: string = "",
  ignore: readonly string[] | null = DEFAULT_IGNORE,
): Promise<TreeNode[]> {
  const nodes: TreeNode[] = [];

  for await (const entry of dirHandle.values()) {
    if (shouldIgnoreEntry(entry.name, entry.kind === "directory", ignore))
      continue;

    const entryPath = path ? `${path}/${entry.name}` : entry.name;

    if (entry.kind === "directory") {
      const children = await readDirectoryRecursive(entry, entryPath, ignore);
      nodes.push({
        name: entry.name,
        path: entryPath,
        type: "directory",
        children,
      });
    } else {
      nodes.push({
        name: entry.name,
        path: entryPath,
        type: "file",
        children: [],
        fileRef: entry,
      });
    }
  }

  nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return nodes;
}

export function calculateStats(nodes: TreeNode[]): TreeStats {
  let totalFiles = 0;
  let totalDirs = 0;

  function traverse(items: TreeNode[]) {
    for (const item of items) {
      if (item.type === "file") totalFiles++;
      else {
        totalDirs++;
        traverse(item.children);
      }
    }
  }

  traverse(nodes);
  return { totalFiles, totalDirs, rootName: "" };
}

export async function readDirectoryViaInput(
  files: FileList,
  ignore: readonly string[] | null = DEFAULT_IGNORE,
): Promise<{ nodes: TreeNode[]; rootName: string }> {
  const root: TreeNode = {
    name: "root",
    path: "",
    type: "directory",
    children: [],
  };

  const fileArray = Array.from(files);
  if (fileArray.length === 0) return { nodes: [], rootName: "root" };

  const rootName = (fileArray[0].webkitRelativePath || fileArray[0].name).split(
    "/",
  )[0];
  root.name = rootName;
  const nodesByPath = new Map<string, TreeNode>();

  for (const file of fileArray) {
    const relativePath = file.webkitRelativePath || file.name;
    const parts = relativePath.split("/").slice(1);
    if (
      parts.some((part, index) =>
        shouldIgnoreEntry(part, index < parts.length - 1, ignore),
      )
    )
      continue;

    let parent = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const path = parent.path ? `${parent.path}/${part}` : part;
      const isFile = i === parts.length - 1;
      let child = nodesByPath.get(path);

      if (!child) {
        child = {
          name: part,
          path,
          type: isFile ? "file" : "directory",
          children: [],
          fileRef: isFile ? file : undefined,
        };
        nodesByPath.set(path, child);
        parent.children.push(child);
      }
      parent = child;
    }
  }

  function sortTree(items: TreeNode[]) {
    items.sort((a, b) => {
      if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    for (const item of items) {
      if (item.type === "directory") sortTree(item.children);
    }
  }

  sortTree(root.children);
  return { nodes: root.children, rootName };
}

export function hasFileSystemAccess(): boolean {
  if (typeof window === "undefined") return false;
  return "showDirectoryPicker" in window;
}

export async function getSelectedTreeFilesAsAttachments(
  nodes: TreeNode[],
  selectedPaths: string[],
): Promise<AttachedFile[]> {
  const selectedSet = new Set(selectedPaths);
  const fileNodes: TreeNode[] = [];

  function collect(items: TreeNode[]) {
    for (const item of items) {
      if (item.type === "file" && selectedSet.delete(item.path)) {
        fileNodes.push(item);
      } else if (item.type === "directory") {
        collect(item.children);
      }
    }
  }

  collect(nodes);
  if (selectedSet.size > 0) {
    throw new Error(
      translate("export.fileUnavailable", {
        path: selectedSet.values().next().value!,
      }),
    );
  }

  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  async function read(node: TreeNode): Promise<AttachedFile> {
    let content: string;
    let size: number;
    if (node.fileRef) {
      let bytes: ArrayBuffer;
      try {
        const file =
          node.fileRef instanceof File
            ? node.fileRef
            : await node.fileRef.getFile();
        bytes = await file.arrayBuffer();
        size = file.size;
      } catch (cause) {
        throw new Error(
          translate("export.fileUnavailable", { path: node.path }),
          { cause },
        );
      }
      try {
        content = decoder.decode(bytes);
        if (content.includes("\0")) throw new Error("NUL in text");
      } catch (cause) {
        throw new Error(translate("export.fileNotText", { path: node.path }), {
          cause,
        });
      }
    } else if (node.githubRef) {
      try {
        ({ content, size } = await fetchGithubFileContent(node));
      } catch (cause) {
        throw new Error(
          translate("export.fileUnavailable", { path: node.path }),
          { cause },
        );
      }
    } else {
      throw new Error(translate("export.fileUnavailable", { path: node.path }));
    }

    return { id: node.path, name: node.path, size, type: "text", content };
  }

  const results: AttachedFile[] = [];
  const batchSize = 16;
  for (let index = 0; index < fileNodes.length; index += batchSize) {
    results.push(
      ...(await Promise.all(
        fileNodes.slice(index, index + batchSize).map(read),
      )),
    );
  }
  return results;
}

/**
 * Содержимое файла дерева: из fileRef (папка) или через GitHub API.
 * null, если прочитать не удалось (файл без источника или сеть сбоила).
 */
export async function readTreeFileContent(
  node: TreeNode,
): Promise<string | null> {
  try {
    if (node.fileRef instanceof File) return await node.fileRef.text();
    if (node.fileRef) {
      const file = await (node.fileRef as FileSystemFileHandle).getFile();
      return await file.text();
    }
    if (node.githubRef) {
      const githubFile = await fetchGithubFileContent(node);
      return githubFile.content;
    }
  } catch (error) {
    logWarn(`Could not read ${node.path}`, error);
  }
  return null;
}

/**
 * Возвращает GitHub-конфиг, с которым было построено дерево,
 * если дерево действительно из GitHub (у узлов есть githubRef).
 * Для локального или пустого дерева вернёт undefined.
 */
export function getTreeGithubConfig(
  nodes: TreeNode[],
): GithubRepoConfig | undefined {
  for (const node of nodes) {
    if (node.githubRef) {
      const { owner, repo, branch } = node.githubRef;
      return { owner, repo, branch };
    }
    if (node.children.length > 0) {
      const found = getTreeGithubConfig(node.children);
      if (found) return found;
    }
  }
  return undefined;
}

/**
 * Фильтр дерева для поиска: файл подходит по имени или пути, папка — по имени
 * (тогда показывается целиком). Родительские папки совпавших файлов остаются,
 * чтобы было видно, где файл лежит. Регистр не важен.
 */
export function filterTree(
  nodes: TreeNode[],
  query: string,
): { nodes: TreeNode[]; matches: number } {
  const q = query.trim().toLowerCase();
  if (!q) return { nodes, matches: 0 };
  let matches = 0;

  const countFiles = (items: TreeNode[]): number =>
    items.reduce(
      (sum, n) => sum + (n.type === "file" ? 1 : countFiles(n.children)),
      0,
    );

  function walk(items: TreeNode[]): TreeNode[] {
    const result: TreeNode[] = [];
    for (const node of items) {
      if (node.type === "file") {
        if (
          node.name.toLowerCase().includes(q) ||
          node.path.toLowerCase().includes(q)
        ) {
          matches += 1;
          result.push(node);
        }
        continue;
      }
      if (node.name.toLowerCase().includes(q)) {
        matches += countFiles(node.children);
        result.push(node);
        continue;
      }
      const children = walk(node.children);
      if (children.length > 0) result.push({ ...node, children });
    }
    return result;
  }

  return { nodes: walk(nodes), matches };
}

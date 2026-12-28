import { translate } from "$lib/i18n";
import { diffLines } from "diff";

/**
 * Этап 10.5. Запись экстрактора на диск через File System Access API.
 * Запись идёт в выбранную пользователем папку (режим readwrite);
 * перед записью показываем план: что новое, что изменилось и насколько.
 */

export interface WritePlanItem {
  before: string | null;
  path: string;
  content: string;
  status: "new" | "changed" | "same" | "conflict";
  reason?: string;
  added: number;
  removed: number;
}

export interface PlanInput {
  name: string;
  code: string;
}

export function isFolderWriteSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.showDirectoryPicker === "function"
  );
}

/** Просит папку на запись. null, если пользователь отменил выбор. */
export async function pickWritableFolder(): Promise<FileSystemDirectoryHandle | null> {
  if (!window.showDirectoryPicker) return null;
  try {
    return await window.showDirectoryPicker({ mode: "readwrite" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return null;
    }
    throw error;
  }
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+/, "");
}

/** Содержимое файла в папке. null, если файла нет или прочитать не удалось. */
export async function readFolderFile(
  dir: FileSystemDirectoryHandle,
  path: string,
): Promise<string | null> {
  const parts = normalizePath(path).split("/").filter(Boolean);
  if (parts.length === 0) return null;
  let current: FileSystemDirectoryHandle = dir;
  try {
    for (let i = 0; i < parts.length - 1; i++) {
      current = await current.getDirectoryHandle(parts[i]);
    }
    const handle = await current.getFileHandle(parts[parts.length - 1]);
    return await (await handle.getFile()).text();
  } catch {
    return null;
  }
}

interface WriteBlock {
  before: string;
  after: string;
  added: number;
  removed: number;
  selected: boolean;
}

export interface ComparedFile extends WritePlanItem {
  blocks: WriteBlock[];
  duplicate?: boolean;
}

function lineCount(text: string) {
  return text === ""
    ? 0
    : text.split("\n").length - Number(text.endsWith("\n"));
}

// Смежные удаления и вставки составляют одну замену. Сами разделители
// строк остаются частью текста, включая CRLF и последний перевод строки.
function compareBlocks(before: string, after: string): WriteBlock[] {
  const parts = diffLines(before, after, { maxEditLength: 2000 });
  if (!parts)
    return [
      {
        before,
        after,
        added: lineCount(after),
        removed: lineCount(before),
        selected: true,
      },
    ];
  const blocks: WriteBlock[] = [];
  for (const part of parts) {
    if (!part.added && !part.removed) {
      blocks.push({
        before: part.value,
        after: part.value,
        added: 0,
        removed: 0,
        selected: false,
      });
      continue;
    }
    let block = blocks.at(-1);
    if (!block || block.before === block.after) {
      block = { before: "", after: "", added: 0, removed: 0, selected: true };
      blocks.push(block);
    }
    if (part.removed) {
      block.before += part.value;
      block.removed += part.count;
    } else {
      block.after += part.value;
      block.added += part.count;
    }
  }
  return blocks;
}

export function prepareWrite(file: ComparedFile): WritePlanItem | null {
  const { blocks, ...item } = file;
  if (item.status !== "changed" && item.status !== "new") return null;
  let added = 0,
    removed = 0;
  const content = blocks
    .map((block) => {
      if (!block.selected) return block.before;
      added += block.added;
      removed += block.removed;
      return block.after;
    })
    .join("");
  if (content === item.before || (item.before === null && !content.trim()))
    return null;
  return { ...item, content, added, removed };
}

export function fileAccessError(error: unknown) {
  if (
    error instanceof Error &&
    (error.name === "NotAllowedError" || error.name === "SecurityError")
  )
    return translate("extractor.applyAccessDenied");
  return error instanceof Error ? error.message : String(error);
}

/** Сверяет извлечённые файлы с папкой один раз для сводки и построчного выбора. */
export async function planFolderWrite(
  dir: FileSystemDirectoryHandle,
  files: PlanInput[],
): Promise<ComparedFile[]> {
  const plan: ComparedFile[] = [];
  const paths = new Map<string, string>();
  const duplicates = new Set<string>();
  for (const file of files) {
    const path = normalizePath(file.name);
    if (paths.has(path)) duplicates.add(path);
    paths.set(path, file.code);
  }
  for (const [path, content] of paths) {
    const item: ComparedFile = {
      path,
      content,
      status: "conflict",
      before: null,
      added: 0,
      removed: 0,
      blocks: [],
    };
    plan.push(item);
    if (content.includes("\0")) {
      item.reason = translate("extractor.applyBinary");
      continue;
    }
    if (duplicates.has(path)) {
      item.duplicate = true;
      item.reason = translate("extractor.applyDuplicate");
      continue;
    }
    try {
      item.before = await checkedRead(dir, path);
    } catch (error) {
      item.reason = fileAccessError(error);
      continue;
    }
    item.status =
      item.before === null
        ? "new"
        : item.before === content
          ? "same"
          : "changed";
    if (item.status === "same" || (item.status === "new" && !content.trim()))
      continue;
    item.blocks = compareBlocks(item.before ?? "", content);
    for (const block of item.blocks) {
      item.added += block.added;
      item.removed += block.removed;
    }
  }
  return plan;
}

/** Пишет файл в папку, создавая недостающие каталоги по пути. */
export async function writeFolderFile(
  dir: FileSystemDirectoryHandle,
  path: string,
  content: string,
): Promise<void> {
  const [file] = await planFolderWrite(dir, [{ name: path, code: content }]);
  await guardedWrite(dir, file);
}

async function writeContent(handle: FileSystemFileHandle, content: string) {
  const writable = await handle.createWritable();
  try {
    await writable.write(content);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}

function safeParts(path: string) {
  const parts = normalizePath(path).split("/");
  if (parts.some((p) => !p || p === ".." || p === "." || p.includes(":")))
    throw Error(path);
  return parts;
}
async function checkedRead(dir: FileSystemDirectoryHandle, path: string) {
  const parts = safeParts(path),
    name = parts.pop()!;
  try {
    for (const p of parts) dir = await dir.getDirectoryHandle(p);
    const file = await (await dir.getFileHandle(name)).getFile();
    const bytes = await file.arrayBuffer();
    const text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
    if (text.includes("\0")) throw Error(translate("extractor.applyBinary"));
    return text;
  } catch (e) {
    if (e instanceof Error && e.name === "NotFoundError") return null;
    throw e;
  }
}

export async function guardedWrite(
  dir: FileSystemDirectoryHandle,
  item: WritePlanItem,
  rollback = false,
  { allowClear = false } = {},
) {
  if (item.status === "conflict") throw Error(item.reason ?? item.path);
  if (item.before === item.content) return;
  if (
    !rollback &&
    !item.content.trim() &&
    (item.before === null || !allowClear)
  )
    throw Error(translate("extractor.applyEmptyBlocked"));
  const expected = rollback ? item.content : item.before;
  const changed = () => Error(translate("extractor.applyChangedOnDisk"));
  if ((await checkedRead(dir, item.path)) !== expected) throw changed();
  const parts = safeParts(item.path),
    name = parts.pop()!;
  const create = expected === null;
  for (const part of parts)
    dir = await dir.getDirectoryHandle(part, { create });
  if (rollback && item.before === null) {
    await dir.removeEntry(name);
    return;
  }
  const handle = await dir.getFileHandle(name, { create });
  const content = rollback ? item.before! : item.content;
  if (!create) return writeContent(handle, content);

  // getFileHandle сразу создаёт пустой файл. При сбое убираем только
  // оставшийся пустой файл, не затрагивая появившиеся чужие данные.
  try {
    if ((await handle.getFile()).size !== 0) throw changed();
    await writeContent(handle, content);
  } catch (error) {
    try {
      const current = await dir.getFileHandle(name);
      if (
        (await current.isSameEntry(handle)) &&
        (await current.getFile()).size === 0
      )
        await dir.removeEntry(name);
    } catch (cleanupError) {
      if (!(
        cleanupError instanceof Error && cleanupError.name === "NotFoundError"
      ))
        throw Error(
          fileAccessError(error) +
            " · " +
            translate("extractor.applyCheckFile"),
        );
    }
    throw error;
  }
}

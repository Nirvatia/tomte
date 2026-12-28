/**
 * Вложения проекта.
 * Часть projectActions (этап 15.1); снаружи импортируется через него.
 */
import { translate } from "$lib/i18n";
import { get } from "svelte/store";
import type { AttachedFile, Project } from "../../types";
import { activeProject, selectedFileIds } from "../../stores";
import { getPlaceholderPrefix, getPlaceholderIndex } from "../files";
import { decide } from "./decisions";
import {
  checkProjectSize,
  saveProject,
  calculateProjectSize,
} from "../projectDb";
import {
  flushPendingEditorSave,
  insertAt,
  megabytes,
  nowIso,
  updateProject,
  updateProjectById,
} from "./core";

// ════════════════════════════════════════════
// Вложения
// ════════════════════════════════════════════

/** Вложение без содержимого: только имя, размер и тип. */
function toMetadataOnly(file: AttachedFile): AttachedFile {
  const { content: _content, dataUrl: _url, ...meta } = file;
  return meta;
}

// Assign permanent numbers. Older projects use their original positions
// until the first removal. Never reuse the number of a removed attachment.
function counters(project: Project) {
  const max = { FILE: 0, IMAGE: 0, ...project.attachmentCounters };
  const counts = { FILE: 0, IMAGE: 0 };
  for (const file of project.attachments) {
    const key = getPlaceholderPrefix(file);
    counts[key]++;
    max[key] = Math.max(max[key], file.refNumber ?? counts[key]);
  }
  return max;
}

// Do not expose provisional numbers to the editor or attachment picker.
// Preserve any unrelated edits made while IndexedDB was committing.
async function commitAdded(
  before: Project,
  next: Project,
  put: AttachedFile[],
) {
  await saveProject(next, { attachments: { put } });
  const current = get(activeProject);
  if (!current || current.id !== before.id) return;
  if (current === before) {
    activeProject.set(next);
    return;
  }
  const ids = new Set(put.map((f) => f.id));
  const merged = {
    ...current,
    attachmentCounters: next.attachmentCounters,
    attachments: [
      ...current.attachments,
      ...next.attachments.filter((f) => ids.has(f.id)),
    ],
  };
  merged.totalSize = calculateProjectSize(merged);
  activeProject.set(merged);
}

export async function addAttachmentsToProject(
  files: AttachedFile[],
): Promise<void> {
  await flushPendingEditorSave();
  const project = get(activeProject);
  if (!project || files.length === 0) return;

  const attachmentCounters = counters(project);
  files = files.map((file) => ({
    ...file,
    refNumber: ++attachmentCounters[getPlaceholderPrefix(file)],
  }));
  const updatedAt = nowIso();
  const full: Project = {
    ...project,
    attachmentCounters,
    attachments: [...project.attachments, ...files],
    updatedAt,
  };

  const sizeCheck = checkProjectSize(full);
  if (sizeCheck.ok) {
    full.totalSize = sizeCheck.size;
    await commitAdded(project, full, files);
    return;
  }

  // Не влезает: предлагаем добавить новые файлы без содержимого.
  const liteNewFiles = files.map(toMetadataOnly);
  const lite: Project = {
    ...project,
    attachmentCounters,
    attachments: [...project.attachments, ...liteNewFiles],
    updatedAt,
  };
  const liteSizeCheck = checkProjectSize(lite);

  const confirmed = await decide().addAttachmentsAsMetadata({
    size: megabytes(sizeCheck.size, 1),
    limit: megabytes(liteSizeCheck.limit),
  });

  if (get(activeProject) !== project)
    throw new Error(translate("editing.changed"));
  if (!confirmed) {
    throw new Error(translate("limits.notAdded"));
  }
  if (!liteSizeCheck.ok) {
    throw new Error(translate("limits.metadataTooBig"));
  }

  lite.totalSize = liteSizeCheck.size;
  await commitAdded(project, lite, liteNewFiles);
}

/** Удаляет вложения по id и снимает с них выбор. Возвращает, сколько удалено. */
async function removeAttachments(ids: Set<string>): Promise<number> {
  const result = { removed: 0 };
  const put: AttachedFile[] = [];
  await updateProject(
    (project) => {
      const attachments = project.attachments
        .filter((f) => !ids.has(f.id))
        .map((f) => {
          if (f.refNumber) return f;
          const upgraded = {
            ...f,
            refNumber: getPlaceholderIndex(f, project.attachments),
          };
          put.push(upgraded);
          return upgraded;
        });
      result.removed = project.attachments.length - attachments.length;
      return {
        ...project,
        files: project.files.map((f) =>
          f.context
            ? {
                ...f,
                context: {
                  ...f.context,
                  ids: f.context.ids.filter((i) => !ids.has(i)),
                },
              }
            : f,
        ),
        attachmentCounters: counters(project),
        attachments,
      };
    },
    { attachments: { delete: ids, put } },
  );

  selectedFileIds.update((current) => {
    const next = new Set(current);
    for (const id of ids) next.delete(id);
    return next;
  });
  return result.removed;
}

export async function removeAttachmentFromProject(
  fileId: string,
): Promise<void> {
  if (!get(activeProject)) return;
  await removeAttachments(new Set([fileId]));
}

/** Удаляет вложение и возвращает функцию отмены (null, если удалять нечего). */
export async function removeAttachmentWithUndo(
  fileId: string,
): Promise<(() => Promise<void>) | null> {
  const project = get(activeProject);
  const index = project?.attachments.findIndex((f) => f.id === fileId) ?? -1;
  if (!project || index < 0) return null;

  const original = project.attachments[index];
  const file = {
    ...original,
    refNumber: getPlaceholderIndex(original, project.attachments),
  };
  const selectedIn = new Set(
    project.files
      .filter((f) => f.context?.ids.includes(fileId))
      .map((f) => f.id),
  );
  const wasSelected = get(selectedFileIds).has(fileId);
  await removeAttachments(new Set([fileId]));

  return async () => {
    const isActive = await updateProjectById(
      project.id,
      (current) =>
        current.attachments.some((f) => f.id === file.id)
          ? null
          : {
              ...current,
              files: current.files.map((f) =>
                f.context && selectedIn.has(f.id)
                  ? {
                      ...f,
                      context: {
                        ...f.context,
                        ids: [...new Set([...f.context.ids, fileId])],
                      },
                    }
                  : f,
              ),
              attachments: insertAt(current.attachments, index, file),
            },
      { attachments: { put: [file] } },
    );
    if (isActive && wasSelected && !selectedIn.size) {
      selectedFileIds.update((ids) => new Set([...ids, file.id]));
    }
  };
}

export async function removeAttachmentsFromProject(
  fileIds: Set<string>,
): Promise<void> {
  if (!get(activeProject)) return;
  await removeAttachments(fileIds);
}

export async function removeSelectedAttachmentsFromProject(): Promise<number> {
  await flushPendingEditorSave();
  const project = get(activeProject);
  if (!project) return 0;

  const selected = get(selectedFileIds);
  const idsToDelete = new Set(
    project.attachments.filter((f) => selected.has(f.id)).map((f) => f.id),
  );

  if (idsToDelete.size === 0) {
    selectedFileIds.set(new Set());
    return 0;
  }
  return removeAttachments(idsToDelete);
}

export async function clearAttachmentsFromProject(): Promise<void> {
  const updated = await updateProject(
    (project) => ({
      ...project,
      attachmentCounters: counters(project),
      files: project.files.map((f) =>
        f.context ? { ...f, context: { ...f.context, ids: [] } } : f,
      ),
      attachments: [],
    }),
    { attachments: "all" },
  );
  if (updated) selectedFileIds.set(new Set());
}

export function pruneSelectedFileIds(): void {
  const project = get(activeProject);
  if (!project) {
    selectedFileIds.set(new Set());
    return;
  }
  selectedFileIds.update((currentIds) => {
    const validIds = new Set(
      project.attachments
        .filter((file) => currentIds.has(file.id))
        .map((file) => file.id),
    );
    return validIds.size === currentIds.size ? currentIds : validIds;
  });
}

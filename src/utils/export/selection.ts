import { get } from "svelte/store";
import {
  attachedFiles,
  projectTreeNodes,
  readyTreeFilters,
  selectedFileIds,
  selectedProjectFilePaths,
} from "../../stores";
import { labelAttachments } from "../files";
import { excludeFilteredPaths } from "../treeFilter";
import { getSelectedTreeFilesAsAttachments } from "../projectTree";
import { validateExportFileCount } from "./limits";
import type { ExportFormat, ExportFile } from "../../types";

/** Capture one selection before any asynchronous reads, preserving original attachment numbers. */
export async function collectExportFiles(
  format: ExportFormat,
): Promise<ExportFile[]> {
  // Метки считаем по всем вложениям: так [FILE_2] в тексте совпадёт
  // с подписью в экспорте, даже если отмечена только часть файлов.
  const ids = get(selectedFileIds);
  const files = get(attachedFiles);
  const selectedAttachments = labelAttachments(
    files.filter((f) => ids.has(f.id)),
    files,
  );
  const nodes = get(projectTreeNodes);
  const treePaths = excludeFilteredPaths(
    [...get(selectedProjectFilePaths)],
    (await readyTreeFilters()).excluded,
  );
  validateExportFileCount(
    format,
    selectedAttachments.length + treePaths.length,
  );
  const rawTreeFiles = await getSelectedTreeFilesAsAttachments(
    nodes,
    treePaths,
  );
  // У файлов дерева нет плейсхолдеров в тексте: подписываем их путём.
  const selectedTreeFiles = rawTreeFiles.map((f) => ({
    ...f,
    id: `tree_${f.id}`,
    label: null,
  }));
  return [...selectedAttachments, ...selectedTreeFiles];
}

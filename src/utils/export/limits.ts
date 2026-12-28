import { translate } from "$lib/i18n";
import type { AttachedFile, ExportFormat } from "../../types";

/** Экспорт упёрся в лимит: ожидаемая ситуация, а не сбой. */
export class ExportLimitError extends Error {
  name = "ExportLimitError";
}

const LIMITS = {
  pdf: { maxFiles: 20, maxChars: 300000 },
  docx: { maxFiles: 20, maxChars: 300000 },
  "docx-gost": { maxFiles: 20, maxChars: 300000 },
  png: { maxFiles: 10, maxChars: 150000 },
};

export function validateExportFileCount(
  format: ExportFormat,
  fileCount: number,
): void {
  if (format === "md") return;

  const limits = LIMITS[format as keyof typeof LIMITS];
  if (!limits) return;

  if (fileCount > limits.maxFiles) {
    throw new ExportLimitError(
      translate("export.limits.tooManyFiles", {
        format: format.toUpperCase(),
        max: limits.maxFiles,
      }),
    );
  }
}

export function validateExportLimits(
  format: ExportFormat,
  files: AttachedFile[],
  editorHtml = "",
): void {
  validateExportFileCount(format, files.length);
  if (format === "md") return;
  const limits = LIMITS[format];
  if (!limits) return;

  const totalChars = files.reduce(
    (sum, file) => sum + (file.content?.length || 0),
    editorHtml
      ? (new DOMParser().parseFromString(editorHtml, "text/html").body
          .textContent?.length ?? 0)
      : 0,
  );
  const imageBytes = files.reduce(
    (sum, file) => sum + (file.dataUrl?.length ?? 0) * 0.75,
    0,
  );
  const pixels = files.reduce(
    (sum, file) => sum + (file.width ?? 0) * (file.height ?? 0),
    0,
  );
  if (imageBytes > 32 * 1024 * 1024 || pixels > 64000000)
    throw new ExportLimitError(translate("editing.largeImage"));

  if (totalChars > limits.maxChars) {
    const sizeInKb = (totalChars / 1024).toFixed(1);
    throw new ExportLimitError(
      translate("export.limits.tooMuchText", {
        format: format.toUpperCase(),
        size: sizeInKb,
        max: (limits.maxChars / 1024).toFixed(0),
      }),
    );
  }
}

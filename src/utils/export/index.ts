import { translate } from "$lib/i18n";
import type { ExportFile, ExportFormat } from "../../types";

import { exportToDOCX } from "./docx";
import { exportToMD } from "./md";
import { exportToPDF } from "./pdf";
import { exportToPNG } from "./png";
import { validateExportLimits } from "./limits";
import { logError } from "$lib/log";

export interface ExportOptions {
  openInNewTab?: boolean;
  markdown?: string;
}

export async function exportFile(
  format: ExportFormat,
  editorHtml: string,
  files: ExportFile[],
  fileName: string,
  options: ExportOptions = {},
): Promise<void> {
  try {
    validateExportLimits(format, files, editorHtml);
    for (const file of files) {
      const available =
        file.type === "text"
          ? file.content !== undefined
          : file.type === "image" && Boolean(file.dataUrl);
      if (!available) {
        throw new Error(
          translate("export.fileUnavailable", { path: file.name }),
        );
      }
    }

    switch (format) {
      case "md":
        if (options.markdown !== undefined)
          await exportToMD(editorHtml, files, fileName, options.markdown);
        else await exportToMD(editorHtml, files, fileName);
        break;
      case "pdf":
        await exportToPDF(editorHtml, files, fileName, options);
        break;
      case "docx":
        await exportToDOCX(editorHtml, files, fileName);
        break;
      case "docx-gost":
        await exportToDOCX(editorHtml, files, fileName, "gost");
        break;
      case "png":
        await exportToPNG(editorHtml, files, fileName);
        break;
      default:
        throw new Error(translate("export.unsupported", { format }));
    }
  } catch (error) {
    logError("Global Export Error", error);
    throw error;
  }
}

export { exportToDOCX } from "./docx";
export { exportToMD } from "./md";
export { exportToPDF } from "./pdf";
export { exportToPNG } from "./png";

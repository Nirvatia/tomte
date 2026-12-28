import { translate } from "$lib/i18n";
import { domToPng } from "modern-screenshot";

import type { ExportFile } from "../../types";

import { sanitizeFileName } from "../index";
import { downloadBlob } from "./common";
import { buildPreviewHtml } from "../preview";

import {
  createExportContainer,
  removeContainer,
  waitForImages,
} from "./common";
import { logError } from "$lib/log";

export async function exportToPNG(
  editorHtml: string,
  files: ExportFile[],
  fileName: string,
): Promise<void> {
  const { html } = buildPreviewHtml(editorHtml, files);
  const container = createExportContainer(html);

  try {
    await waitForImages(container);
    await new Promise((resolve) => setTimeout(resolve, 150));

    const height = container.scrollHeight;
    const scale = Math.min(
      2,
      16000 / Math.max(height, 1),
      Math.sqrt(24000000 / (800 * Math.max(height, 1))),
    );
    if (scale < 1) throw new Error(translate("editing.largeImage"));
    const dataUrl = await domToPng(container, {
      scale,
      backgroundColor: "#ffffff",
      width: 800,
    });

    const response = await fetch(dataUrl);
    const blob = await response.blob();
    downloadBlob(blob, `${sanitizeFileName(fileName)}.png`);
  } catch (error) {
    logError("PNG Export Error", error);
    throw new Error(
      translate("export.failed", {
        format: "PNG",
        reason:
          error instanceof Error
            ? error.message
            : translate("common.unknownError"),
      }),
    );
  } finally {
    removeContainer(container);
  }
}

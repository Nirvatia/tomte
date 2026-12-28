import type { Content, TableCell, Style } from "pdfmake/interfaces";
import { translate } from "$lib/i18n";
import type { ExportFile } from "../../types";
import { sanitizeFileName } from "../index";
import { buildPreviewHtml } from "../preview";
import { tableGrid, downloadBlob } from "./common";
import type { ExportOptions } from "./index";
import { logError } from "$lib/log";

function inline(node: Node): Content {
  if (node.nodeType === 3) return node.textContent ?? "";
  const el = node as HTMLElement;
  if (el.tagName === "BR") return "\n";
  const style: Style = {};
  switch (el.tagName) {
    case "B":
    case "STRONG":
      style.bold = true;
      break;
    case "EM":
    case "I":
      style.italics = true;
      break;
    case "S":
    case "DEL":
      style.decoration = "lineThrough";
      break;
    case "MARK":
      style.background = "#fff1ba";
      break;
    case "CODE":
      style.background = "#eff3f6";
      break;
    case "U":
    case "A":
      style.decoration = "underline";
      break;
  }
  if (el.style?.fontSize.endsWith("rem"))
    style.fontSize = parseFloat(el.style.fontSize) * 11;
  const href = el.getAttribute?.("href");
  return {
    text: Array.from(node.childNodes, inline),
    ...style,
    ...(href && /^https?:\/\//i.test(href)
      ? { link: href, color: "#156d72" }
      : {}),
  };
}

function blocks(el: Element): Content[] {
  return Array.from(el.childNodes)
    .filter((n) => n.nodeType === 1 || n.textContent?.trim())
    .map(block);
}

function block(node: Node): Content {
  if (node.nodeType !== 1) return node.textContent ?? "";
  const el = node as HTMLElement;
  switch (el.tagName) {
    case "TABLE": {
      const table = el as HTMLTableElement;
      const { grid, widths } = tableGrid(table);
      if (!widths.length) return "";
      const body: TableCell[][] = grid.map((row) =>
        Array.from({ length: widths.length }, (_, i): TableCell => {
          const cell = row[i];
          if (!cell) return {};
          const header = cell.tagName === "TH";
          return {
            stack: blocks(cell),
            colSpan: cell.colSpan,
            rowSpan: cell.rowSpan,
            bold: header,
            fillColor: header ? "#ecf3f5" : undefined,
            margin: [3, 3, 3, 2],
          };
        }),
      );
      return {
        table: {
          body,
          widths: widths.map((w) => w + "%"),
          headerRows:
            grid.length > 1 && grid[0].every((c) => !c || c.tagName === "TH")
              ? 1
              : 0,
        },
        layout: {
          hLineWidth: () => 0.5,
          vLineWidth: () => 0.5,
          hLineColor: () => "#b4c4ce",
          vLineColor: () => "#b4c4ce",
        },
        margin: [0, 5, 0, 10],
      };
    }
    case "UL":
    case "OL": {
      const items = Array.from(el.children, (li) => ({ stack: blocks(li) }));
      return el.tagName === "UL"
        ? { ul: items, margin: [0, 0, 0, 5] }
        : {
            ol: items,
            start: Number(el.getAttribute("start") ?? 1),
            margin: [0, 0, 0, 5],
          };
    }
    case "H1":
    case "H2":
    case "H3":
      return {
        text: inline(el),
        fontSize: el.tagName === "H1" ? 21 : el.tagName === "H2" ? 17 : 14,
        bold: true,
        margin: [0, 9, 0, 6],
      };
    case "BLOCKQUOTE":
      return {
        stack: blocks(el),
        italics: true,
        color: "#435666",
        margin: [16, 4, 0, 6],
      };
    case "PRE":
      return {
        text: el.textContent ?? "",
        fontSize: 9,
        preserveLeadingSpaces: true,
        margin: [0, 5, 0, 9],
      };
    case "HR":
      return {
        canvas: [
          {
            type: "line",
            x1: 0,
            y1: 1,
            x2: 490,
            y2: 1,
            lineWidth: 0.6,
            lineColor: "#b4c4ce",
          },
        ],
        margin: [0, 5, 0, 8],
      };
    case "DIV":
    case "SECTION":
    case "FIGURE":
      return { stack: blocks(el) };
    case "IMG": {
      const src = el.getAttribute("src") ?? "";
      if (!/^data:image\/(jpeg|png);base64,/i.test(src))
        return el.getAttribute("alt") || translate("export.docx.image");
      return { image: src, fit: [480, 620], margin: [0, 6, 0, 8] };
    }
    case "P": {
      const alignment = el.style.textAlign;
      return {
        text: el.textContent ? inline(el) : " ",
        margin: [0, 0, 0, 4],
        alignment:
          alignment === "center" || alignment === "right" ? alignment : "left",
      };
    }
    default:
      return inline(el);
  }
}

export async function exportToPDF(
  editorHtml: string,
  files: ExportFile[],
  fileName: string,
  options: ExportOptions = {},
): Promise<void> {
  try {
    // Load the engine and embedded Cyrillic fonts only on demand. No remote fonts.
    const [{ default: pdf }, { default: fonts }] = await Promise.all([
      import("pdfmake/build/pdfmake"),
      import("pdfmake/build/vfs_fonts"),
    ]);
    pdf.addVirtualFileSystem(fonts);
    pdf.setUrlAccessPolicy(() => false);
    const { html } = buildPreviewHtml(editorHtml, files);
    const doc = new DOMParser().parseFromString(html, "text/html");
    for (const image of Array.from(doc.images)) {
      const src = image.getAttribute("src") ?? "";
      if (
        !src.startsWith("data:image/") ||
        /^data:image\/(jpeg|png);base64,/i.test(src)
      )
        continue;
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement("canvas");
      const scale = Math.min(
        1,
        1800 / Math.max(img.naturalWidth, img.naturalHeight),
      );
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas
        .getContext("2d")!
        .drawImage(img, 0, 0, canvas.width, canvas.height);
      image.src = canvas.toDataURL("image/png");
    }
    const blob = await pdf
      .createPdf({
        pageSize: "A4",
        pageMargins: [44, 42, 44, 48],
        info: { title: fileName, creator: "Tomte" },
        defaultStyle: {
          font: "Roboto",
          fontSize: 11,
          lineHeight: 1.28,
          color: "#17283a",
        },
        footer: (n) => ({
          text: String(n),
          alignment: "right",
          fontSize: 9,
          color: "#607383",
          margin: [0, 8, 44, 0],
        }),
        content: blocks(doc.body),
      })
      .getBlob();
    if (options.openInNewTab) {
      const url = URL.createObjectURL(blob);
      const tab = window.open(url, "_blank");
      if (!tab) window.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } else downloadBlob(blob, sanitizeFileName(fileName) + ".pdf");
  } catch (error) {
    logError("PDF Export Error", error);
    throw new Error(
      translate("export.failed", {
        format: "PDF",
        reason:
          error instanceof Error
            ? error.message
            : translate("common.unknownError"),
      }),
    );
  }
}

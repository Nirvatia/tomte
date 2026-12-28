import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import type { ExportFile } from "../../types";
import { sanitizeFileName } from "../index";
import { resolveExportLabel } from "../files";
import { translate } from "$lib/i18n";
import { downloadBlob } from "./common";

const turndownService = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
  emDelimiter: "*",
  strongDelimiter: "**",
});

turndownService.use(gfm);
turndownService.addRule("tablePipes", {
  filter: ["th", "td"],
  replacement: (content, node) =>
    (node.previousSibling ? "" : "|") +
    " " +
    content.replace(/\|/g, "\\|") +
    " |",
});

turndownService.addRule("strikethrough", {
  // <strike> устарел и не входит в HTMLElementTagNameMap, поэтому фильтр функцией.
  filter: (node) => ["DEL", "S", "STRIKE"].includes(node.nodeName),
  replacement: (content) => `~~${content}~~`,
});

turndownService.addRule("mark", {
  filter: "mark",
  replacement: (content) => `==${content}==`,
});

turndownService.addRule("lineBreak", {
  filter: "br",
  replacement: () => "  \n",
});

function prepareHtmlForMarkdown(html: string): string {
  if (!html || !html.trim()) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");

  const BLOCK_TAGS = [
    "P",
    "DIV",
    "BLOCKQUOTE",
    "PRE",
    "UL",
    "OL",
    "TABLE",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "HR",
  ];

  doc.querySelectorAll("li > p").forEach((p) => {
    const parent = p.parentElement;
    if (!parent) return;

    const hasOtherBlocks = Array.from(parent.children).some(
      (child) => child !== p && BLOCK_TAGS.includes(child.tagName),
    );

    if (!hasOtherBlocks) {
      while (p.firstChild) {
        parent.insertBefore(p.firstChild, p);
      }
      parent.removeChild(p);
    }
  });

  // GFM needs a single header row. Preserve complex tables as HTML instead
  // of flattening merged cells or multi-paragraph content.
  doc.querySelectorAll("table").forEach((table) => {
    const first = table.rows[0];
    if (!first || !Array.from(first.cells).every((c) => c.tagName === "TH"))
      return;
    const cells = Array.from(table.querySelectorAll("th,td"));
    if (
      cells.some(
        (c) =>
          c.querySelector("table,pre,ol,ul,br") ||
          c.querySelectorAll("p").length > 1 ||
          Number(c.getAttribute("colspan")) > 1 ||
          Number(c.getAttribute("rowspan")) > 1,
      )
    )
      return;
    table.querySelector("colgroup")?.remove();
    table.createTHead().append(first);
    for (const c of cells) {
      const p = c.querySelector("p");
      if (p) p.replaceWith(...p.childNodes);
    }
  });
  return doc.body.innerHTML;
}

function tightenLists(markdown: string): string {
  const lines = markdown.split("\n");
  const result: string[] = [];
  const listItemRe = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/;
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (/^ {0,3}(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      result.push(line);
      continue;
    }
    if (inFence || line.trim() !== "") {
      result.push(line);
      continue;
    }

    let prev: string | null = null;
    for (let j = result.length - 1; j >= 0; j--) {
      if (result[j].trim() !== "") {
        prev = result[j];
        break;
      }
    }

    let next: string | null = null;
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() !== "") {
        next = lines[j];
        break;
      }
    }

    if (
      prev !== null &&
      next !== null &&
      listItemRe.test(prev) &&
      listItemRe.test(next)
    ) {
      continue;
    }

    result.push(line);
  }

  return result.join("\n");
}

/** HTML редактора → Markdown (GFM, плотные списки). */
export function htmlToMarkdown(html: string): string {
  return tightenLists(turndownService.turndown(prepareHtmlForMarkdown(html)));
}

export function markdownParts(
  editorHtml: string,
  files: ExportFile[],
): string[] {
  const parts = [htmlToMarkdown(editorHtml)];

  const filesToExport = files.filter(
    (file) => file.content !== undefined || file.dataUrl,
  );
  if (filesToExport.length > 0) {
    parts.push(`\n\n---\n\n## 📎 ${translate("export.md.attachments")}\n\n`);
    for (const file of filesToExport) {
      const ext = file.name.split(".").pop()?.toLowerCase() || "";
      const supportedLangs = [
        "js",
        "ts",
        "python",
        "html",
        "css",
        "json",
        "md",
        "svelte",
        "yaml",
        "yml",
        "rust",
        "go",
        "java",
        "cpp",
        "c",
        "h",
        "php",
        "rb",
        "sh",
        "xml",
        "sql",
        "bash",
        "zsh",
      ];
      const lang = supportedLangs.includes(ext) ? ext : "";
      const label = resolveExportLabel(file, files);
      const nameFence = backtickFence(file.name, 1);
      const name = file.name.includes("`") ? ` ${file.name} ` : file.name;
      parts.push(
        `### 📄 ${label ? `${label}: ` : ""}${nameFence}${name}${nameFence}\n\n`,
      );
      if (file.content !== undefined) {
        const fence = backtickFence(file.content, 3);
        parts.push(`${fence}${lang}\n`, file.content, `\n${fence}\n\n`);
      } else if (file.dataUrl) {
        parts.push("![](<", file.dataUrl, ">)\n\n");
      }
    }
  }

  return parts;
}

export async function exportToMD(
  editorHtml: string,
  files: ExportFile[],
  fileName: string,
): Promise<void> {
  const parts = markdownParts(editorHtml, files);
  const blob = new Blob(parts, { type: "text/markdown;charset=utf-8" });
  downloadBlob(blob, `${sanitizeFileName(fileName)}.md`);
}

function backtickFence(text: string, minimum: number): string {
  let length = minimum;
  for (const match of text.matchAll(/`+/g)) {
    length = Math.max(length, match[0].length + 1);
  }
  return "`".repeat(length);
}

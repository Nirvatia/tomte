import { zipSync, strToU8 } from "fflate";
import { downloadBlob } from "./export/common";
import type { AttachedFile } from "../types";
import { generateId } from "./index";

export interface ExtractedFile {
  id: string;
  name: string;
  lang: string;
  code: string;
}

const FILE_PATTERNS = [
  /FILE:\s*["']?([\p{L}\p{N}_\-./\\]+\.[\p{L}\p{N}]+)["']?/iu,
  /<file\s+name=["']([^"']+)["']/iu,
  /\/\/\s*FILE:\s*["']?([\p{L}\p{N}_\-./\\]+\.[\p{L}\p{N}]+)["']?/iu,
  /\*\*([\p{L}\p{N}_\-./\\]+\.[\p{L}\p{N}]+)\*\*/iu,
  /`([\p{L}\p{N}_\-./\\]+\.[\p{L}\p{N}]+)`/iu,
  /^([\p{L}\p{N}_\-./\\]+\.[\p{L}\p{N}]+):\s*$/mu,
  /File:\s*["']?([\p{L}\p{N}_\-./\\]+\.[\p{L}\p{N}]+)["']?/iu,
  /^\s*([\p{L}\p{N}_\-./\\]+\.[\p{L}\p{N}]+)\s*$/mu,
];

const LANG_EXT_MAP: Record<string, string> = {
  javascript: "js",
  js: "js",
  typescript: "ts",
  ts: "ts",
  python: "py",
  py: "py",
  html: "html",
  css: "css",
  java: "java",
  cpp: "cpp",
  c: "c",
  "c#": "cs",
  csharp: "cs",
  php: "php",
  ruby: "rb",
  go: "go",
  rust: "rs",
  json: "json",
  xml: "xml",
  yaml: "yaml",
  yml: "yml",
  sql: "sql",
  bash: "sh",
  sh: "sh",
  markdown: "md",
  md: "md",
  txt: "txt",
  svelte: "svelte",
  gdscript: "gd",
};

function findFileName(text: string): string | null {
  for (const pattern of FILE_PATTERNS) {
    const match = text.match(pattern);
    if (match) return match[1].replace(/\\/g, "/").trim();
  }
  return null;
}

function normalizeMarkdown(text: string): string {
  return text
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"');
}

export function extractFilesFromMarkdown(markdown: string): ExtractedFile[] {
  let previousEnd = 0;
  const extracted: ExtractedFile[] = [];
  const usedNames = new Set<string>();
  const blockRegex =
    /^[ \t]*(`{3,}|~{3,})[ \t]*([a-zA-Z0-9_+\-#]*)[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\1[ \t]*\r?$/gm;
  let match;
  let fileCounter = 1;

  while ((match = blockRegex.exec(markdown)) !== null) {
    const lang = match[2].toLowerCase();
    const code = match[3];
    let fileName: string | null = null;
    const beforeBlock = normalizeMarkdown(
      markdown.slice(Math.max(previousEnd, match.index - 300), match.index),
    );
    previousEnd = blockRegex.lastIndex;
    const linesBefore = beforeBlock.split("\n");

    for (
      let i = linesBefore.length - 1;
      i >= Math.max(0, linesBefore.length - 5);
      i--
    ) {
      fileName = findFileName(linesBefore[i]);
      if (fileName) break;
    }

    if (!fileName) {
      // Ищем в первых строках самого кода
      const codeLines = code.split("\n").slice(0, 5).join("\n");
      fileName = findFileName(codeLines);
    }

    if (!fileName && !lang && code.trim().length < 15 && !code.includes("\n"))
      continue;
    if (!fileName) {
      const ext = LANG_EXT_MAP[lang] || "txt";
      fileName = `file_${fileCounter}.${ext}`;
    }

    let uniqueName = fileName;

    // ИСПРАВЛЕНО: Если базовое имя уже занято, начинаем счетчик с 2 (app.js -> app_2.js)
    if (usedNames.has(uniqueName)) {
      let counter = 2;
      const lastDot = fileName.lastIndexOf(".");
      while (true) {
        if (lastDot > 0) {
          const baseName = fileName.substring(0, lastDot);
          const ext = fileName.substring(lastDot);
          uniqueName = `${baseName}_${counter}${ext}`;
        } else {
          uniqueName = `${fileName}_${counter}`;
        }
        if (!usedNames.has(uniqueName)) break;
        counter++;
      }
    }

    usedNames.add(uniqueName);
    extracted.push({
      id: generateId(),
      name: uniqueName,
      lang: lang,
      code,
    });
    fileCounter++;
  }

  return extracted;
}

export function convertToAttachedFile(extracted: ExtractedFile): AttachedFile {
  // ИСПРАВЛЕНО: корректное определение расширения для файлов без точки
  const dotIndex = extracted.name.lastIndexOf(".");
  const ext =
    dotIndex > 0 ? extracted.name.slice(dotIndex + 1).toLowerCase() : "txt";

  return {
    id: extracted.id,
    name: extracted.name,
    size: extracted.code.length,
    type: "text",
    content: extracted.code,
    ext,
  };
}

export function createZipBlob(files: ExtractedFile[]): Blob {
  const zipData: Record<string, Uint8Array> = {};
  files.forEach((file) => {
    zipData[file.name] = strToU8(file.code);
  });
  const zipped = zipSync(zipData);
  return new Blob([zipped], { type: "application/zip" });
}

export function downloadFile(content: string, filename: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  downloadBlob(blob, filename);
}

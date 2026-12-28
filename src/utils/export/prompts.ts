import { zipSync, strToU8 } from "fflate";

import type { PromptFile } from "../../types";
import { sanitizeFileName } from "../index";
import { downloadBlob } from "./common";
import { translate } from "$lib/i18n";
import { requestConfirm } from "../../stores/confirm";
import {
  findVariables,
  nonBlank,
  rememberedValues,
  requiredError,
  substituteVariables,
} from "../templates";
import { mask, excerpt, inspectDocument } from "../redaction";
import { htmlToMarkdown } from "./md";

/** Имя .md для файла промпта, без повторов внутри архива. */
function uniqueMarkdownName(name: string, used: Set<string>): string {
  const stem = sanitizeFileName(name.replace(/\.md$/i, ""));
  let candidate = `${stem}.md`;
  for (let counter = 2; used.has(candidate.toLowerCase()); counter++) {
    candidate = `${stem} (${counter}).md`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

/** Собирает ZIP, где каждый файл промпта лежит отдельным Markdown-файлом. */
export function buildPromptsZip(files: PromptFile[]): Uint8Array {
  return zipSync(preparePrompts(files).entries);
}
function preparePrompts(files: PromptFile[]) {
  const used = new Set<string>();
  const entries: Record<string, Uint8Array> = {};
  let sample = "";
  for (const file of files) {
    const name = mask(file.name);
    let html = file.content;
    const ctx = file.context;
    if (ctx?.variables) {
      const required = findVariables(html).filter(
        (key) => ctx.variables?.[key]?.required,
      );
      if (required.length) {
        html = substituteVariables(
          html,
          nonBlank(rememberedValues(required, file.id, ctx)),
        );
        for (const key of findVariables(html)) {
          const error = requiredError(key, ctx);
          if (error) throw Error(name + " · " + error);
        }
      }
    }
    const doc = new DOMParser().parseFromString(html, "text/html");
    const warning = inspectDocument(doc, true);
    const md = htmlToMarkdown(warning ? doc.body.innerHTML : html);
    const safe = mask(md);
    sample ||=
      warning ||
      (safe !== md ? excerpt(safe) : name !== file.name ? excerpt(name) : "");
    entries[uniqueMarkdownName(name, used)] = strToU8(safe);
  }
  return { entries, sample };
}

export async function exportPromptsToZip(files: PromptFile[], zipName: string) {
  const { entries, sample } = preparePrompts(files);
  const name = mask(zipName);
  if (
    (sample || name !== zipName) &&
    !(await requestConfirm({
      message: translate("studio.maskZip") + "\n\n" + (sample || excerpt(name)),
    }))
  )
    return;
  const zipped = zipSync(entries);
  const blob = new Blob([zipped as BlobPart], { type: "application/zip" });
  downloadBlob(blob, `${sanitizeFileName(name)}.zip`);
}

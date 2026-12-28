import { textRuns } from "./textRuns";
import type { PromptContext } from "../types";
import { translate } from "$lib/i18n";
import { get, writable } from "svelte/store";
import { activeFileId, promptContext } from "../stores";
/**
 * Этап 10.2. Шаблоны с переменными: {{task}}, {{lang}} прямо в тексте промпта.
 *
 * Перед экспортом переменные находятся по тексту и предлагается форма
 * заполнения; значения подставляются в HTML с экранированием, чтобы
 * введённый текст не ломал разметку. Переменные без значения остаются
 * как есть — пользователь увидит {{name}} в выгрузке и поймёт, что забыл.
 */

const VARIABLE_RE = /\{\{\s*([\p{L}\p{N}_-]+)\s*\}\}/gu;

// Index text runs, not HTML. Marks may split a variable, block boundaries
// and hard breaks may not. Apply substitutions backwards to keep offsets stable.
function variables(html: string, values?: Record<string, string>) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const names = new Set<string>();
  for (const nodes of textRuns(doc)) {
    const text = nodes.map((n) => n.data).join("");
    const matches = [...text.matchAll(VARIABLE_RE)];
    for (const m of matches) names.add(m[1]);
    if (!values) continue;
    for (const m of matches.reverse()) {
      if (!Object.hasOwn(values, m[1])) continue;
      let offset = 0;
      const from = m.index!,
        to = from + m[0].length;
      for (const node of nodes) {
        const end = offset + node.length;
        if (end > from && offset < to) {
          const start = Math.max(0, from - offset);
          node.replaceData(
            start,
            Math.min(end, to) - offset - start,
            from >= offset ? values[m[1]] : "",
          );
        }
        offset = end;
        if (offset >= to) break;
      }
    }
  }
  return { names: [...names], doc };
}
export function findVariables(html: string): string[] {
  return html.includes("{") ? variables(html).names : [];
}
export function substituteVariables(
  html: string,
  values: Record<string, string>,
): string {
  return variables(html, values).doc.body.innerHTML;
}

/** Память значений на сессию: повторный экспорт не заставляет вводить заново. */
export const valuesRevision = writable(0);
const remembered = new Map<string, string>();

export function rememberValues(values: Record<string, string>): void {
  for (const [name, value] of Object.entries(values))
    remembered.set(get(activeFileId) + "/" + name, value);
  valuesRevision.update((n) => n + 1);
}

/** Ранее введённые значения для предзаполнения формы. */
export function rememberedValues(
  names: string[],
  id = get(activeFileId),
  ctx = get(promptContext),
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of names) {
    const value =
      remembered.get(id + "/" + name) ?? ctx.variables?.[name]?.value;
    if (value !== undefined) result[name] = value;
  }
  return result;
}

export function requiredError(
  name: string,
  ctx: PromptContext,
  value?: string,
) {
  return ctx.variables?.[name]?.required && !value?.trim()
    ? translate("studio.requiredField") + " {{" + name + "}}"
    : "";
}
export function nonBlank(values: Record<string, string>) {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
}
// Keep optional placeholders literal in commands that copy raw editor text.
export function fillCopiedText(
  text: string,
  ctx: PromptContext = get(promptContext),
) {
  const values = rememberedValues(
    Object.keys(ctx.variables ?? {}),
    get(activeFileId),
    ctx,
  );
  const result = text.replace(VARIABLE_RE, (original, name: string) =>
    ctx.variables?.[name]?.required && values[name]?.trim()
      ? values[name]
      : original,
  );
  for (const match of result.matchAll(VARIABLE_RE)) {
    const error = requiredError(match[1], ctx);
    if (error) return { text: result, error };
  }
  return { text: result, error: "" };
}

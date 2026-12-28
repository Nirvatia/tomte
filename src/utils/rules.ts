import { get, writable } from "svelte/store";
import { patchContext, promptContext, treeOrigin } from "../stores";
import type { Rule, Mode } from "../types";
import { signatures, canOutline } from "./codeMap";
import { t as words } from "$lib/i18n";
// Hold only the original local File for as long as a live snippet still refers to it.
export const previousSources = new WeakMap<Rule, File>();
export const sourceView = writable<{
  path: string;
  line?: number;
  origin?: string;
  paths?: string[];
  rule?: Rule;
  edit?: (path: string, mode: Mode, lines: string, version: string) => void;
} | null>(null);
export function modes() {
  const w = get(words);
  return {
    full: w("studio.full"),
    path: w("studio.pathOnly"),
    signature: w("studio.signatures"),
    range: w("studio.snippet"),
    exclude: w("studio.exclude"),
  };
}
export function normalize(input: number[][]) {
  const result: number[][] = [];
  for (const pair of input
    .map(([a, b]) => [Math.min(a, b), Math.max(a, b)])
    .sort((a, b) => a[0] - b[0])) {
    const last = result.at(-1);
    if (last && pair[0] <= last[1] + 1) last[1] = Math.max(last[1], pair[1]);
    else result.push(pair);
  }
  return result;
}
export function fingerprint(text: string) {
  let h = 0;
  for (let i = 0; i < text.length; i++)
    h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return text.length + "-" + h;
}
export function anchors(text: string, ranges: number[][]) {
  const lines = text.split("\n").map(fingerprint);
  return ranges.map(([a, b]) => [
    lines[a - 1],
    fingerprint(lines.slice(a - 1, b).join("|")),
  ]);
}
export function relocate(text: string, rule: Rule) {
  return relocations(text, rule).map((s) => s.range);
}
export function relocations(text: string, rule: Rule) {
  const lines = text.split("\n").map(fingerprint);
  const suggestions: { index: number; range: number[] }[] = [];
  for (const [i, [a, b]] of (rule.ranges ?? []).entries()) {
    const anchor = rule.anchors?.[i];
    if (!anchor) continue;
    let attempts = 0;
    for (let j = 0; j + b - a < lines.length && attempts < 128; j++) {
      if (lines[j] !== anchor[0]) continue;
      attempts++;
      if (fingerprint(lines.slice(j, j + b - a + 1).join("|")) === anchor[1])
        suggestions.push({ index: i, range: [j + 1, j + b - a + 1] });
    }
  }
  return suggestions;
}
export function include(
  paths: string[],
  mode: Mode,
  ranges?: number[][],
  text?: string,
) {
  const ctx = get(promptContext),
    selected = new Set(ctx.paths),
    rules = { ...ctx.rules },
    origins = { ...ctx.origins };
  for (const path of paths) {
    if (mode === "exclude") {
      selected.delete(path);
      rules[path] = { mode: "exclude" };
      continue;
    }
    selected.add(path);
    origins[path] = get(treeOrigin);
    rules[path] = {
      mode,
      pinned: rules[path]?.pinned,
      ...(mode === "range"
        ? {
            ranges,
            anchors:
              text !== undefined && ranges ? anchors(text, ranges) : undefined,
            fingerprint: text !== undefined ? fingerprint(text) : undefined,
          }
        : {}),
    };
  }
  patchContext({ paths: [...selected], rules, origins });
}
export async function renderSource(path: string, content: string, rule?: Rule) {
  const w = get(words);
  if (rule?.mode === "path") return "";
  if (rule?.mode === "signature") {
    const outline = canOutline(path) ? await signatures(path, content) : [];
    if (!outline.length) throw Error(w("studio.noSignatures"));
    return outline.join("\n");
  }
  if (rule?.mode === "range") {
    if (rule.fingerprint && rule.fingerprint !== fingerprint(content))
      throw Error(w("studio.fileChangedCheckLines"));
    const lines = content.split("\n");
    if (
      !rule.ranges?.length ||
      rule.ranges.some(([a, b]) => a < 1 || b > lines.length)
    )
      throw Error(w("studio.checkRange"));
    return normalize(rule.ranges)
      .map(
        ([a, b]) => "L" + a + "–" + b + "\n" + lines.slice(a - 1, b).join("\n"),
      )
      .join("\n…\n");
  }
  if (rule?.compactText && /\.txt$/i.test(path))
    return content.replace(/(\r?\n)(?:[ \t]*\r?\n){2,}/g, "$1$1");
  return content;
}

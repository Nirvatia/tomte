import type { PromptContext, Rule } from "../types";
import { assemble, type Assembly } from "./export/assembly";
import { renderSource } from "./rules";
import { estimateTokens } from "./tokens";
import { canOutline } from "./codeMap";

export interface Options {
  limit: number;
  signature: boolean;
  compactText: boolean;
  reduceTests: boolean;
  allowExclude: boolean;
  includeExtras: boolean;
  origin: string;
}

export interface Suggestion {
  path: string;
  attachment?: string;
  rule: Rule;
  before: string;
  after: string;
  saving: number;
  enabled: boolean;
}

function apply(draft: PromptContext, change: Suggestion, origin: string) {
  const { path, rule, attachment } = change;
  if (attachment) {
    draft.ids = draft.ids.filter((id) => id !== attachment);
    return;
  }
  draft.rules ??= {};
  draft.rules[path] = rule;
  if (rule.mode === "exclude")
    draft.paths = draft.paths.filter((p) => p !== path);
  else if (!draft.paths.includes(path)) {
    draft.paths.push(path);
    draft.origins ??= {};
    draft.origins[path] = origin;
  }
}

export function applySuggestions(
  ctx: PromptContext,
  choices: Suggestion[],
  origin: string,
) {
  const next = structuredClone(ctx);
  for (const item of choices) if (item.enabled) apply(next, item, origin);
  return next;
}

const generated =
  /(?:^|\/)(?:__tests__|tests?|build|dist|coverage|vendor|generated)\/|(?:\.test|\.spec|\.generated|\.min)\./i;

function candidates(a: Assembly, ctx: PromptContext, options: Options) {
  const manual = new Set(ctx.paths);
  const known = new Set<string>();
  const duplicates = new Set<string>();
  const references = new Set(
    Array.from(
      (
        new DOMParser().parseFromString(a.html, "text/html").body.textContent ??
        ""
      ).matchAll(/\[((?:IMAGE|FILE)_\d+)(?=[:\]])/g),
      (match) => match[1],
    ),
  );
  const order = a.files.map((f) => {
    const text = f.content ?? f.dataUrl ?? "";
    const tree = f.label === null;
    const mode = tree ? (a.rules[f.name]?.mode ?? "full") : "full";
    const pinned = tree && !!ctx.rules?.[f.name]?.pinned;
    const eligible = tree
      ? manual.has(f.name) || options.includeExtras
      : options.includeExtras && !!f.label && !references.has(f.label);
    return {
      f,
      text,
      tree,
      mode,
      pinned,
      eligible,
      cost: estimateTokens(text),
    };
  });
  // Сначала учитываем файлы, которые нельзя убирать.
  order.sort(
    (a, b) => Number(a.eligible && !a.pinned) - Number(b.eligible && !b.pinned),
  );
  for (const { text, mode, f } of order) {
    if (mode !== "full" || !text) continue;
    if (known.has(text)) duplicates.add(f.id);
    else known.add(text);
  }
  const files = order
    .filter((x) => x.eligible && !x.pinned)
    .sort(
      (a, b) =>
        (options.reduceTests
          ? Number(generated.test(b.f.name)) - Number(generated.test(a.f.name))
          : 0) || b.cost - a.cost,
    );
  return { files, duplicates };
}

export async function optimizeContext(
  ctx: PromptContext,
  html: string,
  options: Options,
  signal: AbortSignal,
) {
  const measure = (draft: PromptContext) =>
    assemble(html, "md", draft, false, true, signal);
  let result = await measure(ctx);
  const { files, duplicates } = candidates(result, ctx, options);
  const changes = new Map<string, Suggestion>();
  const pending = new Map<string, Suggestion>();
  let estimate = 0;
  let next = structuredClone(ctx);
  // Сначала оцениваем отдельные фрагменты. Проверяем всю сборку у цели
  // и после каждой группы, чтобы не складывать пересекающиеся предложения.
  async function flush() {
    if (!pending.size) return;
    const draft = structuredClone(next);
    for (const item of pending.values()) apply(draft, item, options.origin);
    const checked = await measure(draft);
    if (checked.used < result.used && !checked.issues.some((i) => i.fatal)) {
      next = draft;
      result = checked;
      for (const [id, item] of pending) changes.set(id, item);
    }
    pending.clear();
    estimate = 0;
  }
  for (const action of [
    "duplicate",
    "compact",
    "signature",
    "exclude",
  ] as const) {
    if (
      action === "compact"
        ? !options.compactText
        : action === "signature"
          ? !options.signature
          : !options.allowExclude
    )
      continue;
    for (const { f, mode, tree, text, cost } of files) {
      signal.throwIfAborted();
      if (result.used + result.reserve <= options.limit) break;
      const previous = changes.get(f.id);
      if (previous?.rule.mode === "exclude") continue;
      if (action === "duplicate" && !duplicates.has(f.id)) continue;
      let rule: Rule = { mode: "exclude" };
      let after = "";
      if (action === "compact" || action === "signature") {
        if (!tree || mode !== "full") continue;
        if (
          action === "compact" ? !/\.txt$/i.test(f.name) : !canOutline(f.name)
        )
          continue;
        rule =
          action === "compact"
            ? { mode: "full", compactText: true }
            : { mode: "signature" };
        try {
          after = await renderSource(f.name, text, rule);
        } catch {
          continue;
        }
        if (after === text) continue;
      }
      const saving = cost - estimateTokens(after);
      const incremental = saving - (previous?.saving ?? 0);
      if (incremental <= 0 && rule.mode !== "exclude") continue;
      pending.set(f.id, {
        path: f.name,
        attachment: tree ? undefined : f.id,
        rule,
        enabled: true,
        saving,
        before: text.slice(0, 800),
        after: after.slice(0, 800),
      });
      estimate += incremental;
      if (estimate >= result.used + result.reserve - options.limit)
        await flush();
    }
    await flush();
  }
  return { candidate: next, result, choices: [...changes.values()] };
}

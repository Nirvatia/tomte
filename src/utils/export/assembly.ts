import { mask, excerpt, inspectDocument, REDACTED } from "../redaction";
export { mask, redactDocument } from "../redaction";
import { get } from "svelte/store";
import { patchContext } from "../../stores";
import { checkCoverage, isEnvironmentFile } from "../mapCoverage";
import { fingerprint, renderSource } from "../rules";
import {
  attachedFiles,
  readyTreeFilters,
  treeOrigin,
  activeProject,
  promptContext,
  projectTreeNodes,
  activeFileId,
} from "../../stores";
import { t as words } from "$lib/i18n";
import { tokenLimitSetting, tokenLimit } from "$lib/tokenLimit";
import {
  getSelectedTreeFilesAsAttachments,
  type TreeNode,
} from "../projectTree";
import { labelAttachments } from "../files";
import { markdownLayout } from "./md";
import { estimateTokens } from "../tokens";
import { count } from "../budget";
import {
  requiredError,
  nonBlank,
  findVariables,
  rememberedValues,
  substituteVariables,
} from "../templates";
import { validateExportFileCount } from "./limits";
import type { ExportFormat, PromptContext } from "../../types";
export function excludeIssue(issue: Issue) {
  const ctx = get(promptContext);
  patchContext({
    paths: ctx.paths.filter((p) => p !== issue.path),
    ids: ctx.ids.filter((i) => i !== issue.id),
    rules: issue.path
      ? { ...ctx.rules, [issue.path]: { mode: "exclude" } }
      : ctx.rules,
  });
}
export function flatten(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap((n) => (n.type === "file" ? [n] : flatten(n.children)));
}
export function filled(html: string) {
  const vars = findVariables(html);
  return vars.length
    ? substituteVariables(html, nonBlank(rememberedValues(vars)))
    : html;
}
export interface Issue {
  text: string;
  fatal?: boolean;
  search?: string;
  variable?: boolean;
  preview?: boolean;
  excludedRef?: boolean;
  detachedRef?: boolean;
  secret?: boolean;
  path?: string;
  id?: string;
}
let preview: { id: string | null; html: string; parts: string } | undefined;
// Background counts share immutable snapshots. A preview or export always reads the current source.
const cachedReads = new WeakMap<
  TreeNode,
  Promise<import("../../types").AttachedFile>
>();
function readSource(node: TreeNode, cached: boolean) {
  const last = cachedReads.get(node);
  if (cached && last) return last;
  const pending = getSelectedTreeFilesAsAttachments([node], [node.path]).then(
    ([file]) => file,
  );
  cachedReads.set(node, pending);
  pending.catch(() => {
    if (cachedReads.get(node) === pending) cachedReads.delete(node);
  });
  return pending;
}
export function resolveSources(doc: Document, ctx: PromptContext) {
  const w = get(words),
    issues: Issue[] = [];
  const rules = { ...ctx.rules },
    requested = new Set(ctx.paths);
  const origin = get(treeOrigin);
  const detached = new Set<string>();
  const ignored = new Set<string>();
  const detachedRefs = new Set<string>();
  const manual = new Set(ctx.paths);
  for (const path of ctx.paths) {
    if ((ctx.origins?.[path] ?? "legacy") !== origin) detached.add(path);
  }
  for (const ref of doc.querySelectorAll("span[data-source]")) {
    const path = ref.getAttribute("path") ?? "";
    if (!path) continue;
    if (rules[path]?.mode === "exclude") {
      if (!ignored.has(path))
        issues.push({
          text: w("studio.excludedRef") + " · " + path,
          path,
          excludedRef: true,
        });
      ignored.add(path);
      continue;
    }
    if ((ref.getAttribute("data-origin") ?? "legacy") !== origin) {
      detached.add(path);
      detachedRefs.add(path);
    }
    if (manual.has(path)) continue;
    const mode = ref.getAttribute("mode");
    if (mode === "range") {
      const ranges = (ref.getAttribute("lines") ?? "")
        .split(",")
        .map((pair) => pair.split("-").map(Number));
      const version = ref.getAttribute("version") || undefined;
      const previous = requested.has(path) ? rules[path] : undefined;
      if (
        ranges.some(
          (pair) =>
            pair.length !== 2 ||
            pair.some((n) => !Number.isSafeInteger(n) || n < 1) ||
            pair[1] < pair[0],
        ) ||
        (version && previous?.fingerprint && version !== previous.fingerprint)
      ) {
        issues.push({
          text: path + " · " + w("studio.checkRange"),
          path,
          fatal: true,
        });
        continue;
      }
      if (previous?.mode === "full") continue;
      rules[path] = {
        mode: "range",
        ranges: [...(previous?.ranges ?? []), ...ranges],
        fingerprint: version ?? previous?.fingerprint,
      };
    } else if (
      !requested.has(path) ||
      mode === "full" ||
      (mode === "signature" && rules[path]?.mode === "path")
    )
      rules[path] = {
        mode: mode === "signature" || mode === "path" ? mode : "full",
      };
    requested.add(path);
  }
  for (const path of detached) {
    requested.delete(path);
    issues.push({
      text:
        (detachedRefs.has(path)
          ? w("studio.detachedRef")
          : w("studio.detached")) +
        " · " +
        path,
      detachedRef: detachedRefs.has(path),
      path,
      fatal: true,
    });
  }
  return { rules, requested, issues, detached, origin };
}

export async function assemble(
  html: string,
  format: ExportFormat = "md",
  ctx: PromptContext = get(promptContext),
  redact = false,
  background = false,
  signal?: AbortSignal,
) {
  const w = get(words),
    issues: Issue[] = [],
    id = get(activeFileId);
  const doc = new DOMParser().parseFromString(html, "text/html");
  const selection = resolveSources(doc, ctx);
  const { rules, requested, issues: sourceIssues } = selection;
  issues.push(...sourceIssues);
  const selected = new Set(ctx.ids),
    all = get(attachedFiles);
  const files = labelAttachments(
    all.filter((f) => selected.has(f.id)),
    all,
  );
  for (const key of selected)
    if (!files.some((f) => f.id === key))
      issues.push({ text: key, id: key, fatal: true });
  const tree = get(projectTreeNodes),
    settings = get(activeProject)?.treeFilter;
  const { excluded: filtered, blocked } = await readyTreeFilters();
  function assertCurrent() {
    signal?.throwIfAborted();
    if (
      tree !== get(projectTreeNodes) ||
      settings !== get(activeProject)?.treeFilter
    )
      throw Error(w("editing.changed"));
  }
  assertCurrent();
  const paths = [...requested];
  const nodes = new Map(flatten(tree).map((n) => [n.path, n]));
  const covered = new Map<string, string>();
  for (const block of doc.querySelectorAll("pre[data-map]")) {
    const manifest = checkCoverage(
      block,
      selection,
      (path) => nodes.has(path) && !filtered.has(path),
    );
    if (!manifest) {
      block.remove();
      html = doc.body.innerHTML;
      issues.push({ text: w("studio.staleMap"), fatal: true });
    } else for (const [path, version] of manifest) covered.set(path, version);
  }
  validateExportFileCount(
    format,
    files.length +
      paths.filter((p) => !filtered.has(p) && !covered.has(p)).length,
  );
  const missing = w("studio.unavailable");
  for (const path of paths) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (blocked.has(path)) {
      issues.push({
        text:
          blocked.get(path) + " · " + w("studio.filterFailed") + " · " + path,
        path,
        fatal: true,
      });
      continue;
    }
    if (filtered.has(path)) {
      issues.push({ text: w("studio.filteredOut") + " · " + path, path });
      continue;
    }
    const node = nodes.get(path);
    try {
      if (!node) throw Error(missing);
      const rule = rules[path];
      if (rule?.mode === "exclude") continue;
      if (rule?.mode === "path") {
        if (covered.has(path)) continue;
        files.push({
          id: "tree_" + path,
          name: path,
          label: null,
          type: "text",
          content: "",
          size: 0,
        });
        continue;
      }
      const f = { ...(await readSource(node, background)) };
      if (covered.has(path)) {
        if (covered.get(path) !== fingerprint(f.content ?? ""))
          issues.push({
            text: w("studio.staleMap") + " · " + path,
            fatal: true,
          });
        continue;
      }
      f.content = await renderSource(path, f.content!, rule);
      files.push({ ...f, label: null, id: "tree_" + path });
    } catch (e) {
      issues.push({ text: path + " · " + String(e), fatal: true, path });
    }
  }
  const text = doc.body.textContent ?? "";
  for (const m of text.matchAll(/\[((?:IMAGE|FILE)_\d+)(?::[^\]]*)?\]/g))
    if (!files.some((f) => f.label === m[1]))
      issues.push({
        text: w("studio.missingAttachment") + " · " + m[1],
        search: m[1],
      });
  for (const name of findVariables(html)) {
    const missing = requiredError(name, ctx);
    issues.push({
      text: missing || "{{" + name + "}}",
      variable: true,
      fatal: !!missing,
    });
  }
  function warn(name: string, sample: string, extra: Partial<Issue> = {}) {
    issues.push({
      text: w("studio.possibleSecret") + " · " + mask(name) + " · " + sample,
      secret: true,
      ...extra,
    });
  }
  const sample = inspectDocument(doc, redact);
  if (redact) html = doc.body.innerHTML;
  else if (sample) warn("Prompt", sample);
  for (const f of files) {
    const extra = f.label === null ? { path: f.name } : { id: f.id };
    if (f.content === undefined && !f.dataUrl)
      issues.push({
        text: missing + " · " + mask(f.name),
        fatal: true,
        ...extra,
      });
    const name = mask(f.name);
    const safe =
      isEnvironmentFile(f.name) && f.content !== undefined
        ? REDACTED
        : f.content !== undefined
          ? mask(f.content)
          : undefined;
    if (redact) {
      f.name = name;
      if (safe !== undefined) f.content = safe;
    } else if (name !== f.name || safe !== f.content) {
      warn(name, excerpt(safe !== f.content ? safe! : name), extra);
    }
  }
  // Check the actual serialized text too. Conversion can join or unescape content.
  const { parts, prompt, framing } = markdownLayout(html, files);
  const rendered = parts.join("");
  const safeMarkdown = mask(rendered);
  if (!redact && safeMarkdown !== rendered && !issues.some((i) => i.secret))
    warn("Markdown", excerpt(safeMarkdown));
  const markdown = redact ? safeMarkdown : rendered;
  const mapText = Array.from(doc.querySelectorAll("pre[data-map]"))
    .map((n) => n.textContent ?? "")
    .join("\n");
  const groups = new Map<string, number>();
  for (const f of files)
    if (f.label === null) {
      const folder = f.name.includes("/")
        ? f.name.slice(0, f.name.lastIndexOf("/"))
        : "/";
      groups.set(
        folder,
        (groups.get(folder) ?? 0) + estimateTokens(f.content ?? ""),
      );
    }
  signal?.throwIfAborted();
  const model = ctx.model?.modelId ?? get(tokenLimitSetting).modelId;
  const { used, exact } = await count(markdown, model),
    reserve = (ctx.reserve ?? []).reduce((a, b) => a + b, 0);
  assertCurrent();
  if (used + reserve > get(tokenLimit).tokens)
    issues.push({ text: w("studio.overBudget") + " · ≈" + used });
  if (
    !redact &&
    preview &&
    preview.id === id &&
    preview.html === html &&
    preview.parts !== markdown
  )
    issues.push({ text: w("studio.changedSincePreview"), preview: true });
  return {
    html,
    files,
    markdown,
    issues,
    used,
    exact,
    workerUnavailable: !exact && model.startsWith("gpt-"),
    promptTokens: estimateTokens(prompt),
    framingTokens: estimateTokens(framing.join("")),
    reserve,
    id,
    groups,
    mapTokens: estimateTokens(mapText),
    requested,
    rules,
  };
}
export type Assembly = Awaited<ReturnType<typeof assemble>>;
export function rememberPreview(a: Assembly) {
  preview = { id: a.id, html: a.html, parts: a.markdown };
}

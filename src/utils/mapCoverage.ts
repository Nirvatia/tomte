import type { Rule } from "../types";
import type { Indexed } from "./symbols";
import { fingerprint } from "./rules";

export const isEnvironmentFile = (path: string) =>
  /(^|\/)\.env(\.|$)/i.test(path);
export interface Selection {
  origin: string;
  rules: Record<string, Rule>;
  requested: Set<string>;
  detached: Set<string>;
}
export function allowedInMap(s: Selection, path: string) {
  return (
    !s.detached.has(path) &&
    s.rules[path]?.mode !== "exclude" &&
    !isEnvironmentFile(path)
  );
}
function policy(s: Selection, path: string) {
  const rule = s.requested.has(path) ? s.rules[path] : undefined;
  return JSON.stringify([
    rule?.mode ?? "full",
    rule?.ranges,
    rule?.fingerprint,
    !!rule?.compactText,
  ]);
}

// Persist the selection that produced this snapshot, without storing a second copy of the code.
export function coverage(files: Indexed[], full: boolean, s: Selection) {
  return JSON.stringify({
    origin: s.origin,
    full,
    entries: files.map((f) => [
      f.path,
      full ? policy(s, f.path) : null,
      full ? fingerprint(f.text) : null,
    ]),
  });
}
export function checkCoverage(
  block: Element,
  s: Selection,
  available: (path: string) => boolean,
) {
  const covered = new Map<string, string>();
  try {
    const data = JSON.parse(block.getAttribute("data-coverage") ?? "null");
    if (
      !data ||
      data.origin !== s.origin ||
      typeof data.full !== "boolean" ||
      !Array.isArray(data.entries) ||
      !data.entries.length
    )
      return null;
    for (const entry of data.entries) {
      if (!Array.isArray(entry)) return null;
      const [path, rule, version] = entry;
      if (
        typeof path !== "string" ||
        !available(path) ||
        !allowedInMap(s, path)
      )
        return null;
      if (data.full) {
        if (rule !== policy(s, path) || typeof version !== "string")
          return null;
        covered.set(path, version);
      }
    }
    return covered;
  } catch {
    return null;
  }
}

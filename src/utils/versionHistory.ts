import {
  type PromptFileVersion,
  type Project,
  MAX_FILE_VERSIONS,
} from "../types";
type History = Project["fileVersions"];
// Apply the limits independently, with insertion order breaking timestamp ties.
export function limitVersions(versions: PromptFileVersion[]) {
  const sorted = [...versions].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  let manual = 0,
    auto = 0;
  return sorted
    .reverse()
    .filter((v) => (v.auto ? ++auto : ++manual) <= MAX_FILE_VERSIONS)
    .reverse();
}
export function pushVersion(
  list: PromptFileVersion[] | undefined,
  version: PromptFileVersion,
) {
  return limitVersions([...(list ?? []), version]);
}
export function withCheckpoint(
  versions: History,
  fileId: string,
  content: string,
): History {
  const list = versions?.[fileId];
  if (list?.at(-1)?.content === content) return versions;
  return {
    ...versions,
    [fileId]: pushVersion(list, {
      id: crypto.randomUUID(),
      auto: true,
      content,
      createdAt: new Date().toISOString(),
    }),
  };
}

// Versions are immutable. Only apply additions and removals observed by
// this writer, so neither tab can restore a version deleted in the other.
export function mergeVersions(
  base: History,
  local: History,
  remote: History,
): History {
  if (local === base) return remote;
  const result = { ...remote };
  const files = new Set([
    ...Object.keys(base ?? {}),
    ...Object.keys(local ?? {}),
  ]);
  for (const id of files) {
    const before = base?.[id] ?? [],
      next = local?.[id] ?? [];
    if (before === next) continue;
    const oldIds = new Set(before.map((v) => v.id));
    const kept = new Set(next.map((v) => v.id));
    const versions = new Map((remote?.[id] ?? []).map((v) => [v.id, v]));
    for (const key of oldIds) if (!kept.has(key)) versions.delete(key);
    for (const v of next) if (!oldIds.has(v.id)) versions.set(v.id, v);
    result[id] = limitVersions([...versions.values()]);
  }
  return result;
}

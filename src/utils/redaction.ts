import { textRuns } from "./textRuns";

export const REDACTED = "[••••]";

// Do not let whitespace around the assignment operator consume a new line.
// A quoted value can contain a delimiter, an escaped quote or a newline.
const image = /(data:image\/[\w.+-]+;base64,[a-z0-9+/]+=*)/;
const privateKey =
  /-----BEGIN (?:[\w ]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[\w ]+ )?PRIVATE KEY-----|$)/;
const accessToken = /(?:gh[pousr]_|github_pat_|sk-|AKIA)[\w-]{12,}/;
const assignment =
  /(?:password|token|secret|api[_-]?key)['"]?[^\S\r\n]*[:=][^\S\r\n]*/;
const value =
  /(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60|«[^»]*»|“[^”]*”|‘[^’]*’|["'\x60«“‘][^\r\n]*|\{\{\s*[\p{L}\p{N}_-]+\s*\}\}|[^\s"'\x60<>,;]+)/u;
// Consume image payloads as a unit so a token-like byte sequence cannot
// damage a data URL when checking the final Markdown.
const secrets = new RegExp(
  [
    image.source,
    privateKey.source,
    accessToken.source,
    assignment.source + value.source,
  ].join("|"),
  "giu",
);
const placeholder =
  /[:=]\s*["'\x60«“‘]?\{\{\s*[\p{L}\p{N}_-]+\s*\}\}["'\x60»”’]?$/u;
function matches(text: string) {
  return [...text.matchAll(secrets)].filter(
    (m) => !m[1] && !placeholder.test(m[0]),
  );
}
function replace(text: string, found: RegExpMatchArray[]) {
  if (!found.length) return text;
  let start = 0;
  const parts: string[] = [];
  for (const m of found) {
    parts.push(text.slice(start, m.index), REDACTED);
    start = m.index! + m[0].length;
  }
  return parts.join("") + text.slice(start);
}
export function mask(text: string) {
  return replace(text, matches(text));
}
export function excerpt(safe: string) {
  const at = safe.indexOf(REDACTED);
  if (at < 0) return REDACTED;
  return safe.slice(Math.max(0, at - 40), at + REDACTED.length + 40).trim();
}

// The same offsets drive warnings and replacement. Synthetic newlines separate
// blocks without modifying the DOM, including when a PEM key spans paragraphs.
export function inspectDocument(doc: Document, redact: boolean) {
  const spans: { node: Text; start: number; end: number }[] = [];
  const parts: string[] = [];
  let offset = 0;
  for (const run of textRuns(doc)) {
    if (parts.length) {
      parts.push("\n");
      offset++;
    }
    for (const node of run) {
      spans.push({ node, start: offset, end: offset + node.length });
      offset += node.length;
      parts.push(node.data);
    }
  }
  const text = parts.join("");
  const found = matches(text);
  let sample = found.length ? excerpt(replace(text, found)) : "";
  if (redact) {
    let i = spans.length - 1;
    for (const match of found.reverse()) {
      const from = match.index!,
        to = from + match[0].length;
      while (i >= 0 && spans[i].start >= to) i--;
      while (i >= 0 && spans[i].end > from) {
        const { node, start, end } = spans[i];
        const left = Math.max(start, from);
        node.replaceData(
          left - start,
          Math.min(end, to) - left,
          left === from ? REDACTED : "",
        );
        if (start <= from) break;
        i--;
      }
    }
  }
  for (const element of doc.querySelectorAll(
    "[href],[src],[alt],[title],[data-source]",
  )) {
    for (const name of ["href", "src", "alt", "title", "path", "label"]) {
      const value = element.getAttribute(name);
      if (
        !value ||
        (name === "src" && /^data:image\/[^;]+;base64,/i.test(value))
      )
        continue;
      const safe = mask(value);
      if (value === safe) continue;
      sample ||= excerpt(safe);
      if (!redact) continue;
      if (name === "href" || name === "src") element.removeAttribute(name);
      else element.setAttribute(name, safe);
    }
  }
  return sample;
}
export function redactDocument(doc: Document) {
  inspectDocument(doc, true);
  return doc.body.innerHTML;
}

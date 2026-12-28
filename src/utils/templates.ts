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
  const runs: Text[][] = [];
  let run: Text[] = [];
  function visit(node: Node) {
    if (node.nodeType === 3) {
      run.push(node as Text);
      return;
    }
    const boundary = /^(P|DIV|LI|H[1-6]|PRE|TD|TH|BR|IMG|HR)$/.test(
      node.nodeName,
    );
    if (boundary && run.length) {
      runs.push(run);
      run = [];
    }
    node.childNodes.forEach(visit);
    if (boundary && run.length) {
      runs.push(run);
      run = [];
    }
  }
  visit(doc.body);
  if (run.length) runs.push(run);
  for (const nodes of runs) {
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
const remembered = new Map<string, string>();

export function rememberValues(values: Record<string, string>): void {
  for (const [name, value] of Object.entries(values))
    remembered.set(name, value);
}

/** Ранее введённые значения для предзаполнения формы. */
export function rememberedValues(names: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of names) {
    const value = remembered.get(name);
    if (value !== undefined) result[name] = value;
  }
  return result;
}

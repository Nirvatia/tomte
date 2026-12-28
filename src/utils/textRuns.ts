/** Inline marks can split a word. Blocks, cells and hard breaks separate text. */
export function textRuns(doc: Document) {
  const runs: Text[][] = [];
  let run: Text[] = [];
  function visit(node: Node) {
    if (node.nodeType === 3) {
      run.push(node as Text);
      return;
    }
    const boundary =
      /^(P|DIV|LI|H[1-6]|PRE|TD|TH|BR|IMG|HR|BLOCKQUOTE|FIGURE|FIGCAPTION|SECTION|ARTICLE|DT|DD|TR)$/.test(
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
  return runs;
}

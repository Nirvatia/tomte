<script lang="ts">
  import { dependencies, traverse } from "../../utils/dependencies";
  import type { Indexed } from "../../utils/symbols";
  import { estimateTokens } from "../../utils/tokens";
  import { include, sourceView } from "../../utils/rules";
  import { t as w } from "$lib/i18n";
  let { files }: { files: Indexed[] } = $props();
  let selected = $state(""),
    reverse = $state(false),
    depth = $state(2),
    symbol = $state("");
  const edges = $derived(dependencies(files));
  const start = $derived(
    files.some((f) => f.path === selected) ? selected : (files[0]?.path ?? ""),
  );
  const rows = $derived(
    traverse(
      edges,
      start,
      reverse,
      Math.min(8, Math.max(1, Math.floor(depth || 1))),
    ),
  );
  let graph = $state(false);
  const layout = $derived.by(() => {
    const counts: number[] = [];
    const nodes = rows.map((r) => {
      const y = counts[r.depth] ?? 0;
      counts[r.depth] = y + 1;
      return { ...r, x: 10 + 220 * r.depth, y: 10 + y * 60 };
    });
    const byPath = new Map(nodes.map((n) => [n.path, n]));
    const links = edges.flatMap((e) => {
      const a = byPath.get(reverse ? e.to : e.from),
        b = byPath.get(reverse ? e.from : e.to);
      if (!e.resolved || !a || !b) return [];
      const x = a.x + 190,
        y = a.y + 20;
      return [
        {
          inferred: e.inferred,
          d:
            "M " +
            x +
            " " +
            y +
            " C " +
            (x + 26) +
            " " +
            y +
            " " +
            (b.x - 26) +
            " " +
            (b.y + 20) +
            " " +
            b.x +
            " " +
            (b.y + 20),
        },
      ];
    });
    return {
      nodes,
      links,
      width: counts.length * 220,
      height: Math.max(...counts) * 60 + 20,
    };
  });
  const calls = $derived(
    symbol.trim()
      ? files
          .flatMap((f) =>
            (f.references?.calls ?? [])
              .filter((c) => c.name === symbol.trim())
              .map((c) => ({ path: f.path, line: c.line })),
          )
          .slice(0, 100)
      : [],
  );
  const inferred = $derived(
    edges.filter(
      (e) => e.inferred && e.resolved && (reverse ? e.to : e.from) === start,
    ),
  );
</script>

<details class="studio">
  <summary>{$w("studio.dependencies")} · JS / TS</summary>
  <div class="tools">
    <select bind:value={selected}
      >{#each files as f (f.path)}<option value={f.path}>{f.path}</option
        >{/each}</select
    >
    <button onclick={() => (reverse = !reverse)}
      >{reverse ? $w("studio.usedBy") : $w("studio.dependsOn")}</button
    >
    <input type="number" min="1" max="8" bind:value={depth} />
    <button aria-pressed={graph} onclick={() => (graph = !graph)}
      >{graph ? $w("studio.list") : $w("studio.graph")}</button
    >
  </div>
  {#if graph}
    <div style="overflow:auto;max-height:350px">
      <div
        style="position:relative"
        style:width={layout.width + "px"}
        style:height={layout.height + "px"}
      >
        <svg width={layout.width} height={layout.height} aria-hidden="true">
          {#each layout.links as link, i (i)}<path
              d={link.d}
              stroke-dasharray={link.inferred ? "5 4" : undefined}
              stroke="var(--accent)"
              fill="none"
              stroke-width="1.8"
            />{/each}
        </svg>
        {#each layout.nodes as n (n.path)}
          <div
            class="inline-controls"
            style="position:absolute;width:190px;height:40px"
            style:top={n.y + "px"}
            style:left={n.x + "px"}
          >
            <button
              class="dependencies__name"
              title={n.path}
              onclick={() => sourceView.set({ path: n.path })}>{n.path}</button
            >
            <button onclick={() => include([n.path], "full")} title={n.path}
              >+ ≈{estimateTokens(
                files.find((f) => f.path === n.path)?.text ?? "",
              )}</button
            >
          </div>{/each}
      </div>
    </div>
  {:else}
    {#each rows as row (row.path)}
      <div class="row">
        <span style:padding-left={row.depth * 10 + "px"}
          ><button onclick={() => sourceView.set({ path: row.path })}
            >{row.depth ? "↳ " : ""}{row.path}</button
          ></span
        >
        <button onclick={() => include([row.path], "full")}
          >+ ≈ {estimateTokens(
            files.find((f) => f.path === row.path)?.text ?? "",
          )}</button
        >
      </div>
    {/each}
  {/if}
  {#each inferred as edge, i (i)}
    <p>
      ≈ {$w("studio.inferredImport")} · {reverse ? edge.from : edge.to} · L{edge.line}
    </p>
  {/each}
  {#if !reverse}
    {#each edges.filter((e) => e.from === start && !e.resolved) as edge, i (i)}
      <p>? {$w("studio.unresolvedImport")} · {edge.to} · L{edge.line}</p>
    {/each}
  {/if}
  <input placeholder={$w("studio.possibleCalls")} bind:value={symbol} />
  {#each calls as c, i (i)}<button onclick={() => sourceView.set(c)}
      >≈ {c.path} · L{c.line}</button
    >{/each}
</details>

<script lang="ts">
  import DOMPurify from "dompurify";
  import {
    activeFile,
    activeProject,
    promptContext,
    editorHtml,
    inspectorOpen,
    projectTreeNodes,
    treeOrigin,
  } from "../../stores";
  import { findVariables } from "../../utils/templates";
  import { createPromptFile } from "../../utils/project/prompts";
  import { downloadBlob } from "../../utils/export/common";
  import { flatten, mask, redactDocument } from "../../utils/export/assembly";
  import { t as w } from "$lib/i18n";
  import { t } from "$lib/i18n";
  import { notifyError } from "$lib/notify";
  import { validateContext, type PromptContext } from "../../types";
  import { requestConfirm } from "../../stores/confirm";
  interface Template {
    name: string;
    category: string;
    description: string;
    content: string;
    context: PromptContext;
    project: string;
  }
  const key = "tomte:library";
  function load(): Template[] {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "[]");
    } catch {
      return [];
    }
  }
  let list = $state<Template[]>(load()),
    category = $state(""),
    description = $state(""),
    query = $state(""),
    name = $state("");
  let variables = $state<NonNullable<PromptContext["variables"]>>({});
  function save(next: Template[]) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      list = next;
    } catch (e) {
      notifyError(String(e));
    }
  }
  function clean(html: string) {
    const doc = new DOMParser().parseFromString(
      DOMPurify.sanitize(html, { ADD_ATTR: ["lines"] }),
      "text/html",
    );
    doc
      .querySelectorAll("img,pre[data-map],pre[data-type=project-tree]")
      .forEach((n) => n.remove());
    return redactDocument(doc);
  }
  function defaults(input: PromptContext["variables"] = {}) {
    return Object.fromEntries(
      Object.entries(input).map(([name, v]) => [
        name,
        {
          label: mask(v.label),
          required: v.required,
          value: /(?:password|token|secret|api[_-]?key)$/i.test(name)
            ? ""
            : mask(v.value),
        },
      ]),
    );
  }
  function cleanTemplate(item: Template): Template {
    return {
      ...item,
      name: mask(item.name),
      category: mask(item.category),
      description: mask(item.description),
      content: clean(item.content),
      context: {
        ...item.context,
        ids: [],
        variables: defaults(item.context.variables),
      },
    };
  }
  function add() {
    save([
      ...list,
      cleanTemplate({
        name: name || $activeFile?.name || "Prompt",
        category,
        description,
        content: $editorHtml,
        context: { ...$promptContext, variables },
        project: $activeProject?.id ?? "",
      }),
    ]);
  }
  async function use(item: Template) {
    const ctx = $state.snapshot(item.context);
    const known = new Set(flatten($projectTreeNodes).map((n) => n.path));
    const doc = new DOMParser().parseFromString(
      clean(item.content),
      "text/html",
    );
    const refs = Array.from(doc.querySelectorAll("span[data-source][path]"));
    const paths = [
      ...new Set([
        ...ctx.paths,
        ...refs.map((ref) => ref.getAttribute("path")!),
      ]),
    ];
    const origin = $treeOrigin;
    const projectId = $activeProject?.id;
    const mismatched =
      ctx.paths.some((path) => (ctx.origins?.[path] ?? "legacy") !== origin) ||
      refs.some(
        (ref) => (ref.getAttribute("data-origin") ?? "legacy") !== origin,
      );
    if (paths.length && (item.project !== projectId || mismatched)) {
      if (
        !(await requestConfirm({
          message:
            $w("studio.matchByPathMissingFilesWillBeFlagge") +
            " " +
            paths.map((p) => (known.has(p) ? "✓ " : "? ") + p).join(", "),
        }))
      )
        return;
      if (projectId !== $activeProject?.id || origin !== $treeOrigin) return;
      ctx.origins = Object.fromEntries(
        ctx.paths.map((path) => [path, known.has(path) ? origin : ""]),
      );
      for (const ref of refs)
        ref.setAttribute(
          "data-origin",
          known.has(ref.getAttribute("path")!) ? origin : "",
        );
    }
    await createPromptFile(item.name, {
      content: doc.body.innerHTML,
      context: { ...ctx, ids: [] },
    });
    inspectorOpen.set(false);
  }
  async function importFile(file?: File) {
    if (!file) return;
    try {
      const data: Template[] = JSON.parse(await file.text());
      if (
        !Array.isArray(data) ||
        data.some(
          (i) =>
            typeof i.name !== "string" ||
            typeof i.category !== "string" ||
            typeof i.description !== "string" ||
            typeof i.content !== "string" ||
            !Array.isArray(i.context?.paths) ||
            i.context.paths.some((p) => typeof p !== "string"),
        )
      )
        throw Error("JSON");
      for (const item of data) validateContext(item.context);
      save([...list, ...data.map((i) => cleanTemplate({ ...i, project: "" }))]);
    } catch (e) {
      notifyError(String(e));
    }
  }
</script>

<details>
  <summary>{$w("studio.templateLibrary")} · {list.length}</summary>
  <div class="tools">
    <input bind:value={name} placeholder={$activeFile?.name} /><input
      bind:value={category}
      placeholder={$w("studio.category")}
    /><input bind:value={description} placeholder={$w("studio.description")} />
  </div>
  {#each findVariables($editorHtml) as v (v)}
    {@const spec = variables[v] ?? { value: "", label: v, required: false }}
    <div class="tools">
      {v}
      <input
        placeholder={$w("studio.label")}
        value={spec.label}
        onchange={(e) =>
          (variables[v] = { ...spec, label: e.currentTarget.value })}
      />
      <input
        placeholder={$w("studio.default")}
        value={spec.value}
        onchange={(e) =>
          (variables[v] = { ...spec, value: e.currentTarget.value })}
      />
      <label
        ><input
          type="checkbox"
          checked={spec.required}
          onchange={(e) =>
            (variables[v] = { ...spec, required: e.currentTarget.checked })}
        /> *</label
      >
    </div>{/each}
  <div class="tools">
    <button onclick={add}>{$w("studio.saveTemplate")}</button>
    <button
      onclick={() =>
        downloadBlob(
          new Blob([JSON.stringify(list.map(cleanTemplate))], {
            type: "application/json",
          }),
          "tomte-templates.json",
        )}>{$t("export.button")} JSON</button
    >
    <input
      type="file"
      accept=".json"
      onchange={(e) => importFile(e.currentTarget.files?.[0])}
    />
    <input bind:value={query} placeholder={$t("quickOpen.placeholder")} />
  </div>
  {#each list as item, i (i)}
    {#if (item.category + " " + item.name + " " + item.description)
      .toLowerCase()
      .includes(query.toLowerCase())}
      <details>
        <summary>{item.category} / {item.name}</summary>
        <p>{item.description}</p>
        <pre>{new DOMParser().parseFromString(item.content, "text/html").body
            .textContent}</pre>
        <button onclick={() => use(item)}>{$w("studio.createPrompt")}</button>
        <button onclick={() => save(list.filter((_, idx) => idx !== i))}
          >{$t("common.delete")}</button
        >
      </details>{/if}
  {/each}
</details>

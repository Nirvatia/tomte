<script lang="ts">
  import { sourceView } from "../../utils/rules";
  import { logError } from "$lib/log";
  import { t } from "$lib/i18n";
  import {
    ChevronDown,
    ChevronRight,
    Eye,
    FileText,
    Folder,
    Link,
    LoaderCircle,
  } from "@lucide/svelte";

  import type { Editor } from "@tiptap/core";
  import type { TreeNode } from "../../utils/projectTree";

  import Checkbox from "../ui/Checkbox.svelte";
  import TreeNodeItem from "./TreeNodeItem.svelte";

  import {
    activeProject,
    previewFileFromTree,
    selectedProjectFilePaths,
    selectedProjectFiles,
  } from "../../stores";
  import { TREE_PAGE_SIZE } from "./constants";
  import { requestAlert } from "../../stores/confirm";

  import { fetchGithubFileContent } from "../../utils/github";

  interface Props {
    node: TreeNode;
    rangeFor?: (path: string, shift: boolean) => string[];
    depth?: number;
    editor?: Editor | null;
    /** Раскрыть папку независимо от того, что выбрал пользователь (при поиске). */
    forceOpen?: boolean;
    initiallyOpen?: boolean;
    /** Пути, отсеянные фильтром (10.6): видны, но не выбираются. */
    filteredPaths?: ReadonlySet<string> | null;
  }

  let {
    node,
    rangeFor,
    depth = 0,
    editor = null,
    forceOpen = false,
    initiallyOpen = true,
    filteredPaths = null,
  }: Props = $props();

  let userOpen = $state<boolean | null>(null);
  const storageKey = $derived(
    "tomte:tree:" + $activeProject?.id + ":" + node.path,
  );
  const isOpen = $derived.by(() => {
    if (forceOpen) return true;
    const stored = globalThis.localStorage?.getItem(storageKey);
    return userOpen ?? (stored ? stored === "1" : initiallyOpen);
  });
  let visibleLimit = $state(TREE_PAGE_SIZE);
  $effect(() => {
    if (node.children) visibleLimit = TREE_PAGE_SIZE;
  });
  let isPreviewLoading = $state(false);

  function getAllFilePaths(n: TreeNode): string[] {
    if (n.type === "file") return [n.path];
    return n.children.flatMap(getAllFilePaths);
  }

  const filePaths = $derived(
    node.type === "file" ? [node.path] : getAllFilePaths(node),
  );

  // Отсеянные фильтром файлы не участвуют в выборе папки, но остаются видны.
  const selectablePaths = $derived(
    filteredPaths
      ? filePaths.filter((path) => !filteredPaths.has(path))
      : filePaths,
  );

  const isFilteredFile = $derived(
    node.type === "file" && (filteredPaths?.has(node.path) ?? false),
  );

  const isSelectable = $derived(selectablePaths.length > 0);

  const isSelected = $derived(
    node.type === "file"
      ? !isFilteredFile && $selectedProjectFilePaths.has(node.path)
      : isSelectable &&
          selectablePaths.every((path) => $selectedProjectFilePaths.has(path)),
  );

  const isPartial = $derived(
    node.type === "directory" &&
      isSelectable &&
      !isSelected &&
      selectablePaths.some((path) => $selectedProjectFilePaths.has(path)),
  );

  function toggleSelect(event: Event) {
    event.stopPropagation();
    if (!isSelectable) return;
    if (node.type === "file") {
      if (
        $selectedProjectFiles.includes(node.path) &&
        !$selectedProjectFilePaths.has(node.path)
      ) {
        sourceView.set({ path: node.path });
        return;
      }
      const paths = rangeFor?.(
        node.path,
        "shiftKey" in event && !!event.shiftKey,
      );
      if (paths?.length) {
        selectedProjectFiles.update((current) => [
          ...new Set([...current, ...paths]),
        ]);
        return;
      }
    }
    if (isSelected) {
      const paths = new Set(selectablePaths);
      selectedProjectFiles.update((current) =>
        current.filter((path) => !paths.has(path)),
      );
    } else {
      selectedProjectFiles.update((current) => {
        const set = new Set(current);
        for (const path of selectablePaths) {
          set.add(path);
        }
        return Array.from(set);
      });
    }
  }

  async function handlePreview(event: Event) {
    event.stopPropagation();
    if (node.type !== "file") return;

    if (!node.fileRef && !node.githubRef) {
      previewFileFromTree.set({
        id: node.path,
        name: node.name,
        size: 0,
        type: "text",
      });
      return;
    }

    isPreviewLoading = true;
    try {
      let content = "";
      let size = 0;

      if (node.fileRef) {
        if (node.fileRef instanceof File) {
          content = await node.fileRef.text();
          size = node.fileRef.size;
        } else {
          const file = await (node.fileRef as FileSystemFileHandle).getFile();
          content = await file.text();
          size = file.size;
        }
      } else if (node.githubRef) {
        const githubFile = await fetchGithubFileContent(node);
        content = githubFile.content;
        size = githubFile.size;
      }

      previewFileFromTree.set({
        id: node.path,
        name: node.name,
        size,
        type: "text",
        content,
      });
    } catch (error) {
      logError("File read failed", error);
      await requestAlert({
        title: $t("tree.readError.title"),
        message: $t("tree.readError.message", {
          name: node.name,
          reason:
            error instanceof Error ? error.message : $t("common.unknownError"),
        }),
        confirmText: $t("common.ok"),
        danger: true,
      });
    } finally {
      isPreviewLoading = false;
    }
  }

  function handleInsertLink(event: Event) {
    event.stopPropagation();
    if (!editor || node.type !== "file") return;
    const linkText = `[${node.path}]`;
    editor
      .chain()
      .focus()
      .insertContent(linkText + " ")
      .run();
  }

  function toggle(event: Event) {
    event.stopPropagation();
    if (node.type === "directory") {
      userOpen = !isOpen;
      globalThis.localStorage?.setItem(storageKey, userOpen ? "1" : "0");
    }
  }
</script>

<div
  data-selectable-path={node.type === "file" && isSelectable
    ? node.path
    : undefined}
  class="node-row group flex items-center gap-1.5 border-l-2 border-transparent py-0.5 pr-2 text-ui text-[var(--text-secondary)] transition-all hover:bg-[var(--bg-light)] hover:text-[var(--text-primary)] {isSelected
    ? 'border-l-[var(--accent)] bg-[var(--accent-dim)] font-medium text-[var(--accent)]'
    : ''} {isFilteredFile ? 'text-[var(--text-dim)] line-through' : ''}"
  style="padding-left: {Math.min(depth, 6) * 13 + 13}px"
>
  <Checkbox
    checked={isSelected}
    indeterminate={isPartial}
    onToggle={toggleSelect}
    disabled={!isSelectable || isFilteredFile}
    ariaLabel={$t("tree.selectNode", { name: node.name })}
  />

  {#if node.type === "directory"}<button
      type="button"
      onclick={toggle}
      class="icon-btn node-expander"
      aria-expanded={isOpen}
      aria-label={$t(isOpen ? "tree.collapse" : "tree.expand")}
    >
      {#if isOpen}
        <ChevronDown size={14} class="text-[var(--text-tertiary)]" />
      {:else}
        <ChevronRight size={14} class="text-[var(--text-tertiary)]" />
      {/if}
    </button>{:else}<span class="w-4 shrink-0"></span>{/if}

  <div class="flex h-4 w-4 shrink-0 items-center justify-center">
    {#if node.type === "directory"}
      <Folder
        size={16}
        class="text-[var(--text-tertiary)] transition-colors group-hover:text-[var(--accent-hover)]"
      />
    {:else}
      {#if /\.(ts|js|tsx|jsx)$/i.test(node.name)}<span class="node-type"
          >{node.name.split(".").at(-1)?.toUpperCase()}</span
        >{:else}<FileText
          size={16}
          class="text-[var(--text-tertiary)] transition-colors group-hover:text-[var(--text-primary)]"
        />
      {/if}{/if}
  </div>

  <span class="flex-1 cursor-default truncate" title={node.path}
    >{node.name}</span
  >

  <button
    class="icon-btn"
    title={$t("workspace.context")}
    onclick={() =>
      sourceView.set({
        path: node.path,
        paths: node.type === "directory" ? selectablePaths : undefined,
      })}>⋯</button
  >
  {#if node.type === "file"}
    <button
      type="button"
      onclick={handleInsertLink}
      class="icon-btn opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 hover:text-[var(--accent)]"
      title={$t("tree.insertRef")}
      aria-label={$t("tree.insertRefTo", { name: node.name })}
    >
      <Link size={14} />
    </button>

    <button
      type="button"
      onclick={handlePreview}
      disabled={isPreviewLoading}
      class="icon-btn opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 disabled:pointer-events-none disabled:opacity-40"
      title={$t("tree.viewContent")}
      aria-label={$t("tree.viewContentOf", { name: node.name })}
    >
      {#if isPreviewLoading}
        <LoaderCircle size={14} class="animate-spin" />
      {:else}
        <Eye size={14} />
      {/if}
    </button>
  {/if}
</div>

{#if node.type === "directory" && isOpen && node.children.length > 0}
  <div class="node-branch">
    {#each node.children.slice(0, visibleLimit) as child (child.path)}
      <TreeNodeItem
        node={child}
        depth={depth + 1}
        {editor}
        {forceOpen}
        {initiallyOpen}
        {filteredPaths}
        {rangeFor}
      />
    {/each}
    {#if node.children.length > visibleLimit}
      <button
        type="button"
        class="btn btn-ghost btn-sm mx-4"
        onclick={() => (visibleLimit += TREE_PAGE_SIZE)}
      >
        {$t("tree.showMore", {
          count: Math.min(TREE_PAGE_SIZE, node.children.length - visibleLimit),
        })}
      </button>
    {/if}
  </div>
{/if}

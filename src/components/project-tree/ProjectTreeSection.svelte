<script lang="ts">
  import { logError } from "$lib/log";
  import TreeFilterPopover from "./TreeFilterPopover.svelte";
  import { t } from "$lib/i18n";
  import { browser } from "$app/environment";
  import { directoryPicker } from "$lib/actions/directoryPicker";

  import {
    ChevronDown,
    ChevronRight,
    CircleAlert,
    Copy,
    FileInput,
    FolderGit,
    FolderOpen,
    FolderTree,
    FolderSync,
    Search,
    LoaderCircle,
    RefreshCw,
    Trash2,
  } from "@lucide/svelte";

  import type { Editor } from "@tiptap/core";

  import Checkbox from "../ui/Checkbox.svelte";
  import TreeNodeItem from "./TreeNodeItem.svelte";

  import {
    activeProject,
    filteredTreePathSet,
    gitignoreFilterPatterns,
    projectTreeNodes,
    projectTreeRootName,
    projectTreeString,
    selectedProjectFilePaths,
    selectedProjectFiles,
  } from "../../stores";

  import {
    clearProjectTreeSource,
    restoreGithubTree,
    setProjectTreeSource,
  } from "../../utils/projectActions";
  import {
    calculateStats,
    filterTree,
    hasFileSystemAccess,
    readDirectoryRecursive,
    readDirectoryViaInput,
    readTreeFileContent,
    type TreeNode,
  } from "../../utils/projectTree";
  import { excludeFilteredPaths, parseGitignore } from "../../utils/treeFilter";

  import { requestConfirm } from "../../stores/confirm";
  import { SECTION_TOOL_BTN, TREE_PAGE_SIZE } from "./constants";
  import { getErrorMessage } from "../../utils";

  interface Props {
    editor?: Editor | null;
    onOpenGithubModal?: () => void;
  }

  let { editor = null, onOpenGithubModal = () => {} }: Props = $props();

  let isTreeSectionOpen = $state(true);
  let isLoading = $state(false);
  let error = $state<string | null>(null);
  let copied = $state(false);
  let fileInput = $state<HTMLInputElement | null>(null);
  let fileInputProjectId: string | undefined;
  let supportsFileSystem = $state(false);
  let sourceOpen = $state(false);
  const hasTree = $derived($projectTreeNodes.length > 0);
  $effect(() => {
    // Скрываем выбор источника после загрузки новой папки или репозитория.
    if ($projectTreeNodes.length) sourceOpen = false;
  });
  let includeAllEntries = $state(false);

  const hasSavedGithub = $derived(!!$activeProject?.githubConfig);

  $effect(() => {
    if (browser) {
      supportsFileSystem = hasFileSystemAccess();
    }
  });

  const stats = $derived(
    $projectTreeNodes.length === 0 ? null : calculateStats($projectTreeNodes),
  );

  // Поиск по дереву (5.6). Пока он активен, «выбрать все» действует на найденное.
  let treeQuery = $state("");
  const filtered = $derived(
    treeQuery.trim() ? filterTree($projectTreeNodes, treeQuery) : null,
  );
  const visibleNodes = $derived(filtered?.nodes ?? $projectTreeNodes);
  let visibleLimit = $state(TREE_PAGE_SIZE);
  $effect(() => {
    if (visibleNodes) visibleLimit = TREE_PAGE_SIZE;
  });
  const visiblePaths = $derived(getAllFilePaths(visibleNodes));

  // Фильтр выбора (10.6): отсеянные не участвуют в выборе.
  const selectablePaths = $derived(
    excludeFilteredPaths(visiblePaths, $filteredTreePathSet),
  );

  const totalFiles = $derived(stats?.totalFiles ?? 0);
  const selectedCount = $derived(
    excludeFilteredPaths($selectedProjectFiles, $filteredTreePathSet).length,
  );
  const selectedVisible = $derived(
    selectablePaths.filter((p) => $selectedProjectFilePaths.has(p)).length,
  );
  const isAllSelected = $derived(
    selectablePaths.length > 0 && selectedVisible === selectablePaths.length,
  );
  const isPartialSelected = $derived(
    selectedVisible > 0 && selectedVisible < selectablePaths.length,
  );

  function toggleSelectAll() {
    if (selectedVisible > 0) {
      deselectAll();
    } else {
      selectAll();
    }
  }

  function getAllFilePaths(nodes: typeof $projectTreeNodes): string[] {
    const paths: string[] = [];
    function traverse(items: typeof $projectTreeNodes) {
      for (const item of items) {
        if (item.type === "file") {
          paths.push(item.path);
        } else {
          traverse(item.children);
        }
      }
    }
    traverse(nodes);
    return paths;
  }

  function selectAll() {
    selectedProjectFiles.update((current) => [
      ...new Set([...current, ...selectablePaths]),
    ]);
  }

  function deselectAll() {
    const visible = new Set(visiblePaths);
    selectedProjectFiles.update((current) =>
      current.filter((path) => !visible.has(path)),
    );
  }

  // Правила .gitignore корня дерева: перечитываем при смене дерева.
  $effect(() => {
    const nodes = $projectTreeNodes;
    const gitignoreNode = nodes.find(
      (node) => node.type === "file" && node.path === ".gitignore",
    );
    let cancelled = false;
    if (!gitignoreNode) {
      gitignoreFilterPatterns.set([]);
      return;
    }
    void readTreeFileContent(gitignoreNode).then((content) => {
      if (cancelled) return;
      gitignoreFilterPatterns.set(content ? parseGitignore(content) : []);
    });
    return () => {
      cancelled = true;
    };
  });

  async function handlePickDirectory() {
    const projectId = $activeProject?.id;
    error = null;
    isLoading = true;

    try {
      if (supportsFileSystem) {
        const dirHandle = await window.showDirectoryPicker!({ mode: "read" });
        const nodes = await readDirectoryRecursive(
          dirHandle,
          "",
          includeAllEntries ? null : undefined,
        );
        await importDirectory(dirHandle.name, nodes, projectId);
      } else {
        fileInputProjectId = projectId;
        fileInput?.click();
      }
    } catch (err) {
      // Пользователь закрыл диалог выбора папки — это не ошибка.
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        error = getErrorMessage(err, $t("tree.errors.readFolder"));
        logError("Unexpected error", err);
      }
    } finally {
      isLoading = false;
    }
  }

  async function importDirectory(
    rootName: string,
    nodes: TreeNode[],
    projectId: string | undefined,
  ) {
    if (nodes.length === 0) {
      error = $t("tree.errors.noFolderEntries");
      return;
    }
    const fileCount = calculateStats(nodes).totalFiles;
    if (
      await setProjectTreeSource(
        { rootName, nodes, fileCount },
        { projectId, githubConfig: null },
      )
    ) {
      treeQuery = "";
    }
  }

  async function handleRestoreGithub() {
    if (!hasSavedGithub) return;
    isLoading = true;
    error = null;

    try {
      const restored = await restoreGithubTree();
      if (!restored) {
        error = $t("tree.errors.restore");
      }
    } catch (err) {
      error = getErrorMessage(err, $t("tree.errors.loadRepo"));
      logError("Unexpected error", err);
    } finally {
      isLoading = false;
    }
  }

  async function handleFileInputChange(event: Event) {
    const input = event.target as HTMLInputElement;
    const projectId = fileInputProjectId ?? $activeProject?.id;
    fileInputProjectId = undefined;
    if (!input.files?.length) {
      error = $t("tree.errors.noFolderEntries");
      return;
    }

    isLoading = true;
    error = null;

    try {
      const { nodes, rootName } = await readDirectoryViaInput(
        input.files,
        includeAllEntries ? null : undefined,
      );
      await importDirectory(rootName, nodes, projectId);
    } catch (err) {
      error = getErrorMessage(err, $t("tree.errors.readFolder"));
      logError("Unexpected error", err);
    } finally {
      isLoading = false;
      input.value = "";
    }
  }

  async function handleCopy() {
    if (!$projectTreeString) return;
    try {
      await navigator.clipboard.writeText($projectTreeString);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      error = $t("common.copyFailed");
    }
  }

  /** Убирает дерево из проекта. Файлы на диске и в репозитории не трогаем. */
  async function handleRemoveTree() {
    const confirmed = await requestConfirm({
      title: $t("tree.remove.title"),
      message: $t("tree.remove.message", { name: $projectTreeRootName }),
      confirmText: $t("common.delete"),
      cancelText: $t("common.cancel"),
      danger: true,
    });
    if (!confirmed) return;
    try {
      await clearProjectTreeSource();
    } catch (err) {
      error = getErrorMessage(err, $t("tree.remove.failed"));
      logError("Failed to remove project tree", err);
    }
  }

  function handleInsertToEditor() {
    if (!editor || !$projectTreeString) return;
    // Отдельным блоком после текущего абзаца: текст вокруг не трогаем,
    // а уже вставленное дерево обновляем на месте.
    editor.chain().focus().insertProjectTree($projectTreeString).run();
  }
</script>

<div data-tour="tree" class="tree-section mt-1">
  <div class="flex items-center pr-3">
    <button
      type="button"
      aria-expanded={isTreeSectionOpen}
      onclick={() => (isTreeSectionOpen = !isTreeSectionOpen)}
      class="tree-section-header flex w-full items-center gap-1.5 px-4 py-1.5 text-label font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-light)]"
    >
      {#if isTreeSectionOpen}
        <ChevronDown size={12} />
      {:else}
        <ChevronRight size={12} />
      {/if}
      <span>{$t("tree.section")}</span>
      <span class="ml-auto font-mono text-micro text-[var(--text-tertiary)]">
        {#if totalFiles > 0}
          {#if selectedCount > 0}
            {selectedCount}/{totalFiles}
          {:else}
            {totalFiles}
          {/if}
        {:else}
          —
        {/if}
      </span>
    </button>

    {#if hasTree && isTreeSectionOpen}
      <button
        class="icon-btn"
        class:tb-active={sourceOpen}
        type="button"
        title={$t("tree.changeSource")}
        aria-label={$t("tree.changeSource")}
        aria-expanded={sourceOpen}
        onclick={() => (sourceOpen = !sourceOpen)}
      >
        <FolderSync size={16} />
      </button>
    {:else if !hasTree && hasSavedGithub && isTreeSectionOpen}
      <button
        type="button"
        onclick={handleRestoreGithub}
        disabled={isLoading}
        class="icon-btn"
        title={$t("tree.restoreGithub")}
        aria-label={$t("tree.restoreGithub")}
      >
        <RefreshCw size={16} />
      </button>
    {/if}
  </div>
  {#if isTreeSectionOpen}
    {#if error}
      <div
        class="mx-3 mt-2 flex items-start gap-2 rounded-md bg-[var(--error)]/10 px-3 py-2 text-xs text-[var(--error)]"
      >
        <CircleAlert size={14} class="mt-0.5 shrink-0" />
        <span>{error}</span>
      </div>
    {/if}

    {#if !hasTree || sourceOpen}
      <div class="empty-source">
        <p>
          <FolderTree size={15} />{hasTree
            ? $t("tree.changeSource")
            : $t("tree.empty")}
        </p>
        <div class="flex gap-2">
          <button
            type="button"
            onclick={handlePickDirectory}
            disabled={isLoading}
            title={$t("tree.openFolder")}
            class="btn btn-outline btn-sm grow"
          >
            {#if isLoading}<LoaderCircle
                size={15}
                class="animate-spin"
              />{:else}<FolderOpen size={15} />{/if}
            {$t("tree.openFolderShort")}
          </button>
          <button
            type="button"
            onclick={onOpenGithubModal}
            class="btn btn-outline btn-sm grow"
            title={$t("tree.connectGithub")}
          >
            <FolderGit size={15} />GitHub
          </button>
        </div>
        <div
          class="mt-3 text-label text-[var(--text-secondary)]"
          title={$t("tree.includeAllEntries")}
        >
          <Checkbox
            ariaLabel={$t("tree.includeAllEntries")}
            checked={includeAllEntries}
            disabled={isLoading}
            onToggle={() => (includeAllEntries = !includeAllEntries)}
          >
            {$t("tree.includeShort")}
          </Checkbox>
        </div>
      </div>
    {/if}

    {#if hasTree}
      <div class="tree-root flex items-center gap-1">
        <Checkbox
          checked={isAllSelected}
          indeterminate={isPartialSelected}
          onToggle={toggleSelectAll}
          ariaLabel={$t("tree.selectAll")}
        />
        <span
          class="ml-1.5 min-w-0 flex-1 truncate text-ui font-semibold text-[var(--text-primary)]"
          title={$projectTreeRootName}
        >
          {$projectTreeRootName}
        </span>
        <button
          type="button"
          onclick={handleCopy}
          class="{SECTION_TOOL_BTN} {copied ? 'text-[var(--success)]' : ''}"
          title={copied ? $t("common.copiedExclaim") : $t("tree.copy")}
          aria-label={$t("tree.copy")}
        >
          {#if copied}
            <span class="text-caption font-bold">✓</span>
          {:else}
            <Copy size={16} />
          {/if}
        </button>
        <button
          type="button"
          onclick={handleInsertToEditor}
          class={SECTION_TOOL_BTN}
          title={$t("tree.insert")}
          aria-label={$t("tree.insert")}
        >
          <FileInput size={16} />
        </button>
        <button
          type="button"
          onclick={() => void handleRemoveTree()}
          class="{SECTION_TOOL_BTN} hover:!bg-[var(--error)]/10 hover:!text-[var(--error)]"
          title={$t("tree.remove.button")}
          aria-label={$t("tree.remove.button")}
        >
          <Trash2 size={16} />
        </button>
      </div>
      <div class="tree-search">
        <div class="relative flex items-center gap-2">
          <Search
            size={14}
            class="pointer-events-none absolute left-2.5 text-[var(--text-tertiary)]"
          />
          <input
            type="search"
            bind:value={treeQuery}
            onkeydown={(event) => {
              if (event.key === "Escape" && treeQuery) {
                event.stopPropagation();
                treeQuery = "";
              }
            }}
            placeholder={$t("tree.searchPlaceholder")}
            aria-label={$t("tree.search")}
            class="input flex-1 min-w-0 pl-8 text-label"
          />
          <!-- Фильтр выбора (10.6): .gitignore + пресеты + свои правила. -->
          <TreeFilterPopover />
        </div>
        {#if filtered}
          <p
            class="mt-1 text-caption text-[var(--text-tertiary)]"
            role="status"
          >
            {filtered.matches > 0
              ? $t("tree.found", { count: filtered.matches })
              : $t("common.nothingFound")}
          </p>
        {/if}
      </div>
      <div class="py-1">
        {#each visibleNodes.slice(0, visibleLimit) as node (node.path)}
          <TreeNodeItem
            {node}
            depth={0}
            {editor}
            forceOpen={!!filtered}
            initiallyOpen={totalFiles <= 1000}
            filteredPaths={$filteredTreePathSet}
          />
        {/each}
        {#if visibleNodes.length > visibleLimit}
          <button
            type="button"
            class="btn btn-ghost btn-sm mx-4"
            onclick={() => (visibleLimit += TREE_PAGE_SIZE)}
          >
            {$t("tree.showMore", {
              count: Math.min(
                TREE_PAGE_SIZE,
                visibleNodes.length - visibleLimit,
              ),
            })}
          </button>
        {/if}
      </div>
    {/if}
  {/if}

  <input
    bind:this={fileInput}
    type="file"
    multiple
    class="hidden"
    onchange={handleFileInputChange}
    oncancel={() => (fileInputProjectId = undefined)}
    use:directoryPicker
  />
</div>

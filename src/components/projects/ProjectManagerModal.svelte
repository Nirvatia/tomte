<script lang="ts">
  import { logError } from "$lib/log";
  import ModalShell from "../ui/ModalShell.svelte";
  import ProjectRow from "./ProjectRow.svelte";
  import { t } from "$lib/i18n";
  import {
    CircleAlert,
    FolderKanban,
    LoaderCircle,
    Plus,
    Search,
    Upload,
    X,
  } from "@lucide/svelte";

  import { notifyError, notifyInfo } from "$lib/notify";
  import { activeProject, isProjectManagerOpen } from "../../stores";
  import { requestAlert, requestConfirm } from "../../stores/confirm";

  import { getErrorMessage } from "../../utils";
  import { exportProjectBackup, importProjectBackup } from "../../utils/backup";
  import {
    loadProject,
    loadProjectSummaries,
    type ProjectSummary,
  } from "../../utils/projectDb";
  import {
    createNewProject,
    deleteProjectById,
    duplicateProjectById,
    flushPendingEditorSave,
    renameProjectById,
    switchProject,
  } from "../../utils/projectActions";

  let projects = $state<ProjectSummary[]>([]);
  let isLoading = $state(false);
  let searchQuery = $state("");
  let renamingProjectId = $state<string | null>(null);
  let actionInProgress = $state(false);
  let errorMessage = $state<string | null>(null);

  let isCreating = $state(false);
  let newProjectName = $state("");
  let createInput = $state<HTMLInputElement | null>(null);
  let importInput = $state<HTMLInputElement | null>(null);
  let isImporting = $state(false);

  $effect(() => {
    if ($isProjectManagerOpen) {
      void loadProjects();
      searchQuery = "";
      renamingProjectId = null;
      errorMessage = null;
      isCreating = false;
      newProjectName = "";
    }
  });

  async function loadProjects() {
    isLoading = true;
    errorMessage = null;
    try {
      projects = await loadProjectSummaries();
    } catch (error) {
      logError("Failed to load projects", error);
      projects = [];
      errorMessage = $t("projects.errors.load");
    } finally {
      isLoading = false;
    }
  }

  const filteredProjects = $derived(
    searchQuery.trim()
      ? projects.filter((p) =>
          p.name.toLowerCase().includes(searchQuery.trim().toLowerCase()),
        )
      : projects,
  );

  const suggestedName = $derived(
    $t("projects.defaultName", { n: projects.length + 1 }),
  );

  function close() {
    if (actionInProgress) return;
    isProjectManagerOpen.set(false);
  }

  // Этап 10.1. Бэкап: выгрузка проекта целиком и импорт из .tomte.zip.
  async function handleExportBackup(project: ProjectSummary) {
    if (actionInProgress) return;
    actionInProgress = true;
    try {
      // Бэкап читается из базы: сначала дописываем текст, набранный за
      // последние мгновения, иначе он не попадёт в архив.
      await flushPendingEditorSave();
      const full = await loadProject(project.id);
      if (full?.projectTreeSource && !full.githubConfig)
        notifyInfo($t("editing.localTree"));
      if (full) exportProjectBackup(full);
    } catch (error) {
      logError("Failed to export backup", error);
      notifyError(getErrorMessage(error, $t("backup.errors.export")));
    } finally {
      actionInProgress = false;
    }
  }

  async function handleImportChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file || isImporting) return;
    isImporting = true;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const project = await importProjectBackup(bytes);
      notifyInfo($t("backup.imported", { name: project.name }));
      if (project.projectTreeSource && !project.githubConfig)
        notifyInfo($t("editing.localTree"));
      await loadProjects();
    } catch (error) {
      logError("Failed to import backup", error);
      notifyError(getErrorMessage(error, $t("backup.errors.import")));
    } finally {
      isImporting = false;
    }
  }

  // Escape сначала отменяет создание проекта, потом закрывает менеджер.
  // Поле переименования обрабатывает Escape само и дальше его не пускает.
  function handleEscape() {
    if (isCreating) {
      cancelCreate();
    } else if (!actionInProgress && !renamingProjectId) {
      close();
    }
  }

  function startCreate() {
    if (actionInProgress || isCreating) return;
    errorMessage = null;
    renamingProjectId = null;
    newProjectName = suggestedName;
    isCreating = true;
    setTimeout(() => {
      createInput?.focus();
      createInput?.select();
    }, 50);
  }

  function cancelCreate() {
    isCreating = false;
    newProjectName = "";
  }

  async function submitCreate() {
    if (actionInProgress || !isCreating) return;
    if (!newProjectName.trim()) {
      cancelCreate();
      return;
    }
    actionInProgress = true;
    errorMessage = null;
    const name = newProjectName;
    try {
      await createNewProject(name);
      await loadProjects();
      cancelCreate();
    } catch (error) {
      logError("Failed to create project", error);
      errorMessage = getErrorMessage(error, $t("projects.errors.create"));
    } finally {
      actionInProgress = false;
    }
  }

  async function handleSwitch(projectId: string) {
    if (actionInProgress || renamingProjectId || isCreating) return;
    if (projectId === $activeProject?.id) {
      close();
      return;
    }
    actionInProgress = true;
    errorMessage = null;
    try {
      await switchProject(projectId);
      close();
    } catch (error) {
      logError("Failed to switch project", error);
      errorMessage = getErrorMessage(error, $t("projects.errors.switch"));
    } finally {
      actionInProgress = false;
    }
  }

  function startRename(project: ProjectSummary) {
    if (actionInProgress) return;
    errorMessage = null;
    isCreating = false;
    renamingProjectId = project.id;
  }

  async function saveRename(newName: string) {
    if (!renamingProjectId || !newName.trim()) {
      cancelRename();
      return;
    }
    if (actionInProgress) return;
    const projectId = renamingProjectId;
    actionInProgress = true;
    errorMessage = null;
    try {
      await renameProjectById(projectId, newName);
      cancelRename();
      await loadProjects();
    } catch (error) {
      logError("Failed to rename project", error);
      errorMessage = getErrorMessage(error, $t("projects.errors.rename"));
    } finally {
      actionInProgress = false;
    }
  }

  function cancelRename() {
    renamingProjectId = null;
  }

  async function handleDelete(project: ProjectSummary) {
    if (actionInProgress) return;
    if (projects.length <= 1) return;
    const confirmed = await requestConfirm({
      title: $t("projects.delete.title"),
      message: $t("projects.delete.message", { name: project.name }),
      confirmText: $t("common.delete"),
      cancelText: $t("common.cancel"),
      danger: true,
    });
    if (!confirmed) return;
    actionInProgress = true;
    errorMessage = null;
    try {
      const success = await deleteProjectById(project.id);
      if (!success) {
        await requestAlert({
          title: $t("projects.delete.blockedTitle"),
          message: $t("projects.delete.blockedMessage"),
          confirmText: $t("common.ok"),
        });
      }
      await loadProjects();
    } catch (error) {
      logError("Failed to delete project", error);
      errorMessage = getErrorMessage(error, $t("projects.errors.delete"));
    } finally {
      actionInProgress = false;
    }
  }

  async function handleDuplicate(project: ProjectSummary) {
    if (actionInProgress) return;
    actionInProgress = true;
    errorMessage = null;
    try {
      await duplicateProjectById(project.id);
      await loadProjects();
    } catch (error) {
      logError("Failed to duplicate project", error);
      errorMessage = getErrorMessage(error, $t("projects.errors.duplicate"));
    } finally {
      actionInProgress = false;
    }
  }
</script>

{#if $isProjectManagerOpen}
  <ModalShell
    label={$t("projects.manager")}
    onClose={close}
    onEscape={handleEscape}
    width="max-w-2xl"
    panelClass="flex max-h-[85vh] flex-col"
  >
    <div class="dialog-heading">
      <span class="dialog-emblem"><FolderKanban size={20} /></span>
      <div class="min-w-0 flex-1">
        <h2>
          {$t("projects.manager")}
        </h2>
        <p class="mt-0.5 text-label text-[var(--text-tertiary)]">
          {$t("common.total")}
          <strong class="font-semibold text-[var(--text-primary)]"
            >{projects.length}</strong
          >
        </p>
      </div>
      <button
        type="button"
        onclick={close}
        disabled={actionInProgress}
        class="icon-btn disabled:opacity-40"
        aria-label={$t("projects.closeManager")}
      >
        <X size={20} />
      </button>
    </div>

    <div
      class="border-b border-[var(--border)] bg-[var(--bg-medium)] px-6 py-4"
    >
      {#if isCreating}
        <div class="flex items-center gap-2">
          <input
            bind:this={createInput}
            bind:value={newProjectName}
            onkeydown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter") {
                void submitCreate();
              }
              if (event.key === "Escape") {
                // Обработано здесь: каркас модалки не закроет менеджер.
                event.preventDefault();
                cancelCreate();
              }
            }}
            type="text"
            placeholder={$t("projects.newNamePlaceholder")}
            class="input min-w-0 w-full"
            maxlength="100"
            aria-label={$t("projects.newName")}
          />
          <button
            type="button"
            onclick={() => void submitCreate()}
            disabled={actionInProgress || !newProjectName.trim()}
            class="btn btn-primary btn-md shrink-0"
          >
            {#if actionInProgress}
              <LoaderCircle size={14} class="animate-spin" />
            {:else}
              <Plus size={14} />
            {/if}
            {$t("common.create")}
          </button>
          <button
            type="button"
            onclick={cancelCreate}
            disabled={actionInProgress}
            class="btn btn-outline btn-md shrink-0"
          >
            {$t("common.cancel")}
          </button>
        </div>
      {:else}
        <div class="flex flex-wrap items-center gap-2">
          <div class="relative min-w-40 flex-1 max-sm:basis-full">
            <Search
              size={15}
              class="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]"
            />
            <input
              type="text"
              bind:value={searchQuery}
              placeholder={$t("projects.searchPlaceholder")}
              class="input w-full pl-9"
              aria-label={$t("projects.search")}
            />
          </div>
          <button
            type="button"
            onclick={() => importInput?.click()}
            disabled={actionInProgress || isImporting}
            class="btn btn-outline btn-md shrink-0"
            title={$t("backup.import")}
            aria-label={$t("backup.import")}
          >
            {#if isImporting}
              <LoaderCircle size={14} class="animate-spin" />
            {:else}
              <Upload size={14} />
            {/if}
          </button>
          <input
            bind:this={importInput}
            type="file"
            accept=".zip,application/zip"
            class="hidden"
            onchange={(event) => void handleImportChange(event)}
            aria-label={$t("backup.import")}
          />
          <button
            type="button"
            onclick={startCreate}
            disabled={actionInProgress}
            class="btn btn-primary btn-md shrink-0"
          >
            <Plus size={14} />
            {$t("projects.new")}
          </button>
        </div>
      {/if}
    </div>

    {#if errorMessage}
      <div
        class="flex items-start gap-2 border-b border-[var(--error)]/30 bg-[var(--error)]/10 px-6 py-3 text-xs text-[var(--error)]"
      >
        <CircleAlert size={14} class="mt-0.5 shrink-0" />
        <span>{errorMessage}</span>
      </div>
    {/if}

    <div class="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
      {#if isLoading}
        <div class="flex flex-col items-center justify-center py-16">
          <LoaderCircle size={32} class="animate-spin text-[var(--accent)]" />
          <p class="mt-3 text-sm text-[var(--text-tertiary)]">
            {$t("projects.loading")}
          </p>
        </div>
      {:else if filteredProjects.length === 0}
        <div class="py-16 text-center">
          <FolderKanban size={40} class="mx-auto mb-3 text-[var(--text-dim)]" />
          <p class="text-sm font-medium text-[var(--text-secondary)]">
            {searchQuery.trim()
              ? $t("common.nothingFound")
              : $t("projects.empty")}
          </p>
          {#if searchQuery.trim()}
            <p class="mt-1 text-xs text-[var(--text-tertiary)]">
              {$t("projects.tryQuery")}
            </p>
          {/if}
        </div>
      {:else}
        <div class="space-y-2">
          {#each filteredProjects as project (project.id)}
            <ProjectRow
              {project}
              isActive={$activeProject?.id === project.id}
              isRenaming={renamingProjectId === project.id}
              busy={actionInProgress}
              canDelete={projects.length > 1}
              onSwitch={() => handleSwitch(project.id)}
              onStartRename={() => startRename(project)}
              onSaveRename={saveRename}
              onCancelRename={cancelRename}
              onDuplicate={() => handleDuplicate(project)}
              onExport={() => handleExportBackup(project)}
              onDelete={() => handleDelete(project)}
            />
          {/each}
        </div>
      {/if}
    </div>
  </ModalShell>
{/if}

<script lang="ts">
  import { formatRelativeTime, t } from "$lib/i18n";
  import {
    Copy,
    Download,
    FileText,
    FolderTree,
    Paperclip,
    Pencil,
    Trash2,
  } from "@lucide/svelte";

  import { autofocus } from "$lib/actions/autofocus";
  import { formatFileSize } from "../../utils";
  import type { ProjectSummary } from "../../utils/projectDb";

  /**
   * Строка проекта в менеджере (этап 15.2): переключение по клику,
   * переименование на месте, копия, бэкап, удаление.
   */
  interface Props {
    project: ProjectSummary;
    isActive: boolean;
    isRenaming: boolean;
    busy: boolean;
    /** Последний проект удалить нельзя. */
    canDelete: boolean;
    onSwitch: () => void;
    onStartRename: () => void;
    onSaveRename: (name: string) => void;
    onCancelRename: () => void;
    onDuplicate: () => void;
    onExport: () => void;
    onDelete: () => void;
  }

  let {
    project,
    isActive,
    isRenaming,
    busy,
    canDelete,
    onSwitch,
    onStartRename,
    onSaveRename,
    onCancelRename,
    onDuplicate,
    onExport,
    onDelete,
  }: Props = $props();

  let renameValue = $state("");

  // Начало переименования: поле получает текущее имя.
  $effect(() => {
    if (isRenaming) renameValue = project.name;
  });

  /** Кнопки строки не должны переключать проект кликом по самой строке. */
  function action(handler: () => void) {
    return (event: MouseEvent) => {
      event.stopPropagation();
      handler();
    };
  }
</script>

<div
  class="project-card {isActive ? 'surface-selected' : 'project-entry__idle'}"
  onclick={onSwitch}
  onkeydown={(event) => {
    // Только когда фокус на самой строке: Enter и пробел на её кнопках
    // раньше гасились здесь и переключали проект вместо действия.
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSwitch();
    }
  }}
  role="button"
  tabindex="0"
  aria-label={$t(isActive ? "projects.activeProject" : "projects.switchTo", {
    name: project.name,
  })}
>
  {#if isRenaming}
    <input
      use:autofocus
      bind:value={renameValue}
      onblur={() => onSaveRename(renameValue)}
      onkeydown={(event) => {
        // Escape и Enter — для поля: менеджер и строка их не получают.
        event.stopPropagation();
        if (event.key === "Enter") onSaveRename(renameValue);
        if (event.key === "Escape") onCancelRename();
      }}
      onclick={(event) => event.stopPropagation()}
      class="input input-sm project-entry__name-input"
      maxlength="100"
    />
  {:else}
    <div class="inline-pair">
      {#if isActive}
        <span class="project-entry__indicator" aria-hidden="true"></span>
      {/if}
      <span class="project-entry__title">
        {project.name}
      </span>
      {#if isActive}
        <span class="project-entry__badge">
          {$t("projects.active")}
        </span>
      {/if}
    </div>
  {/if}

  <div class="project-entry__meta">
    <span class="inline-detail">
      <FileText size={12} />
      {$t("projects.prompts", { count: project.fileCount })}
    </span>
    <span class="inline-detail">
      <Paperclip size={12} />
      {$t("projects.attachments", { count: project.attachmentCount })}
    </span>
    {#if project.hasTree}
      <span class="inline-detail">
        <FolderTree size={12} />
        {$t("projects.hasTree")}
      </span>
    {/if}
    <span class="monospace">{formatFileSize(project.totalSize)}</span>
    <span>·</span>
    <span>{formatRelativeTime(project.updatedAt)}</span>
  </div>

  {#if !isRenaming}
    <div class="project-actions">
      <button
        type="button"
        onclick={action(onStartRename)}
        disabled={busy}
        class="project-entry__action project-entry__normal"
        title={$t("common.rename")}
        aria-label={$t("projects.renameProject", { name: project.name })}
      >
        <Pencil size={13} />
      </button>
      <button
        type="button"
        onclick={action(onDuplicate)}
        disabled={busy}
        class="project-entry__action project-entry__normal"
        title={$t("common.duplicate")}
        aria-label={$t("projects.duplicateProject", { name: project.name })}
      >
        <Copy size={13} />
      </button>
      <button
        type="button"
        onclick={action(onExport)}
        disabled={busy}
        class="project-entry__action project-entry__normal"
        title={$t("backup.exportOne")}
        aria-label={$t("backup.exportOne")}
      >
        <Download size={13} />
      </button>
      <button
        type="button"
        onclick={action(onDelete)}
        disabled={!canDelete || busy}
        class="project-entry__action project-entry__remove"
        title={canDelete ? $t("common.delete") : $t("projects.delete.lastHint")}
        aria-label={$t("projects.deleteProject", { name: project.name })}
      >
        <Trash2 size={13} />
      </button>
    </div>
  {/if}
</div>

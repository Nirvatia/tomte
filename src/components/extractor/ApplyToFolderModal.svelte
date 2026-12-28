<script lang="ts">
  import { t } from "$lib/i18n";
  import { FolderOutput, LoaderCircle } from "@lucide/svelte";
  import { onMount } from "svelte";

  import ModalShell from "../ui/ModalShell.svelte";
  import Checkbox from "../ui/Checkbox.svelte";

  import { notifyError, notifyInfo } from "$lib/notify";
  import { requestConfirm } from "../../stores/confirm";
  import { downloadBlob } from "../../utils/export/common";
  import {
    pickWritableFolder,
    planFolderWrite,
    guardedWrite,
    fileAccessError,
    prepareWrite,
    type ComparedFile,
    type PlanInput,
    type WritePlanItem,
  } from "../../utils/fileWriter";

  /**
   * Этап 10.5. Запись извлечённых файлов в выбранную папку:
   * сначала план (новые/изменённые с размером правок), потом запись.
   */
  interface Props {
    files: PlanInput[];
    onClose: () => void;
  }

  let { files, onClose }: Props = $props();

  type Failure = { path: string; reason: string };
  let journal = $state<WritePlanItem[]>([]);
  let restored = $state<string[]>([]);
  let failures = $state<Failure[]>([]);
  let rollbackFailures = $state<Failure[]>([]);
  let done = $state(false);
  let folderName = $state("");
  let plan = $state<ComparedFile[]>([]);
  let isWriting = $state(false);
  let folderHandle: FileSystemDirectoryHandle | null = null;

  const rows = $derived(
    plan.map((file) => ({ file, result: prepareWrite(file) })),
  );
  const selected = $derived(
    rows.flatMap(({ result }) => (result ? [result] : [])),
  );
  const pending = $derived(
    plan.filter(
      (file) =>
        (file.status === "conflict" && !file.duplicate) ||
        failures.some((e) => e.path === file.path),
    ),
  );

  function toggle(file: ComparedFile, selected: boolean) {
    for (const block of file.blocks)
      if (block.added || block.removed) block.selected = selected;
  }

  async function refreshPlan() {
    if (!folderHandle || isWriting || !pending.length) return;
    isWriting = true;
    try {
      const fresh = await planFolderWrite(
        folderHandle,
        pending.map((f) => ({ name: f.path, code: f.content })),
      );
      for (const file of fresh) toggle(file, false);
      const refreshed = new Map(fresh.map((file) => [file.path, file]));
      plan = done
        ? fresh
        : plan.map((file) => refreshed.get(file.path) ?? file);
      failures = [];
      done = false;
    } catch (error) {
      notifyError(fileAccessError(error));
    } finally {
      isWriting = false;
    }
  }

  async function rollback() {
    if (!folderHandle || isWriting) return;
    isWriting = true;
    rollbackFailures = [];
    try {
      for (const item of [...journal].reverse()) {
        try {
          await guardedWrite(folderHandle, item, true);
          journal = journal.filter((f) => f.path !== item.path);
          restored.push(item.path);
        } catch (error) {
          rollbackFailures.push({
            path: item.path,
            reason: fileAccessError(error),
          });
        }
      }
    } finally {
      isWriting = false;
    }
  }

  onMount(() => {
    void (async () => {
      let dir: FileSystemDirectoryHandle | null = null;
      try {
        dir = await pickWritableFolder();
      } catch (error) {
        notifyError(fileAccessError(error) || $t("extractor.applyPickError"));
        onClose();
        return;
      }
      if (!dir) {
        onClose();
        return;
      }
      folderName = dir.name;
      try {
        plan = await planFolderWrite(dir, files);
      } catch (e) {
        notifyError(String(e));
        onClose();
        return;
      }
      folderHandle = dir;
    })();
  });

  async function handleWrite() {
    if (!folderHandle || isWriting || done || !selected.length) return;
    const batch = selected;
    const clearing = batch.filter((item) => !item.content.trim());
    isWriting = true;
    try {
      if (
        clearing.length &&
        !(await requestConfirm({
          title: $t("extractor.applyClear"),
          message:
            $t("extractor.applyClearWarning") +
            "\n\n" +
            clearing.map((f) => f.path).join("\n"),
          confirmText: $t("extractor.applyClearConfirm"),
          danger: true,
        }))
      )
        return;
      failures = [];
      let written = 0;
      for (const item of batch) {
        try {
          await guardedWrite(folderHandle, item, false, {
            allowClear: clearing.includes(item),
          });
          journal.push(item);
          written++;
        } catch (error) {
          failures.push({
            path: item.path,
            reason: fileAccessError(error) || $t("extractor.applyWriteError"),
          });
        }
      }
      if (written) notifyInfo($t("extractor.applyDone", { count: written }));
      done = true;
    } finally {
      isWriting = false;
    }
  }
</script>

<ModalShell
  label={$t("extractor.applyTitle")}
  onClose={isWriting ? () => {} : onClose}
  width="max-w-2xl"
  panelClass="max-h-[90dvh]"
>
  <div
    class="flex items-center justify-between border-b border-[var(--border)] px-6 py-4"
  >
    <h2
      class="flex items-center gap-2 text-lg font-bold text-[var(--text-primary)]"
    >
      <FolderOutput size={18} class="text-[var(--accent)]" />
      {$t("extractor.applyTitle")}
    </h2>
    <span class="font-mono text-caption text-[var(--text-tertiary)]">
      {folderName ? $t("extractor.applyFolder", { name: folderName }) : ""}
    </span>
  </div>

  {#if plan.length === 0}
    <div
      class="flex items-center justify-center gap-2 px-6 py-10 text-sm text-[var(--text-tertiary)]"
    >
      <LoaderCircle size={16} class="animate-spin" />
    </div>
  {:else}
    <ul class="max-h-[50vh] overflow-y-auto py-2">
      {#each rows as { file: item, result } (item.path)}
        {@const partial =
          !!result &&
          (result.added !== item.added || result.removed !== item.removed)}
        <li class="flex items-center gap-3 px-6 py-1.5">
          {#if !item.blocks.length}
            <span class="w-4"></span>
          {:else}
            <Checkbox
              disabled={done || isWriting}
              checked={!!result && !partial}
              indeterminate={partial}
              onToggle={() => toggle(item, !result || partial)}
              ariaLabel={item.path}
            />
          {/if}
          <span
            class="min-w-0 flex-1 truncate font-mono text-label text-[var(--text-primary)]"
          >
            {item.path}
          </span>
          {#if item.status === "conflict"}<span
              class="text-xs text-[var(--error)]">{item.reason}</span
            >
          {:else if item.status === "new"}
            <span class="chip accent shrink-0"
              >{item.blocks.length
                ? $t("extractor.applyNew")
                : $t("extractor.applySkipEmpty")}</span
            >
          {:else if item.status === "changed"}
            <span class="chip shrink-0 text-[var(--warning)]">
              {$t("extractor.applyChanges", {
                added: result?.added ?? 0,
                removed: result?.removed ?? 0,
              })}
            </span>
          {:else}
            <span class="chip shrink-0">{$t("extractor.applySame")}</span>
          {/if}
        </li>

        {#if item.blocks.length}
          <li class="px-6 pb-2">
            <details>
              <summary class="cursor-pointer break-all text-xs"
                >Diff · {item.path}</summary
              >
              {#each item.blocks as block, i (i)}
                {#if block.added || block.removed}
                  <label
                    class="my-1 flex cursor-pointer items-start gap-2 rounded-md bg-[var(--bg-medium)] p-2 text-xs"
                  >
                    <input
                      type="checkbox"
                      class="mt-0.5 shrink-0"
                      disabled={done || isWriting}
                      aria-label={$t("extractor.applyBlock", {
                        index: i + 1,
                        path: item.path,
                      })}
                      bind:checked={block.selected}
                    />
                    <span
                      class="min-w-0 flex-1 font-mono whitespace-pre-wrap break-all"
                    >
                      {#if block.removed}<span class="block text-[var(--error)]"
                          >− {block.before}</span
                        >{/if}
                      {#if block.added}<span class="block text-[var(--success)]"
                          >+ {block.after}</span
                        >{/if}
                    </span>
                  </label>
                {:else}
                  <pre
                    class="pl-8 text-xs whitespace-pre-wrap break-all text-[var(--text-secondary)]">{block.before}</pre>
                {/if}
              {/each}
            </details>
          </li>
        {/if}
      {/each}
    </ul>

    {#if pending.length}
      <button
        class="btn btn-outline btn-md"
        disabled={isWriting}
        onclick={refreshPlan}>{$t("studio.retryDiff")}</button
      >
    {/if}
    {#if journal.length || restored.length}
      <div class="space-y-2 px-6 py-2 text-caption">
        <div class="max-h-24 overflow-auto break-all" role="status">
          {#each restored as path (path)}<p>
              {$t("extractor.applyRestored", { path })}
            </p>{/each}
          {#each journal as item (item.path)}<p>✓ {item.path}</p>{/each}
        </div>
        {#if journal.length}
          <p class="text-[var(--text-secondary)]">
            {$t("extractor.applyUndoHint")}
          </p>
          <div class="flex flex-wrap gap-2">
            <button
              class="btn btn-outline btn-md"
              disabled={isWriting}
              onclick={rollback}>{$t("common.undo")}</button
            >
            <button
              class="btn btn-outline btn-md"
              disabled={isWriting}
              onclick={() =>
                downloadBlob(
                  new Blob(
                    [
                      JSON.stringify({
                        written: journal,
                        failures,
                        restored,
                        rollbackFailures,
                      }),
                    ],
                    {
                      type: "application/json",
                    },
                  ),
                  "tomte-rollback.json",
                )}>{$t("studio.downloadBackup")}</button
            >
          </div>
        {/if}
      </div>
    {/if}
    {#if failures.length || rollbackFailures.length}
      <ul
        class="max-h-28 overflow-auto bg-[var(--error)]/10 px-6 py-2 text-caption break-all text-[var(--error)]"
        role="alert"
      >
        {#each failures as failure (failure.path)}
          <li>{failure.path}: {failure.reason}</li>
        {/each}
        {#each rollbackFailures as failure (failure.path)}
          <li>
            {$t("extractor.applyRollbackError")} · {failure.path}: {failure.reason}
          </li>
        {/each}
      </ul>
    {/if}

    <div
      class="flex justify-end gap-2 border-t border-[var(--border)] px-6 py-4"
    >
      <button
        type="button"
        class="btn btn-outline btn-md"
        onclick={onClose}
        disabled={isWriting}
      >
        {done || journal.length ? $t("common.close") : $t("common.cancel")}
      </button>
      {#if !done}<button
          type="button"
          class="btn btn-primary btn-md"
          onclick={() => void handleWrite()}
          disabled={isWriting || selected.length === 0}
        >
          {#if isWriting}
            <LoaderCircle size={14} class="animate-spin" />
            {$t("extractor.applyWriting")}
          {:else}
            {$t("extractor.applyWrite", { count: selected.length })}
          {/if}
        </button>{/if}
    </div>
  {/if}
</ModalShell>

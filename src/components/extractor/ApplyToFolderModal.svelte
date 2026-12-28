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
  width="dialog-medium"
  panelClass="apply-files__panel"
>
  <div class="apply-files__header dialog-top">
    <h2 class="dialog-headline">
      <FolderOutput size={18} class="tone--accent" />
      {$t("extractor.applyTitle")}
    </h2>
    <span class="shortcut-hint">
      {folderName ? $t("extractor.applyFolder", { name: folderName }) : ""}
    </span>
  </div>

  {#if plan.length === 0}
    <div class="apply-files__loading dialog-padded">
      <LoaderCircle size={16} class="is-spinning" />
    </div>
  {:else}
    <ul class="apply-files__list">
      {#each rows as { file: item, result } (item.path)}
        {@const partial =
          !!result &&
          (result.added !== item.added || result.removed !== item.removed)}
        <li class="apply-files__row">
          {#if !item.blocks.length}
            <span class="apply-files__spacer"></span>
          {:else}
            <Checkbox
              disabled={done || isWriting}
              checked={!!result && !partial}
              indeterminate={partial}
              onToggle={() => toggle(item, !result || partial)}
              ariaLabel={item.path}
            />
          {/if}
          <span class="apply-files__name">
            {item.path}
          </span>
          {#if item.status === "conflict"}<span class="apply-files__error"
              >{item.reason}</span
            >
          {:else if item.status === "new"}
            <span class="chip accent fixed-size"
              >{item.blocks.length
                ? $t("extractor.applyNew")
                : $t("extractor.applySkipEmpty")}</span
            >
          {:else if item.status === "changed"}
            <span class="chip apply-files__warning">
              {$t("extractor.applyChanges", {
                added: result?.added ?? 0,
                removed: result?.removed ?? 0,
              })}
            </span>
          {:else}
            <span class="chip fixed-size">{$t("extractor.applySame")}</span>
          {/if}
        </li>

        {#if item.blocks.length}
          <li class="apply-files__details dialog-padded">
            <details>
              <summary class="apply-files__summary">Diff · {item.path}</summary>
              {#each item.blocks as block, i (i)}
                {#if block.added || block.removed}
                  <label class="apply-files__change">
                    <input
                      type="checkbox"
                      class="message-icon"
                      disabled={done || isWriting}
                      aria-label={$t("extractor.applyBlock", {
                        index: i + 1,
                        path: item.path,
                      })}
                      bind:checked={block.selected}
                    />
                    <span class="apply-files__diff">
                      {#if block.removed}<span class="apply-files__removed"
                          >− {block.before}</span
                        >{/if}
                      {#if block.added}<span class="apply-files__added"
                          >+ {block.after}</span
                        >{/if}
                    </span>
                  </label>
                {:else}
                  <pre class="apply-files__content">{block.before}</pre>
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
      <div class="apply-files__results dialog-padded">
        <div class="apply-files__messages" role="status">
          {#each restored as path (path)}<p>
              {$t("extractor.applyRestored", { path })}
            </p>{/each}
          {#each journal as item (item.path)}<p>✓ {item.path}</p>{/each}
        </div>
        {#if journal.length}
          <p class="tone-secondary">
            {$t("extractor.applyUndoHint")}
          </p>
          <div class="action-group">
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
      <ul class="apply-files__errors dialog-padded" role="alert">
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

    <div class="apply-files__footer dialog-bottom">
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
            <LoaderCircle size={14} class="is-spinning" />
            {$t("extractor.applyWriting")}
          {:else}
            {$t("extractor.applyWrite", { count: selected.length })}
          {/if}
        </button>{/if}
    </div>
  {/if}
</ModalShell>

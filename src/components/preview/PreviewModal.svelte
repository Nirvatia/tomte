<script lang="ts">
  import ModalShell from "../ui/ModalShell.svelte";
  import { t } from "$lib/i18n";
  import {
    CircleAlert,
    Copy,
    FileText,
    Image as ImageIcon,
    X,
  } from "@lucide/svelte";
  import { selectedFileIds, isPreviewOpen } from "../../stores";
  import { buildPreviewHtml } from "../../utils/preview";
  import {
    assemble,
    excludeIssue,
    filled,
    rememberPreview,
    type Issue,
  } from "../../utils/export/assembly";
  import { t as w } from "$lib/i18n";
  import { promptContext } from "../../stores";
  let issues = $state.raw<Issue[]>([]);
  let acknowledged = $state(false);
  let hidden = $state(false);
  let reload = $state(0);
  let editorHtml = $state("");
  import TemplateFillModal from "../templates/TemplateFillModal.svelte";
  let variablesOpen = $state(false);
  import { rememberValues, rememberedValues } from "../../utils/templates";
  import { findVariables } from "../../utils/templates";
  import type { ExportFile } from "../../types";
  import { getErrorMessage } from "../../utils";
  import { notifyError } from "$lib/notify";

  interface Props {
    editorHtml?: string;
  }

  let { editorHtml: raw = "" }: Props = $props();

  let files = $state.raw<ExportFile[] | null>(null);
  let error = $state("");
  let markdown = $state<string | null>(null);
  let showMarkdown = $state(false);
  let copied = $state(false);
  const previewData = $derived(files && buildPreviewHtml(editorHtml, files));
  $effect(() => {
    if (!$isPreviewOpen) return;
    void reload;
    acknowledged = false;
    issues = [];
    files = null;
    error = "";
    markdown = null;
    showMarkdown = false;
    copied = false;
    let cancelled = false;
    assemble(
      filled(raw),
      "md",
      { ...$promptContext, ids: [...$selectedFileIds] },
      hidden,
    )
      .then((result) => {
        if (!cancelled) {
          files = result.files;
          issues = result.issues;
          editorHtml = result.html;
          markdown = result.markdown;
          rememberPreview(result);
        }
      })
      .catch((reason) => {
        if (!cancelled) error = getErrorMessage(reason, $t("common.retry"));
      });
    return () => {
      cancelled = true;
      files = null;
      markdown = null;
    };
  });
  function toggleMarkdown() {
    if (!files) return;
    showMarkdown = !showMarkdown;
  }
  async function copyMarkdown() {
    if (
      markdown === null ||
      issues.some((i) => i.fatal) ||
      (issues.length && !acknowledged)
    )
      return;
    try {
      await navigator.clipboard.writeText(markdown);
      copied = true;
    } catch {
      notifyError($t("common.copyFailed"));
    }
  }

  function close() {
    hidden = false;
    isPreviewOpen.set(false);
  }
</script>

{#if $isPreviewOpen}
  <ModalShell
    label={$t("preview.dialog")}
    onClose={close}
    width="max-w-5xl"
    panelClass="flex max-h-[90vh] flex-col"
  >
    <div class="dialog-heading">
      <span class="dialog-emblem"><FileText size={20} /></span>
      <div class="min-w-0 flex-1">
        <h2>
          {$t("preview.title")}
        </h2>
        <p class="mt-0.5 text-label text-[var(--text-tertiary)]">
          {$t("preview.files")}
          <strong class="font-semibold text-[var(--text-primary)]">
            {previewData?.stats.totalFiles ?? "…"}
          </strong>
        </p>
      </div>
      <button
        type="button"
        onclick={close}
        class="icon-btn"
        aria-label={$t("extractor.closePreview")}
      >
        <X size={20} />
      </button>
    </div>

    {#if error}
      <p class="p-6 text-[var(--error)]" role="alert">{error}</p>
    {:else if !previewData}
      <p class="p-6" role="status">{$t("common.loading")}</p>
    {:else}
      {#if issues.length}
        <div class="studio shrink-0" style="max-height:24vh">
          {#each issues as issue, idx (idx)}<div class="row">
              <span>{issue.text}</span
              >{#if !issue.excludedRef && (issue.path || issue.id)}<button
                  onclick={() => {
                    excludeIssue(issue);
                    reload++;
                  }}>{$t("editing.exclude")}</button
                >{/if}
            </div>{/each}
          {#if issues.some((i) => i.secret) && !hidden}<button
              onclick={() => (hidden = true)}
              >{$w("studio.redactOutput")}</button
            >{/if}
          {#if !issues.some((i) => i.fatal)}<label
              ><input type="checkbox" bind:checked={acknowledged} />
              {$w("studio.copyDespiteWarnings")}</label
            >{/if}
        </div>
      {/if}
      {#if findVariables(raw).length}<button
          class="btn btn-outline"
          onclick={() => (variablesOpen = true)}>{$t("templates.title")}</button
        >{/if}
      {#if findVariables(editorHtml).length}
        <p class="px-6 pt-3 text-label text-[var(--warning)]">
          {$t("workspace.variables")}
        </p>
      {/if}
      <div
        class="shrink-0 border-b border-[var(--border)] bg-[var(--bg-medium)] px-6 py-3"
      >
        <div class="flex flex-wrap gap-2">
          <div
            class="inline-flex items-center gap-1.5 rounded-md bg-[var(--bg-dark)] px-2.5 py-1.5 font-mono text-xs"
          >
            <ImageIcon size={13} class="text-[var(--accent-hover)]" />
            <span class="text-[var(--text-tertiary)]">
              {$t("preview.usedImages")}
              <strong class="font-semibold text-[var(--text-primary)]">
                {previewData.stats.usedImages}
              </strong>
            </span>
          </div>

          {#if previewData.stats.unusedImages > 0}
            <div
              class="inline-flex items-center gap-1.5 rounded-md bg-[var(--warning)]/10 px-2.5 py-1.5 font-mono text-xs"
            >
              <CircleAlert size={13} class="text-[var(--warning)]" />
              <span class="text-[var(--text-tertiary)]">
                {$t("preview.noPlaceholder")}
                <strong class="font-semibold text-[var(--accent-hover)]">
                  {previewData.stats.unusedImages}
                </strong>
              </span>
            </div>
          {/if}

          <div
            class="inline-flex items-center gap-1.5 rounded-md bg-[var(--bg-dark)] px-2.5 py-1.5 font-mono text-xs"
          >
            <FileText size={13} class="text-[var(--success)]" />
            <span class="text-[var(--text-tertiary)]">
              {$t("preview.usedFiles")}
              <strong class="font-semibold text-[var(--text-primary)]">
                {previewData.stats.usedFiles}
              </strong>
            </span>
          </div>

          {#if previewData.stats.attachedTexts > 0}
            <div
              class="inline-flex items-center gap-1.5 rounded-md bg-[var(--success)]/10 px-2.5 py-1.5 font-mono text-xs"
            >
              <FileText size={13} class="text-[var(--success)]" />
              <span class="text-[var(--text-tertiary)]">
                {$t("preview.appended")}
                <strong class="font-semibold text-[var(--success)]">
                  {previewData.stats.attachedTexts}
                </strong>
              </span>
            </div>
          {/if}
        </div>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto bg-[var(--bg-darkest)] p-6">
        {#if showMarkdown}
          <pre
            class="whitespace-pre-wrap break-words font-mono text-ui leading-relaxed text-[var(--text-primary)]">{markdown}</pre>
        {:else if !editorHtml.trim() && previewData.stats.totalFiles === 0}
          <div
            class="flex h-full flex-col items-center justify-center py-16 text-center"
          >
            <FileText
              size={44}
              class="mb-3 text-[var(--text-tertiary)] opacity-40"
            />
            <p class="text-sm font-medium text-[var(--text-secondary)]">
              {$t("preview.empty")}
            </p>
            <p class="mt-1.5 text-xs text-[var(--text-tertiary)]">
              {$t("preview.emptyHint")}
            </p>
          </div>
        {:else}
          <div class="preview-content mx-auto max-w-4xl p-4">
            <!-- HTML редактора идёт из схемы Tiptap, имена и содержимое вложений
                 экранирует buildPreviewHtml. -->
            <!-- eslint-disable-next-line svelte/no-at-html-tags -->
            {@html previewData.html}
          </div>
        {/if}
      </div>
      <div
        class="flex shrink-0 justify-end gap-2 border-t border-[var(--border)]"
      >
        {#if showMarkdown}<button
            type="button"
            class="btn btn-outline btn-md"
            onclick={copyMarkdown}
            disabled={issues.some((i) => i.fatal) ||
              (issues.length > 0 && !acknowledged)}
            ><Copy size={15} />{$t(
              copied ? "common.copied" : "common.copy",
            )}</button
          >{/if}
        <button
          type="button"
          class="btn btn-primary btn-md"
          onclick={toggleMarkdown}
          >{showMarkdown ? $t("toolbar.preview") : "Markdown"}</button
        >
      </div>
    {/if}
  </ModalShell>
{/if}

{#if variablesOpen}
  <TemplateFillModal
    variables={findVariables(raw)}
    initial={rememberedValues(findVariables(raw))}
    onSubmit={(values) => {
      rememberValues(values);
      variablesOpen = false;
      reload++;
    }}
    onCancel={() => (variablesOpen = false)}
  />
{/if}

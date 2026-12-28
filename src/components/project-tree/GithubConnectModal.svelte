<script lang="ts">
  import { logError } from "$lib/log";
  import ModalShell from "../ui/ModalShell.svelte";
  import { t } from "$lib/i18n";
  import { X, FolderGit, LoaderCircle } from "@lucide/svelte";

  import type { GithubRepoConfig } from "../../utils/github";
  import {
    fetchGithubTree,
    parseGithubUrl,
    keepRepoAccess,
  } from "../../utils/github";

  import { activeProject } from "../../stores";

  import { calculateStats } from "../../utils/projectTree";
  import { getErrorMessage } from "../../utils";
  import { setProjectTreeSource } from "../../utils/projectActions";

  interface Props {
    isOpen?: boolean;
    onClose?: () => void;
  }

  let { isOpen = false, onClose = () => {} }: Props = $props();

  let githubUrl = $state("");
  let githubBranch = $state("main");
  let githubToken = $state("");
  let isLoading = $state(false);
  let error = $state<string | null>(null);

  $effect(() => {
    if (isOpen) {
      const config = $activeProject?.githubConfig;
      if (config) {
        githubUrl = `https://github.com/${config.owner}/${config.repo}`;
        githubBranch = config.branch;
        githubToken = config.token || "";
      } else {
        githubUrl = "";
        githubBranch = "main";
        githubToken = "";
      }
      error = null;
    }
  });

  async function handleConnect() {
    const projectId = $activeProject?.id;
    const prior = $activeProject?.githubConfig;
    const parsed = parseGithubUrl(githubUrl);
    if (!parsed) {
      error = $t("github.badUrl");
      return;
    }

    error = null;
    isLoading = true;

    try {
      const config: GithubRepoConfig = {
        owner: parsed.owner,
        repo: parsed.repo,
        branch: githubBranch || "main",
        token: githubToken.trim() || undefined,
      };

      const nodes = await fetchGithubTree(config);
      const fileCount = calculateStats(nodes).totalFiles;
      const saved = await setProjectTreeSource(
        { rootName: parsed.repo, nodes, fileCount },
        {
          projectId,
          ...($activeProject?.projectTreeSource ? { interactive: true } : {}),
          githubConfig: config,
        },
      );

      if (!saved) {
        error = $t("github.notSaved");
        return;
      }

      if (prior && projectId && $activeProject?.id === projectId)
        keepRepoAccess(projectId, prior);
      onClose();
    } catch (err) {
      error = getErrorMessage(err, $t("tree.errors.loadRepo"));
      logError("Unexpected error", err);
    } finally {
      isLoading = false;
    }
  }
</script>

{#if isOpen}
  <ModalShell
    label={$t("tree.connectGithub")}
    {onClose}
    width="dialog-compact"
    panelClass="github__panel"
  >
    <div class="github__header">
      <h3 class="dialog-headline">
        <FolderGit size={20} class="tone--accent" />
        {$t("tree.connectGithub")}
      </h3>
      <button
        type="button"
        onclick={onClose}
        class="icon-btn"
        aria-label={$t("common.close")}
      >
        <X size={18} />
      </button>
    </div>

    {#if error}
      <div class="github__error">
        {error}
      </div>
    {/if}

    <div class="github__fields">
      <div>
        <label for="github-url" class="field-caption">{$t("github.url")}</label>
        <input
          id="github-url"
          oninput={() => {
            githubToken = "";
          }}
          bind:value={githubUrl}
          placeholder="https://github.com/owner/repo"
          class="input full-width"
        />
      </div>

      <div>
        <label for="github-branch" class="field-caption"
          >{$t("github.branch")}</label
        >
        <input
          id="github-branch"
          bind:value={githubBranch}
          placeholder="main"
          class="input full-width"
        />
      </div>

      <div>
        <label for="github-token" class="field-caption">
          Personal Access Token
          <span class="github__optional">{$t("github.tokenOptional")}</span>
        </label>
        <input
          id="github-token"
          bind:value={githubToken}
          type="password"
          placeholder="ghp_xxxxxxxxxxxx"
          class="input github__input"
        />
      </div>

      <button
        type="button"
        onclick={handleConnect}
        disabled={isLoading || !githubUrl}
        class="btn btn-primary btn-md full-width"
      >
        {#if isLoading}
          <LoaderCircle size={15} class="is-spinning" />
          <span>{$t("common.loading")}</span>
        {:else}
          <span>{$t("github.connect")}</span>
        {/if}
      </button>
    </div>
  </ModalShell>
{/if}

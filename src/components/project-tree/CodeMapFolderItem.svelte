<script lang="ts">
  import { ChevronDown, ChevronRight, Folder } from "@lucide/svelte";
  import type { TreeNode } from "../../utils/projectTree";
  import CodeMapFolderItem from "./CodeMapFolderItem.svelte";

  interface Props {
    node: TreeNode;
    selectedPath: string;
    onSelect: (node: TreeNode) => void;
  }
  let { node, selectedPath, onSelect }: Props = $props();
  let isOpen = $state(true);

  function toggle(event: Event) {
    event.stopPropagation();
    isOpen = !isOpen;
  }

  function handleSelect(event: Event) {
    event.stopPropagation();
    onSelect(node);
  }
</script>

{#if node.type === "directory"}
  <div>
    <button
      type="button"
      onclick={handleSelect}
      class="map-folder__row {node.path === selectedPath
        ? 'tool-selected'
        : 'selectable-row'}"
    >
      <span
        role="button"
        tabindex="0"
        onclick={toggle}
        onkeydown={(e) => e.key === "Enter" && toggle(e)}
        class="icon-btn"
      >
        {#if isOpen}
          <ChevronDown size={14} />
        {:else}
          <ChevronRight size={14} />
        {/if}
      </span>
      <Folder size={16} class="tone-muted" />
      <span class="ellipsis">{node.name}</span>
    </button>

    {#if isOpen && node.children.length > 0}
      <div class="map-folder__children">
        {#each node.children as child (child.path)}
          {#if child.type === "directory"}
            <CodeMapFolderItem node={child} {selectedPath} {onSelect} />
          {/if}
        {/each}
      </div>
    {/if}
  </div>
{/if}

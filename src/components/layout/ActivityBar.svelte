<script lang="ts">
  import { t } from "$lib/i18n";
  import type { MessageKey } from "$lib/i18n/types";
  import { FileOutput, FolderKanban, Map, Tag } from "@lucide/svelte";
  import type { Component } from "svelte";
  import { fromStore, type Writable } from "svelte/store";
  import {
    isCodeMapOpen,
    isExtractorOpen,
    isProjectManagerOpen,
    isTagManagerOpen,
  } from "../../stores";

  /**
   * Боковая панель: менеджеры и экстрактор. Иконки 21px в кнопках 40px —
   * крупнее, чем у обычных кнопок интерфейса: это главные входы в окна.
   */
  interface Item {
    open: Writable<boolean>;
    icon: Component<{ size?: number; strokeWidth?: number }>;
    label: MessageKey;
    title: MessageKey;
  }

  const ITEMS: Item[] = [
    {
      open: isProjectManagerOpen,
      icon: FolderKanban,
      label: "activity.projects",
      title: "projects.manager",
    },
    {
      open: isTagManagerOpen,
      icon: Tag,
      label: "activity.tags",
      title: "activity.tagsTitle",
    },
    {
      open: isCodeMapOpen,
      icon: Map,
      label: "activity.codeMap",
      title: "activity.codeMapTitle",
    },
    {
      open: isExtractorOpen,
      icon: FileOutput,
      label: "activity.extractor",
      title: "activity.extractorTitle",
    },
  ];

  // Состояние «окно открыто» каждой кнопки (подсветка).
  const openStates = ITEMS.map((item) => fromStore(item.open));
</script>

<div data-tour="activity" class="activity__strip">
  {#each ITEMS as item, index (item.label)}
    {@const Icon = item.icon}
    {@const isActive = openStates[index].current}
    <button
      type="button"
      onclick={() => item.open.set(true)}
      class="activity__button {isActive ? 'tool-selected' : 'tool-idle'}"
      aria-label={$t(item.label)}
      title={$t(item.title)}
    >
      {#if isActive}
        <div class="activity__indicator"></div>
      {/if}
      <Icon size={21} strokeWidth={1.75} />
    </button>
  {/each}
</div>

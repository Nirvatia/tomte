<script lang="ts">
  import ModalShell from "./ModalShell.svelte";
  import { t } from "$lib/i18n";
  import { CircleAlert, HelpCircle } from "@lucide/svelte";
  import { confirmState, closeConfirm } from "../../stores/confirm";
  import { autofocus } from "$lib/actions/autofocus";

  // Escape и клик мимо — отказ; у одиночного уведомления (без «Отмены») — «ОК».
  function dismiss() {
    closeConfirm($confirmState.hideCancel ? true : false);
  }
</script>

{#if $confirmState.open}
  <ModalShell
    label={$confirmState.title || $t("confirm.dialog")}
    onClose={dismiss}
    role="alertdialog"
    width="dialog-compact"
    panelClass="confirm__panel"
  >
    {#if $confirmState.danger}
      <span class="dialog-danger-stripe" aria-hidden="true"></span>
    {:else}
      <span class="confirm__accent-stripe" aria-hidden="true"></span>
    {/if}
    <div class="dialog-message">
      <div
        class="confirm__symbol {$confirmState.danger
          ? 'confirm__symbol--danger'
          : 'surface-selected'}"
      >
        {#if $confirmState.danger}
          <CircleAlert size={20} class="tone--error" />
        {:else}
          <HelpCircle size={20} class="tone--accent" />
        {/if}
      </div>
      <div class="flex-content">
        <h3 class="dialog-message-title">
          {$confirmState.title || $t("confirm.title")}
        </h3>
        <p class="confirm__description">
          {$confirmState.message}
        </p>
      </div>
    </div>
    <div class="dialog-actions">
      {#if !$confirmState.hideCancel}
        <!-- Для опасного действия фокус на «Отмене»: Enter не удалит случайно. -->
        <button
          type="button"
          use:autofocus={$confirmState.danger}
          onclick={() => closeConfirm(false)}
          class="btn btn-outline btn-md"
        >
          {$confirmState.cancelText || $t("common.cancel")}
        </button>
      {/if}
      <button
        type="button"
        use:autofocus={!$confirmState.danger || $confirmState.hideCancel}
        onclick={() => closeConfirm(true)}
        class="btn {$confirmState.danger ? 'btn-danger' : 'btn-primary'} btn-md"
      >
        {$confirmState.confirmText || $t("confirm.ok")}
      </button>
    </div>
  </ModalShell>
{/if}

<script lang="ts">
  import { t } from "$lib/i18n";

  import { autofocus } from "$lib/actions/autofocus";

  /**
   * Форма тега: имя и текст (этап 15.2). Общая для модалки «Новый тег»
   * под редактором и для формы в менеджере тегов — раньше это были две
   * копии одной разметки. Enter в поле имени сохраняет.
   */
  interface Props {
    initialName?: string;
    initialValue?: string;
    isEditing?: boolean;
    /** Высота поля текста в строках. */
    rows?: number;
    onSubmit: (name: string, value: string) => void;
    onCancel: () => void;
  }

  let {
    initialName = "",
    initialValue = "",
    isEditing = false,
    rows = 6,
    onSubmit,
    onCancel,
  }: Props = $props();

  // Начальные значения формы: правка начинается с того, что было.
  // svelte-ignore state_referenced_locally
  let name = $state(initialName);
  // svelte-ignore state_referenced_locally
  let value = $state(initialValue);

  const uid = $props.id();
  const canSubmit = $derived(Boolean(name.trim() && value.trim()));

  function submit() {
    if (canSubmit) onSubmit(name.trim(), value.trim());
  }
</script>

<div class="tag-form__fields dialog-padded">
  <div>
    <div class="field-header">
      <label for="{uid}-name">{$t("tags.name")}</label>
      <span class="shortcut-hint">{name.length} / 50</span>
    </div>
    <input
      use:autofocus
      bind:value={name}
      onkeydown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          submit();
        }
      }}
      id="{uid}-name"
      type="text"
      placeholder={$t("tags.namePlaceholder")}
      class="input full-width"
      maxlength="50"
    />
    <p class="field-description">
      {$t("tags.nameHint")}
    </p>
  </div>
  <div>
    <div class="field-header">
      <label for="{uid}-value">{$t("tags.value")}</label>
      <span class="shortcut-hint">{value.length} / 5000</span>
    </div>
    <textarea
      bind:value
      id="{uid}-value"
      placeholder={$t("tags.valuePlaceholder")}
      {rows}
      class="input tag-form__content"
      maxlength="5000"></textarea>
    <p class="field-description">
      {$t("tags.valueHint")}
    </p>
  </div>
</div>

<div class="tag-form__actions dialog-bottom">
  <button type="button" onclick={onCancel} class="btn btn-ghost btn-md">
    {$t("common.cancel")}
  </button>
  <button
    type="button"
    onclick={submit}
    disabled={!canSubmit}
    class="btn btn-primary btn-md"
  >
    {isEditing ? $t("common.save") : $t("common.create")}
  </button>
</div>

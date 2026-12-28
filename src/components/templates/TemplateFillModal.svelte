<script lang="ts">
  import { t } from "$lib/i18n";

  import ModalShell from "../ui/ModalShell.svelte";
  import { autofocus } from "$lib/actions/autofocus";

  /**
   * Этап 10.2. Форма заполнения переменных шаблона перед экспортом.
   * Показывается, когда в тексте промпта нашлись {{name}}.
   */
  import { requiredError } from "../../utils/templates";
  import { promptContext } from "../../stores";
  interface Props {
    variables: string[];
    /** Ранее введённые в этой сессии значения — предзаполняем ими. */
    initial: Record<string, string>;
    onSubmit: (values: Record<string, string>) => void;
    onCancel: () => void;
  }

  let { variables, initial, onSubmit, onCancel }: Props = $props();

  // Модалка создаётся заново на каждый экспорт: исходные значения — из
  // initial (запомненные ранее в сессии), правки пользователя лежат в edits.
  let edits = $state<Record<string, string>>({});
  let values = $derived<Record<string, string>>({ ...initial, ...edits });

  // {{name}} строкой: в разметке фигурные скобки напрямую не писать.
  const variableLabel = (name: string): string => "{{" + name + "}}";

  let submitted = $state(false);
  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    submitted = true;
    const invalid = variables.findIndex((name) =>
      requiredError(name, $promptContext, values[name]),
    );
    if (invalid !== -1) {
      (event.currentTarget as HTMLFormElement)
        .querySelectorAll("input")
        [invalid]?.focus();
      return;
    }
    onSubmit(values);
  }
</script>

<ModalShell label={$t("templates.title")} onClose={onCancel} width="max-w-md">
  <form novalidate onsubmit={handleSubmit} class="p-6">
    <p class="text-sm text-[var(--text-secondary)]">
      {$t("templates.hint")}
    </p>

    <div class="mt-4 space-y-3">
      {#each variables as name, index (name)}
        {@const error =
          submitted && requiredError(name, $promptContext, values[name])}
        <label class="block">
          <span
            class="mb-1.5 block font-mono text-label text-[var(--text-secondary)]"
          >
            <span class="chip accent">{variableLabel(name)}</span>
            {$promptContext.variables?.[name]?.label}
            {#if $promptContext.variables?.[name]?.required}
              *{/if}
          </span>
          <input
            type="text"
            class="input w-full"
            aria-invalid={!!error}
            aria-describedby={error ? "required-" + index : undefined}
            required={$promptContext.variables?.[name]?.required}
            value={values[name] ?? ""}
            oninput={(event) => {
              edits = { ...edits, [name]: event.currentTarget.value };
            }}
            placeholder={$t("templates.valuePlaceholder")}
            maxlength="5000"
            use:autofocus={index === 0}
          />
          {#if error}<span
              role="alert"
              id={"required-" + index}
              class="mt-1 block text-label text-[var(--error)]">{error}</span
            >{/if}
        </label>
      {/each}
    </div>

    <div class="mt-6 flex justify-end gap-2">
      <button type="button" class="btn btn-outline btn-md" onclick={onCancel}>
        {$t("common.cancel")}
      </button>
      <button type="submit" class="btn btn-primary btn-md">
        {$t("templates.export")}
      </button>
    </div>
  </form>
</ModalShell>

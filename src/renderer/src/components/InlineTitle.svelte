<!--
  A name edited where it stands. Hovering shows a pencil beside it; the
  pencil (or a double-click) turns it into a field with a check mark. Enter
  or the check mark saves, Escape puts it back, and clicking away saves too.
-->
<script lang="ts">
  import Icon from './Icon.svelte'

  interface Props {
    value: string
    /** What the pencil, the field and the check mark say they're for, such as "section title". */
    label: string
    /** Shown in place of an empty value, which is then allowed (saved as ''). */
    placeholder?: string
    /** Open as a field straight away, as for something just made. */
    startEditing?: boolean
    onSave: (value: string) => Promise<void>
  }

  let { value, label, placeholder, startEditing = false, onSave }: Props = $props()

  let editing = $state(false)
  let draft = $state('')
  let error: string | null = $state(null)
  let isSaving = false
  let form: HTMLFormElement | undefined = $state()

  $effect(() => {
    if (startEditing) {
      open()
    }
  })

  /** Fill the field before showing it, so it opens with the whole name selected. */
  function open(): void {
    draft = value
    error = null
    editing = true
  }

  function focusAndSelect(input: HTMLInputElement): void {
    input.focus()
    input.select()
  }

  async function save(): Promise<void> {
    const next = draft.trim()

    if (isSaving || !editing) {
      return
    }

    if (next === value.trim()) {
      editing = false

      return
    }

    isSaving = true
    error = null

    try {
      await onSave(next)
      editing = false
    } catch (failure) {
      error = (failure as Error).message
    } finally {
      isSaving = false
    }
  }

  function cancel(): void {
    editing = false
    error = null
  }

  function onSubmit(event: SubmitEvent): void {
    event.preventDefault()
    save()
  }

  function onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
  }

  /** Clicking away saves, unless that would leave a required name empty. */
  function onFocusOut(event: FocusEvent): void {
    if (form?.contains(event.relatedTarget as Node | null)) {
      return
    }

    if (draft.trim() === '' && placeholder === undefined) {
      cancel()
    } else {
      save()
    }
  }
</script>

{#if editing}
  <form
    class="inline-title inline-title--editing"
    bind:this={form}
    onsubmit={onSubmit}
    onfocusout={onFocusOut}
  >
    <input
      class="input inline-title__input"
      type="text"
      maxlength="255"
      aria-label={label}
      aria-invalid={error ? 'true' : undefined}
      {placeholder}
      bind:value={draft}
      onkeydown={onKey}
      {@attach focusAndSelect}
    />
    <button
      class="btn btn--ghost btn--icon btn--s inline-title__button"
      type="submit"
      aria-label="Save {label}"
      title="Save"
    >
      <Icon name="check" />
    </button>
    {#if error}
      <span class="inline-title__error text-xs" data-intent="danger">{error}</span>
    {/if}
  </form>
{:else}
  <span class="inline-title">
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <span class="inline-title__text" class:text-secondary={value === ''} ondblclick={open}>
      {value === '' ? placeholder : value}
    </span>
    <button
      class="btn btn--ghost btn--icon btn--s inline-title__button inline-title__pencil"
      type="button"
      aria-label="Edit {label}"
      title="Edit"
      onclick={open}
    >
      <Icon name="pencil" />
    </button>
  </span>
{/if}

<style>
  .inline-title {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 4px;
    min-width: 0;
    max-width: 100%;
    vertical-align: middle;
  }

  .inline-title__text {
    overflow-wrap: anywhere;
  }

  .inline-title__button {
    width: 24px;
    height: 24px;
    color: var(--text-secondary);
    font-size: 14px;
  }

  .inline-title__button:hover {
    color: var(--text);
  }

  /* The pencil waits until the name is hovered, or reached with the keyboard. */
  .inline-title__pencil {
    opacity: 0;
    transition: opacity 0.12s;
  }

  .inline-title:hover .inline-title__pencil,
  .inline-title__pencil:focus-visible {
    opacity: 1;
  }

  .inline-title__input {
    field-sizing: content;
    min-width: 14ch;
    max-width: 100%;
    height: 28px;
    margin-block: -2px;
    padding: 2px 8px;
    font: inherit;
  }

  .inline-title--editing .inline-title__button {
    color: var(--accent);
  }

  .inline-title__error {
    flex-basis: 100%;
    font-weight: 400;
  }
</style>

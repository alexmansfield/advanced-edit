<!--
  A modal built on the native <dialog>: Escape and the backdrop behave as
  macOS users expect, and focus stays inside while it is open. Bind `open`
  to show and hide it.
-->
<script lang="ts">
  import type { Snippet } from 'svelte'

  interface Props {
    open: boolean
    title: string
    lede?: string
    children: Snippet
    footer?: Snippet
    /** Buttons beside the title, in place of a footer. */
    actions?: Snippet
    /** Room for a video player. */
    wide?: boolean
  }

  let { open = $bindable(), title, lede, children, footer, actions, wide = false }: Props = $props()

  let element: HTMLDialogElement
  const titleId = `dialog-${Math.random().toString(36).slice(2)}`

  $effect(() => {
    if (open && !element.open) {
      element.showModal()
    } else if (!open && element.open) {
      element.close()
    }
  })
</script>

<dialog
  bind:this={element}
  class="dialog"
  class:dialog--wide={wide}
  aria-labelledby={titleId}
  onclose={() => (open = false)}
>
  {#if open}
    <div class="dialog__header" class:dialog__header--actions={actions !== undefined}>
      <div class="dialog__heading">
        <h2 class="dialog__title" id={titleId}>{title}</h2>
        {#if lede}
          <p class="dialog__lede">{lede}</p>
        {/if}
      </div>
      {#if actions}
        <div class="dialog__actions">{@render actions()}</div>
      {/if}
    </div>
    <div class="dialog__body">{@render children()}</div>
    {#if footer}
      <div class="dialog__footer">{@render footer()}</div>
    {/if}
  {/if}
</dialog>

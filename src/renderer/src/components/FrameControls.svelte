<!--
  The project's frame and fit, as one quiet button in the page header. It
  opens a menu that explains the frame and picks how files of another shape
  fit it. When the files disagree, FrameChoice asks for a frame instead.
-->
<script lang="ts">
  import type { ExportStatus, Fit } from '../../../shared/api'
  import { FITS, fitFor } from '../fits'
  import Icon from './Icon.svelte'

  interface Props {
    projectId: number
    status: ExportStatus
    onChanged: () => Promise<void>
  }

  let { projectId, status, onChanged }: Props = $props()

  const frame = $derived(status.frame)
  const fit = $derived(fitFor(status.fit))

  const buttonText = $derived(
    frame.status === 'pending'
      ? 'No frame yet'
      : frame.status === 'needs-choice'
        ? 'Mixed shapes'
        : `${frame.label} · ${fit.label}`
  )

  const explanation = $derived.by(() => {
    switch (frame.status) {
      case 'pending':
        return 'The project takes the shape its files were recorded in, once the first file is added.'
      case 'automatic':
        return `Exported at ${frame.label}: every file has this shape, so the project keeps it.`
      case 'chosen':
        return `Exported at ${frame.label}, picked for this project.`
      case 'needs-choice':
        return 'The sections were recorded in different shapes. Pick a frame above the sections.'
    }
  })

  /** Close the menu, then save the change. */
  async function choose(event: MouseEvent, work: () => Promise<unknown>): Promise<void> {
    ;(event.currentTarget as HTMLElement).closest<HTMLElement>('[popover]')?.hidePopover()
    await work()
    await onChanged()
  }
</script>

<button
  class="btn btn--ghost btn--s frame-button"
  class:frame-button--warning={frame.status === 'needs-choice'}
  type="button"
  popovertarget="frame-menu"
  title="Frame and fit"
  style="anchor-name: --frame-menu"
>
  <Icon name="frame" />
  {buttonText}
</button>
<div class="menu frame-menu" id="frame-menu" popover style="position-anchor: --frame-menu">
  <p class="frame-menu__text">{explanation}</p>
  <div class="frame-menu__label">How files of another shape fit</div>
  {#each FITS as option (option.value)}
    <button
      class="menu__item frame-menu__fit"
      type="button"
      role="menuitemradio"
      aria-checked={option.value === status.fit}
      onclick={(event) =>
        choose(event, () => window.editor.projects.chooseFit(projectId, option.value as Fit))}
    >
      <span class="frame-menu__check">
        {#if option.value === status.fit}<Icon name="check" />{/if}
      </span>
      <span>
        <span class="frame-menu__fit-label">{option.label}</span>
        <span class="frame-menu__fit-text">{option.description}</span>
      </span>
    </button>
  {/each}
  {#if frame.status === 'chosen'}
    <hr class="frame-menu__rule" />
    <button
      class="menu__item"
      type="button"
      onclick={(event) => choose(event, () => window.editor.projects.resetAspectRatio(projectId))}
    >
      Follow the files’ shape instead
    </button>
  {/if}
</div>

<style>
  .frame-button {
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .frame-button--warning {
    color: var(--warning);
  }

  .frame-menu {
    width: 300px;
  }

  .frame-menu__text {
    margin: 0;
    padding: 6px 10px 10px;
    color: var(--text-secondary);
    font-size: 12px;
  }

  .frame-menu__label {
    padding: 8px 10px 4px;
    border-top: 1px solid var(--border);
    font-size: 11px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .frame-menu__fit {
    align-items: flex-start;
    gap: 6px;
    height: auto;
    padding: 6px 10px 6px 4px;
  }

  .frame-menu__check {
    display: grid;
    place-items: center;
    width: 18px;
    height: 18px;
    flex: none;
    color: var(--accent);
  }

  .frame-menu__fit-label {
    display: block;
    font-weight: 500;
  }

  .frame-menu__fit-text {
    display: block;
    color: var(--text-secondary);
    font-size: 12px;
  }

  .frame-menu__rule {
    margin: 4px 0;
    border: 0;
    border-top: 1px solid var(--border);
  }
</style>

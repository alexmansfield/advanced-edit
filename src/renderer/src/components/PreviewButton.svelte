<!--
  The header's Preview button and the dialog it opens: the project played
  live from its edits (PreviewPlayer), with no export needed. It waits until
  the project has a frame and something to play.
-->
<script lang="ts">
  import type { ExportStatus, Project } from '../../../shared/api'
  import { fitFor } from '../fits'
  import { planPreview } from '../preview-plan'
  import Dialog from './Dialog.svelte'
  import Icon from './Icon.svelte'
  import PreviewPlayer from './PreviewPlayer.svelte'

  interface Props {
    project: Project
    status: ExportStatus
  }

  let { project, status }: Props = $props()

  let isOpen = $state(false)

  const plan = $derived(planPreview(project.sections))
  const ratio = $derived(status.frame.ratio)

  /** Why there's nothing to preview yet, or null when there is. */
  const blocker = $derived(
    status.frame.status === 'needs-choice'
      ? 'Choose the frame first: the files have different shapes.'
      : ratio === null || plan.durationMs === 0
        ? 'Give a section a file to preview the project.'
        : null
  )

  const lede = $derived(
    [
      'Live from your edits',
      `${status.frame.label} · ${fitFor(status.fit).label}`,
      plan.skipped === 1
        ? '1 section without a file left out'
        : plan.skipped > 1
          ? `${plan.skipped} sections without a file left out`
          : null
    ]
      .filter(Boolean)
      .join(' · ')
  )
</script>

<button
  class="btn btn--outline btn--s preview-button"
  type="button"
  disabled={blocker !== null}
  title={blocker ?? 'Play the project as it stands, without exporting'}
  onclick={() => (isOpen = true)}
>
  <Icon name="play" />
  Preview
</button>

<Dialog bind:open={isOpen} title={project.title} {lede} wide>
  {#if ratio}
    <PreviewPlayer sections={project.sections} {ratio} fit={status.fit} />
  {/if}
  {#snippet actions()}
    <button class="btn btn--solid btn--s" type="button" onclick={() => (isOpen = false)}>
      Done
    </button>
  {/snippet}
</Dialog>

<style>
  .preview-button {
    padding-left: 8px;
  }

  /* A solid accent triangle, so the button reads as "play" before its word. */
  .preview-button :global(.icon) {
    width: 14px;
    height: 14px;
    color: var(--accent);
    fill: currentColor;
  }
</style>

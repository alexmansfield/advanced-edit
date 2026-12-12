<!--
  The project's export, as a few buttons in the page header: play the latest
  video (in a dialog, with Show in Finder), export, and while an export runs,
  its progress and Cancel. A dot on Export means the project has changed
  since. What went wrong shows above the sections (ExportNotices), which
  reads `error` from here.
-->
<script lang="ts">
  import type { ExportStatus } from '../../../shared/api'
  import { formatDuration } from '../format'
  import Dialog from './Dialog.svelte'
  import Icon from './Icon.svelte'

  interface Props {
    projectId: number
    projectTitle: string
    status: ExportStatus
    /** The last thing that went wrong here, for ExportNotices to show. */
    error: string | null
    onChanged: () => Promise<void>
  }

  let { projectId, projectTitle, status, error = $bindable(), onChanged }: Props = $props()

  let isPlaying = $state(false)

  const progress = $derived(status.progress)
  const latest = $derived(status.latest)
  const canPlay = $derived(latest?.fileExists === true && !progress)

  async function attempt(work: () => Promise<unknown>): Promise<void> {
    error = null

    try {
      await work()
    } catch (failure) {
      error = (failure as Error).message
    }

    await onChanged()
  }

  function start(): Promise<void> {
    isPlaying = false

    return attempt(() => window.editor.exports.start(projectId))
  }
</script>

{#if progress}
  <progress class="export-progress" value={progress.fraction} max="1" aria-label="Export progress"
  ></progress>
  <button
    class="btn btn--outline btn--s"
    type="button"
    onclick={() => attempt(() => window.editor.exports.cancel(projectId))}
  >
    Cancel
  </button>
{:else}
  {#if canPlay && latest}
    <button
      class="btn btn--ghost btn--s export-play"
      type="button"
      title="Play the export"
      onclick={() => (isPlaying = true)}
    >
      <Icon name="play" />
      {latest.durationMs === null ? 'Play' : formatDuration(latest.durationMs)}
    </button>
  {/if}
  <button
    class="btn btn--solid btn--s export-start"
    type="button"
    disabled={status.blocker !== null}
    title={status.blocker ??
      (latest && status.isOutOfDate
        ? 'The project has changed since the last export: a different file, trim, order, frame or fit.'
        : undefined)}
    aria-label={latest && status.isOutOfDate ? 'Export again (out of date)' : undefined}
    onclick={start}
  >
    {latest ? 'Export again…' : 'Export…'}
    {#if latest && status.isOutOfDate && !status.blocker}
      <span class="export-start__dot" aria-hidden="true"></span>
    {/if}
  </button>
{/if}

{#if latest}
  <Dialog bind:open={isPlaying} title={projectTitle} lede={latest.path} wide>
    <!-- svelte-ignore a11y_media_has_caption -->
    <video
      class="player"
      style="--player-ratio: {latest.width} / {latest.height}"
      src={window.editor.exportUrl(latest.id)}
      controls
      autoplay
    ></video>
    {#snippet footer()}
      <button
        class="btn btn--ghost"
        type="button"
        onclick={() => attempt(() => window.editor.exports.reveal(projectId))}
      >
        Show in Finder
      </button>
      <button class="btn btn--solid" type="button" onclick={() => (isPlaying = false)}>
        Done
      </button>
    {/snippet}
  </Dialog>
{/if}

<style>
  .export-progress {
    width: 120px;
    height: 6px;
    accent-color: var(--accent);
  }

  .export-play {
    font-variant-numeric: tabular-nums;
  }

  .export-play :global(.icon) {
    width: 0.9em;
    height: 0.9em;
    fill: currentColor;
  }

  .export-start {
    position: relative;
  }

  /* Out of date: the project has changed since the last export. */
  .export-start__dot {
    position: absolute;
    top: -3px;
    right: -3px;
    width: 10px;
    height: 10px;
    border: 2px solid var(--bg);
    border-radius: 50%;
    background: var(--warning);
  }
</style>

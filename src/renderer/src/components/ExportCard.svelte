<!--
  The project's export: what stops it, its progress while running (with
  Cancel), and the latest finished video, which plays here and lives where
  the person saved it.
-->
<script lang="ts">
  import type { ExportStatus } from '../../../shared/api'
  import { formatDuration, formatRelative } from '../format'

  interface Props {
    projectId: number
    status: ExportStatus
    onChanged: () => Promise<void>
  }

  let { projectId, status, onChanged }: Props = $props()

  let isPlaying = $state(false)
  let error: string | null = $state(null)

  const progress = $derived(status.progress)
  const latest = $derived(status.latest)

  const progressText = $derived.by(() => {
    if (!progress) {
      return ''
    }

    if (progress.stage === 'queued') {
      return 'Waiting for another export to finish…'
    }

    return progress.stage === 'joining'
      ? 'Joining the sections…'
      : `Preparing section ${progress.part} of ${progress.partCount}…`
  })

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

<section class="card">
  <div class="card__header">
    <div>
      <h2 class="card__title">Export</h2>
      <p class="card__lede">
        {#if progress}
          {progressText}
        {:else if latest}
          {[
            `Exported ${latest.finishedAt ? formatRelative(latest.finishedAt) : ''}`.trim(),
            `${latest.width}×${latest.height}`,
            latest.durationMs === null ? null : formatDuration(latest.durationMs)
          ]
            .filter(Boolean)
            .join(' · ')}
        {:else}
          {status.blocker ??
            'Not exported yet. Exporting joins every section’s file, in order, into one video.'}
        {/if}
      </p>
    </div>
    <div class="cluster">
      {#if progress}
        <button
          class="btn btn--outline btn--s"
          type="button"
          onclick={() => attempt(() => window.editor.exports.cancel(projectId))}
        >
          Cancel
        </button>
      {:else}
        {#if latest?.fileExists}
          <button
            class="btn btn--ghost btn--s"
            type="button"
            onclick={() => (isPlaying = !isPlaying)}
          >
            {isPlaying ? 'Close' : 'Play'}
          </button>
          <button
            class="btn btn--ghost btn--s"
            type="button"
            onclick={() => attempt(() => window.editor.exports.reveal(projectId))}
          >
            Show in Finder
          </button>
        {/if}
        <button
          class="btn btn--solid btn--s"
          type="button"
          disabled={status.blocker !== null}
          onclick={start}
        >
          {latest ? 'Export again…' : 'Export…'}
        </button>
      {/if}
    </div>
  </div>

  {#if progress}
    <div class="card__body">
      <progress class="export-progress" value={progress.fraction} max="1"></progress>
    </div>
  {/if}

  {#if error || status.failure || (latest && !progress && (status.blocker || status.isOutOfDate || !latest.fileExists))}
    <div class="card__body stack">
      {#if error}
        <p class="text-xs" data-intent="danger">{error}</p>
      {/if}
      {#if status.failure && !progress}
        <p class="text-xs" data-intent="danger">The last export failed: {status.failure}</p>
      {/if}
      {#if latest && !progress && status.blocker}
        <p class="text-xs text-secondary">{status.blocker}</p>
      {/if}
      {#if latest && !progress && !latest.fileExists}
        <p class="text-xs" data-intent="warning">
          The exported video is no longer at {latest.path}. It was moved or deleted outside the app.
        </p>
      {:else if latest && !progress && status.isOutOfDate}
        <div class="notice" data-intent="warning">
          <div class="notice__body">
            <div class="notice__title">Out of date</div>
            <p class="notice__text">
              The project has changed since this export: a different file, trim, order, frame or
              fit. Export again to catch up.
            </p>
          </div>
        </div>
      {/if}
    </div>
  {/if}

  {#if latest?.fileExists && !progress}
    <div class="card__body stack">
      <p class="text-xs text-secondary export-path">{latest.path}</p>
      {#if isPlaying}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video
          class="player"
          style="--player-ratio: {latest.width} / {latest.height}"
          src={window.editor.exportUrl(latest.id)}
          controls
          autoplay
        ></video>
      {/if}
    </div>
  {/if}
</section>

<style>
  .export-progress {
    width: 100%;
    height: 6px;
    accent-color: var(--accent);
  }

  .export-path {
    overflow-wrap: anywhere;
  }
</style>

<!--
  The project's export, as the last buttons in the header's action bar:
  Export, and while an export runs, its progress and Cancel. A dot on Export
  means the project has changed since. What went wrong shows above the
  sections (ExportNotices), which reads `error` from here. Watching the last
  export and finding it in Finder live in the project menu (ProjectMenu).
-->
<script lang="ts">
  import type { ExportStatus } from '../../../shared/api'

  interface Props {
    projectId: number
    status: ExportStatus
    /** The last thing that went wrong here, for ExportNotices to show. */
    error: string | null
    onChanged: () => Promise<void>
  }

  let { projectId, status, error = $bindable(), onChanged }: Props = $props()

  const progress = $derived(status.progress)
  const latest = $derived(status.latest)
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

<style>
  .export-progress {
    width: 120px;
    height: 6px;
    accent-color: var(--accent);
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

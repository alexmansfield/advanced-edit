<!--
  The project's "more" menu, at the right of the title in the header:
  what's used now and then rather than while editing. Watch the last export
  (in a dialog, with Show in Finder and Done in its header), show that
  export in Finder, and delete the project, which asks first in a drop-down
  from the same button.
-->
<script lang="ts">
  import type { ExportStatus } from '../../../shared/api'
  import { formatDuration, formatRelative } from '../format'
  import Dialog from './Dialog.svelte'
  import Icon from './Icon.svelte'

  interface Props {
    projectId: number
    projectTitle: string
    sectionCount: number
    status: ExportStatus
    /** The last thing that went wrong here, for ExportNotices to show. */
    error: string | null
    onDelete: () => Promise<void>
  }

  let {
    projectId,
    projectTitle,
    sectionCount,
    status,
    error = $bindable(),
    onDelete
  }: Props = $props()

  let isWatching = $state(false)

  const latest = $derived(status.latest)
  const canOpen = $derived(latest?.fileExists === true)

  /** How long, and how fresh, the last export is. */
  const latestText = $derived(
    !latest
      ? 'Nothing exported yet'
      : !latest.fileExists
        ? 'The exported video has moved'
        : [
            latest.durationMs === null ? null : formatDuration(latest.durationMs),
            latest.finishedAt ? formatRelative(latest.finishedAt) : null
          ]
            .filter(Boolean)
            .join(' · ')
  )

  /** Under the player's title: how long, how big and how fresh the video is. */
  const playerLede = $derived(
    latest
      ? [
          latest.durationMs === null ? null : formatDuration(latest.durationMs),
          `${latest.width} × ${latest.height}`,
          latest.finishedAt
            ? `Exported ${formatRelative(latest.finishedAt)}${status.isOutOfDate ? ', out of date' : ''}`
            : null
        ]
          .filter(Boolean)
          .join(' · ')
      : ''
  )

  function closeMenu(): void {
    document.getElementById('project-menu')?.hidePopover()
  }

  async function reveal(): Promise<void> {
    closeMenu()
    error = null

    try {
      await window.editor.exports.reveal(projectId)
    } catch (failure) {
      error = (failure as Error).message
    }
  }

  function watch(): void {
    closeMenu()
    isWatching = true
  }

  function askToDelete(): void {
    closeMenu()
    document.getElementById('delete-project')?.showPopover()
  }
</script>

<button
  class="btn btn--ghost btn--icon project-menu-button"
  type="button"
  popovertarget="project-menu"
  aria-label="More for this project"
  title="More"
  style="anchor-name: --project-menu"
>
  <Icon name="more" />
</button>

<div class="menu project-menu" id="project-menu" popover style="position-anchor: --project-menu">
  <button class="menu__item project-menu__item" type="button" disabled={!canOpen} onclick={watch}>
    <Icon name="play" />
    <span class="project-menu__label">
      Watch last export
      <span class="project-menu__text">
        {latestText}
        {#if canOpen && status.isOutOfDate}
          <span class="project-menu__stale">· out of date</span>
        {/if}
      </span>
    </span>
  </button>
  <button class="menu__item project-menu__item" type="button" disabled={!canOpen} onclick={reveal}>
    <Icon name="folder" />
    <span class="project-menu__label">Show export in Finder</span>
  </button>
  <hr class="project-menu__rule" />
  <button
    class="menu__item project-menu__item"
    type="button"
    data-intent="danger"
    onclick={askToDelete}
  >
    <Icon name="trash" />
    <span class="project-menu__label">Delete project…</span>
  </button>
</div>

<div
  class="menu delete-confirm"
  id="delete-project"
  popover
  role="alertdialog"
  aria-labelledby="delete-project-title"
  aria-describedby="delete-project-text"
  style="position-anchor: --project-menu"
>
  <p class="delete-confirm__title" id="delete-project-title">Delete this project?</p>
  <p class="delete-confirm__text" id="delete-project-text">
    “{projectTitle}” and its {sectionCount === 1 ? 'section' : `${sectionCount} sections`} go with it.
    The files stay in the library and on disk, and so do exported videos. This can’t be undone.
  </p>
  <div class="cluster cluster--end">
    <!-- Focus lands on the safe choice each time the drop-down opens. -->
    <!-- svelte-ignore a11y_autofocus -->
    <button
      class="btn btn--ghost btn--s"
      type="button"
      popovertarget="delete-project"
      popovertargetaction="hide"
      autofocus
    >
      Keep it
    </button>
    <button class="btn btn--solid btn--s" type="button" data-intent="danger" onclick={onDelete}>
      Delete project
    </button>
  </div>
</div>

{#if latest}
  <Dialog bind:open={isWatching} title={projectTitle} lede={playerLede} wide>
    <!-- svelte-ignore a11y_media_has_caption -->
    <video
      class="player"
      style="--player-ratio: {latest.width} / {latest.height}"
      src={window.editor.exportUrl(latest.id)}
      controls
      autoplay
    ></video>
    {#snippet actions()}
      <button class="btn btn--outline btn--s" type="button" title={latest.path} onclick={reveal}>
        Show in Finder
      </button>
      <button class="btn btn--solid btn--s" type="button" onclick={() => (isWatching = false)}>
        Done
      </button>
    {/snippet}
  </Dialog>
{/if}

<style>
  .project-menu-button {
    color: var(--text-secondary);
  }

  .project-menu-button :global(.icon) {
    width: 20px;
    height: 20px;
  }

  .project-menu-button:hover,
  .project-menu-button:popover-open,
  .project-menu-button:has(+ :popover-open) {
    color: var(--text);
  }

  .project-menu {
    width: 250px;
  }

  .project-menu__item {
    align-items: flex-start;
    gap: 10px;
    height: auto;
    min-height: 30px;
    padding: 7px 10px;
  }

  .project-menu__item:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .project-menu__item:disabled:hover {
    background: none;
  }

  .project-menu__item :global(.icon) {
    flex: none;
    width: 15px;
    height: 15px;
    margin-top: 1px;
    color: var(--text-secondary);
  }

  .project-menu__item[data-intent='danger'] :global(.icon) {
    color: currentColor;
  }

  .project-menu__label {
    display: grid;
    gap: 1px;
  }

  .project-menu__text {
    color: var(--text-secondary);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .project-menu__stale {
    color: var(--warning);
  }

  .project-menu__rule {
    margin: 4px 0;
    border: 0;
    border-top: 1px solid var(--border);
  }

  .delete-confirm {
    width: 280px;
    padding: 12px;
  }

  .delete-confirm__title {
    font-weight: 600;
  }

  .delete-confirm__text {
    margin: 4px 0 12px;
    color: var(--text-secondary);
    font-size: 12px;
  }
</style>

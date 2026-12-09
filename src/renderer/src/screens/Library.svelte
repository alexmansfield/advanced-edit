<script lang="ts">
  import type { LibraryFile } from '../../../shared/api'
  import { formatDuration } from '../format'

  let files: LibraryFile[] = $state([])
  let playingId: number | null = $state(null)
  let isAdding = $state(false)
  let message: string | null = $state(null)

  async function refresh(): Promise<void> {
    files = await window.editor.library.list()
  }

  async function addFiles(): Promise<void> {
    isAdding = true
    message = null

    try {
      const result = await window.editor.library.add()

      if (result.refused.length > 0) {
        message = `Not added, because they aren't videos this app can read: ${result.refused.join(', ')}`
      }

      if (!result.cancelled) {
        await refresh()
      }
    } finally {
      isAdding = false
    }
  }

  async function remove(file: LibraryFile): Promise<void> {
    if (!confirm(`Remove ${file.filename} from the library? It stays on disk.`)) {
      return
    }

    try {
      await window.editor.library.remove(file.id)
      message = null

      if (playingId === file.id) {
        playingId = null
      }
    } catch (failure) {
      message = (failure as Error).message
    }

    await refresh()
  }

  function describe(file: LibraryFile): string {
    return [
      formatDuration(file.durationMs),
      `${file.displayWidth}×${file.displayHeight}`,
      file.hasAudio ? null : 'no sound',
      file.path
    ]
      .filter(Boolean)
      .join(' · ')
  }

  // Claude's changes, made through the MCP server, show up as they are saved.
  $effect(() => window.editor.onOutsideChange(() => refresh()))

  refresh()
</script>

<section class="page">
  <header class="page__header">
    <div>
      <h1 class="page__title">Library</h1>
      <p class="page__lede">
        Every file you have added, for use in any project. The files stay where they are on this
        Mac.
      </p>
    </div>
    <button class="btn btn--solid" type="button" disabled={isAdding} onclick={addFiles}>
      {isAdding ? 'Reading the files…' : 'Add files…'}
    </button>
  </header>

  {#if message}
    <p class="text-xs" data-intent="danger">{message}</p>
  {/if}

  {#if files.length === 0}
    <div class="empty-state">
      <div class="empty-state__title">The library is empty</div>
      <p class="empty-state__text">
        Add video files here, then use them in any section of any project. One file can be used in
        several places.
      </p>
    </div>
  {:else}
    <div class="row-list">
      {#each files as file (file.id)}
        <div class="row">
          <div class="row__body">
            <div class="row__title">
              {file.filename}
              {#if file.status === 'missing'}
                <span class="badge" data-intent="danger">File missing</span>
              {:else if file.status === 'changed'}
                <span class="badge" data-intent="warning">File changed</span>
              {/if}
            </div>
            <div class="row__meta text-xs">{describe(file)}</div>
            <div class="row__meta text-xs">
              {#if file.usedIn.length === 0}
                Not used in any project yet.
              {:else}
                Used in {file.usedIn
                  .map((use) => `${use.projectTitle} → ${use.sectionTitle}`)
                  .join(', ')}
              {/if}
            </div>
          </div>
          <div class="row__actions">
            {#if file.status !== 'missing'}
              <button
                class="btn btn--outline btn--s"
                type="button"
                onclick={() => (playingId = playingId === file.id ? null : file.id)}
              >
                {playingId === file.id ? 'Close' : 'Play'}
              </button>
            {/if}
            <button
              class="btn btn--ghost btn--s"
              type="button"
              data-intent="danger"
              disabled={file.usedIn.length > 0}
              title={file.usedIn.length > 0
                ? 'Used in a section, so it cannot be removed'
                : 'Remove from the library'}
              onclick={() => remove(file)}
            >
              Remove
            </button>
          </div>
          {#if playingId === file.id}
            <!-- svelte-ignore a11y_media_has_caption -->
            <video class="player" src={window.editor.fileUrl(file.id)} controls autoplay></video>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</section>

<style>
  .player {
    flex-basis: 100%;
    max-height: 60vh;
    margin-top: 8px;
    border-radius: var(--radius);
    background: #000;
  }
</style>

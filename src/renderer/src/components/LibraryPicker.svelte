<!--
  Pick from the library: one file for a section (`currentFileId` set, radio
  buttons), or several that each become a new section (checkboxes). New files
  are added to the library from here too, and come back already picked.
-->
<script lang="ts">
  import type { LibraryFile } from '../../../shared/api'
  import { formatDuration } from '../format'
  import Dialog from './Dialog.svelte'

  interface Props {
    open: boolean
    /** Picking one file for this section; undefined when making new sections. */
    sectionTitle?: string
    currentFileId?: number | null
    onPick: (libraryFileIds: number[]) => Promise<void>
  }

  let { open = $bindable(), sectionTitle, currentFileId = null, onPick }: Props = $props()

  const isForSection = $derived(sectionTitle !== undefined)

  let files: LibraryFile[] = $state([])
  let search = $state('')
  let picked: number[] = $state([])
  let pickedOne: number | null = $state(null)
  let message: string | null = $state(null)
  let isAdding = $state(false)

  const shown = $derived(
    files.filter((file) => file.path.toLowerCase().includes(search.trim().toLowerCase()))
  )

  $effect(() => {
    if (open) {
      search = ''
      picked = []
      pickedOne = null
      message = null
      refresh()
    }
  })

  async function refresh(): Promise<void> {
    files = await window.editor.library.list()
  }

  async function addToLibrary(): Promise<void> {
    isAdding = true

    try {
      const result = await window.editor.library.add()
      message =
        result.refused.length > 0
          ? `Not videos this app can read: ${result.refused.join(', ')}`
          : null
      await refresh()

      if (result.added.length > 0) {
        if (isForSection) {
          pickedOne = result.added[0].id
        } else {
          picked = [...new Set([...picked, ...result.added.map((file) => file.id)])]
        }
      }
    } finally {
      isAdding = false
    }
  }

  async function confirm(): Promise<void> {
    const ids = isForSection ? (pickedOne === null ? [] : [pickedOne]) : picked

    if (ids.length === 0) {
      message = isForSection ? 'Pick a file first.' : 'Tick at least one file.'

      return
    }

    try {
      await onPick(ids)
      open = false
    } catch (failure) {
      message = (failure as Error).message
    }
  }
</script>

<Dialog
  bind:open
  title={isForSection ? `A file for “${sectionTitle}”` : 'New sections from the library'}
  lede={isForSection
    ? 'Pick the file this section plays. Its title and place stay the same.'
    : 'Each file you tick becomes a section of its own, in file-name order.'}
>
  <div class="stack">
    <div class="cluster">
      <input
        class="input library__search"
        type="search"
        placeholder="Search by file name or folder"
        aria-label="Search the library"
        bind:value={search}
      />
      <button
        class="btn btn--outline btn--s"
        type="button"
        disabled={isAdding}
        onclick={addToLibrary}
      >
        {isAdding ? 'Reading the files…' : isForSection ? 'Add a new file…' : 'Add new files…'}
      </button>
    </div>

    {#if message}
      <p class="text-xs" data-intent="danger">{message}</p>
    {/if}

    {#if shown.length === 0}
      <p class="text-secondary">
        {search.trim() !== ''
          ? 'No files match.'
          : 'The library is empty. Add a new file to start it.'}
      </p>
    {:else}
      <div class="row-list library__list">
        {#each shown as file (file.id)}
          {@const isCurrent = isForSection && file.id === currentFileId}
          <label class="row library__row">
            {#if isForSection}
              <input
                class="radio"
                type="radio"
                name="picked-file"
                value={file.id}
                bind:group={pickedOne}
                disabled={isCurrent}
              />
            {:else}
              <input class="checkbox" type="checkbox" value={file.id} bind:group={picked} />
            {/if}
            <div class="row__body">
              <div class="row__title">
                {file.filename}
                {#if isCurrent}
                  <span class="badge">In this section now</span>
                {/if}
                {#if file.status === 'missing'}
                  <span class="badge" data-intent="danger">File missing</span>
                {/if}
              </div>
              <div class="row__meta text-xs">
                {[
                  formatDuration(file.durationMs),
                  `${file.displayWidth}×${file.displayHeight}`,
                  file.hasAudio ? null : 'no sound',
                  file.usedIn.length === 0
                    ? 'not used yet'
                    : file.usedIn.length === 1
                      ? 'used once'
                      : `used ${file.usedIn.length} times`,
                  file.path.slice(0, file.path.lastIndexOf('/'))
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
          </label>
        {/each}
      </div>
    {/if}
  </div>

  {#snippet footer()}
    <button class="btn btn--ghost" type="button" onclick={() => (open = false)}>Cancel</button>
    <button class="btn btn--solid" type="button" onclick={confirm}>
      {isForSection ? 'Use this file' : 'Make sections'}
    </button>
  {/snippet}
</Dialog>

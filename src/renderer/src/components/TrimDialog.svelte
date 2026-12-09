<!--
  Trim one section: play its file, mark where the section starts and ends
  ("Start here" / "End here" copy the playhead), or type the times.
-->
<script lang="ts">
  import type { Section } from '../../../shared/api'
  import { formatClock, parseClock } from '../format'
  import Dialog from './Dialog.svelte'

  interface Props {
    open: boolean
    section: Section | null
    onSaved: () => Promise<void>
  }

  let { open = $bindable(), section, onSaved }: Props = $props()

  let video: HTMLVideoElement | undefined = $state()
  let start = $state('')
  let end = $state('')
  let error: string | null = $state(null)

  const canPreview = $derived(section?.file !== null && section?.file?.status !== 'missing')

  $effect(() => {
    if (open && section) {
      start = section.trimStartMs === null ? '' : formatClock(section.trimStartMs)
      end = section.trimEndMs === null ? '' : formatClock(section.trimEndMs)
      error = null
    }
  })

  function mark(which: 'start' | 'end'): void {
    if (!video) {
      return
    }

    const time = formatClock(video.currentTime * 1000)

    if (which === 'start') {
      start = time
    } else {
      end = time
    }
  }

  /** Jump the preview to where the section now starts, to check the cut. */
  function preview(which: 'start' | 'end'): void {
    const ms = parseClock(which === 'start' ? start : end)

    if (video && typeof ms === 'number') {
      video.currentTime = ms / 1000
    }
  }

  async function save(startMs: number | null, endMs: number | null): Promise<void> {
    if (!section) {
      return
    }

    try {
      await window.editor.sections.trim(section.id, startMs, endMs)
      open = false
      await onSaved()
    } catch (failure) {
      error = (failure as Error).message
    }
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault()
    const startMs = parseClock(start)
    const endMs = parseClock(end)

    if (startMs === undefined || endMs === undefined) {
      error = 'Write a time like 1:05.5.'

      return
    }

    save(startMs, endMs)
  }
</script>

<Dialog
  bind:open
  title="Trim this section"
  lede="Play the file, then mark where the section should start and end."
>
  <form id="trim-form" class="stack" onsubmit={submit}>
    {#if section?.file && canPreview}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video
        class="trimmer__video"
        bind:this={video}
        src={window.editor.fileUrl(section.file.id)}
        controls
        preload="metadata"
      ></video>
    {:else}
      <p class="text-xs text-secondary">No preview: the file is missing. Type the times instead.</p>
    {/if}

    <div class="cluster">
      <div class="field">
        <label class="field__label" for="trim-start">Start</label>
        <input
          class="input"
          id="trim-start"
          type="text"
          inputmode="decimal"
          placeholder="0:00.0"
          bind:value={start}
          onchange={() => preview('start')}
        />
      </div>
      {#if canPreview}
        <button class="btn btn--outline btn--s" type="button" onclick={() => mark('start')}>
          Start here
        </button>
      {/if}
      <div class="field">
        <label class="field__label" for="trim-end">End</label>
        <input
          class="input"
          id="trim-end"
          type="text"
          inputmode="decimal"
          placeholder="The end"
          bind:value={end}
          onchange={() => preview('end')}
        />
      </div>
      {#if canPreview}
        <button class="btn btn--outline btn--s" type="button" onclick={() => mark('end')}>
          End here
        </button>
      {/if}
    </div>

    {#if error}
      <p class="text-xs" data-intent="danger">{error}</p>
    {/if}
  </form>

  {#snippet footer()}
    <button class="btn btn--ghost" type="button" onclick={() => save(null, null)}>
      Clear trim
    </button>
    <button class="btn btn--ghost" type="button" onclick={() => (open = false)}>Cancel</button>
    <button class="btn btn--solid" type="submit" form="trim-form">Save trim</button>
  {/snippet}
</Dialog>

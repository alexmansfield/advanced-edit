<!--
  The project played live from its edits, the way the export joins it: each
  section's trim less its cuts, one after another, in the project's frame and
  fit. Nothing is rendered, so it's ready at once and always current; the
  export is still what makes the file.

  Two video elements take turns. While one plays, the other waits paused at
  the start of the next stretch, so a cut or the next section doesn't stall
  on loading a file: at each boundary the waiting one is shown and played.
  The timeline under the picture has one segment per section.
-->
<script lang="ts">
  import type { Fit, Section } from '../../../shared/api'
  import { untrack } from 'svelte'
  import { formatDuration } from '../format'
  import { pieceAt, planPreview, type PreviewPiece } from '../preview-plan'
  import Icon from './Icon.svelte'

  interface Props {
    sections: Section[]
    ratio: { width: number; height: number }
    fit: Fit
  }

  let { sections, ratio, fit }: Props = $props()

  // Planned once, as the preview opens: edits can't be made while it's up.
  const plan = planPreview(untrack(() => sections))
  const lastIndex = plan.pieces.length - 1

  let decks: HTMLVideoElement[] = $state([])
  let backdrop: HTMLCanvasElement | undefined = $state()
  let chapterElements: HTMLElement[] = $state([])
  /** The deck being shown. */
  let active = $state(0)
  /** The piece the shown deck plays. */
  let current = $state(0)
  let positionMs = $state(0)
  let isPlaying = $state(false)
  let isMuted = $state(false)
  /** The file each deck has loaded, so moving within one file doesn't load it again. */
  const loadedFile: (number | null)[] = [null, null]

  const chapterIndex = $derived(plan.pieces[current]?.chapter ?? 0)
  const chapter = $derived(plan.chapters[chapterIndex])

  /** Put a deck at a point in a piece, loading the piece's file if need be. */
  function cue(deck: number, piece: PreviewPiece | undefined, offsetMs = 0): void {
    const video = decks[deck]

    if (!video || !piece) {
      return
    }

    const seconds = (piece.startMs + offsetMs) / 1000

    if (loadedFile[deck] !== piece.fileId) {
      loadedFile[deck] = piece.fileId
      video.src = window.editor.fileUrl(piece.fileId)
    }

    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      video.currentTime = seconds
    } else {
      video.addEventListener('loadedmetadata', () => (video.currentTime = seconds), {
        once: true
      })
    }
  }

  /** Jump to a moment of the whole preview, playing on if it was playing. */
  function seek(atMs: number): void {
    const clamped = Math.min(Math.max(atMs, 0), plan.durationMs)
    const index = pieceAt(plan, clamped)
    const piece = plan.pieces[index]

    decks[active]?.pause()
    current = index
    cue(active, piece, Math.min(clamped - piece.atMs, piece.endMs - piece.startMs))
    cue(1 - active, plan.pieces[index + 1])
    positionMs = clamped

    if (isPlaying) {
      decks[active]?.play().catch(() => (isPlaying = false))
    }
  }

  /** Hand over to the waiting deck, and cue the one after on the deck let go. */
  function advance(): void {
    if (current >= lastIndex) {
      decks[active]?.pause()
      isPlaying = false
      positionMs = plan.durationMs

      return
    }

    const previous = active

    active = 1 - active
    current++
    decks[active]?.play().catch(() => (isPlaying = false))
    decks[previous]?.pause()
    cue(previous, plan.pieces[current + 1])
  }

  /** Keep the position up to date and hand over at the end of each piece. */
  function follow(): void {
    const piece = plan.pieces[current]
    const video = decks[active]

    if (!piece || !video) {
      return
    }

    const ms = video.currentTime * 1000

    positionMs = piece.atMs + Math.min(Math.max(ms - piece.startMs, 0), piece.endMs - piece.startMs)

    if (ms >= piece.endMs - 20 || video.ended) {
      advance()
    }
  }

  // While playing, check about once a frame. `timeupdate` comes too rarely to
  // catch a cut in time (as in SectionPlayer).
  $effect(() => {
    if (!isPlaying) {
      return
    }

    const timer = setInterval(follow, 30)

    return () => clearInterval(timer)
  })

  function play(): void {
    if (positionMs >= plan.durationMs - 50) {
      seek(0)
    }

    isPlaying = true
    decks[active]?.play().catch(() => (isPlaying = false))
  }

  function pause(): void {
    isPlaying = false
    decks[active]?.pause()
  }

  function toggle(): void {
    if (isPlaying) {
      pause()
    } else {
      play()
    }
  }

  /** Back to this section's start, or to the one before when already near it. */
  function previousChapter(): void {
    const target =
      positionMs - chapter.atMs > 2000 || chapterIndex === 0
        ? chapter
        : plan.chapters[chapterIndex - 1]

    seek(target.atMs)
  }

  function nextChapter(): void {
    const target = plan.chapters[chapterIndex + 1]

    if (target) {
      seek(target.atMs)
    }
  }

  // Start from the top as soon as both decks exist.
  $effect(() => {
    if (decks[0] && decks[1]) {
      untrack(() => {
        seek(0)
        play()
      })
    }
  })

  // Blurred fill: draw the shown frame small onto a canvas behind the
  // picture and blur it, as the export blurs a filled copy of the file.
  $effect(() => {
    const canvas = backdrop
    const context = canvas?.getContext('2d')

    if (!canvas || !context) {
      return
    }

    let frame = requestAnimationFrame(function draw() {
      const video = decks[active]

      if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth) {
        const scale = Math.max(canvas.width / video.videoWidth, canvas.height / video.videoHeight)
        const width = video.videoWidth * scale
        const height = video.videoHeight * scale

        context.drawImage(
          video,
          (canvas.width - width) / 2,
          (canvas.height - height) / 2,
          width,
          height
        )
      }

      frame = requestAnimationFrame(draw)
    })

    return () => cancelAnimationFrame(frame)
  })

  /** The moment of the preview under a point of the timeline. */
  function timeAtPoint(x: number): number {
    for (const [index, element] of chapterElements.entries()) {
      const rect = element.getBoundingClientRect()
      const { atMs, durationMs } = plan.chapters[index]

      if (x <= rect.right || index === chapterElements.length - 1) {
        return atMs + Math.min(Math.max((x - rect.left) / rect.width, 0), 1) * durationMs
      }
    }

    return 0
  }

  function onTimelineDown(event: PointerEvent): void {
    const timeline = event.currentTarget as HTMLElement

    timeline.setPointerCapture(event.pointerId)
    seek(timeAtPoint(event.clientX))
  }

  function onTimelineMove(event: PointerEvent): void {
    if ((event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId)) {
      seek(timeAtPoint(event.clientX))
    }
  }

  function onTimelineKey(event: KeyboardEvent): void {
    const moves: Record<string, () => number> = {
      ArrowLeft: () => positionMs - 5000,
      ArrowRight: () => positionMs + 5000,
      Home: () => 0,
      End: () => plan.durationMs
    }

    if (event.key === ' ') {
      event.preventDefault()
      toggle()
    } else if (moves[event.key]) {
      event.preventDefault()
      seek(moves[event.key]())
    }
  }

  function fillOf(atMs: number, durationMs: number): number {
    return Math.min(Math.max((positionMs - atMs) / durationMs, 0), 1) * 100
  }

  /** Whole seconds, so the clock doesn't run ahead of the picture. */
  function clock(ms: number): string {
    return formatDuration(Math.floor(ms / 1000) * 1000)
  }
</script>

<div class="preview" class:preview--crop={fit === 'crop'}>
  <!-- The picture plays and pauses on a click, as players do; the button below does the same. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="preview__stage"
    style="--frame-width: {ratio.width}; --frame-height: {ratio.height}"
    onclick={toggle}
  >
    {#if fit === 'blur'}
      <canvas
        class="preview__backdrop"
        bind:this={backdrop}
        width="64"
        height={Math.max(1, Math.round((64 * ratio.height) / ratio.width))}
      ></canvas>
    {/if}
    {#each [0, 1] as deck (deck)}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video
        class="preview__deck"
        class:preview__deck--shown={deck === active}
        bind:this={decks[deck]}
        muted={isMuted}
        preload="auto"
        playsinline
      ></video>
    {/each}
  </div>

  <div
    class="preview__timeline"
    role="slider"
    tabindex="0"
    aria-label="Position in the preview"
    aria-valuemin={0}
    aria-valuemax={Math.round(plan.durationMs / 1000)}
    aria-valuenow={Math.round(positionMs / 1000)}
    aria-valuetext="{clock(positionMs)} of {formatDuration(
      plan.durationMs
    )}, in {chapter.number}. {chapter.title}"
    onpointerdown={onTimelineDown}
    onpointermove={onTimelineMove}
    onkeydown={onTimelineKey}
  >
    {#each plan.chapters as part, index (part.number)}
      <div
        class="preview__chapter"
        class:preview__chapter--current={index === chapterIndex}
        style="flex-grow: {part.durationMs}"
        title="{part.number}. {part.title}"
        bind:this={chapterElements[index]}
      >
        <div class="preview__fill" style="width: {fillOf(part.atMs, part.durationMs)}%"></div>
      </div>
    {/each}
  </div>

  <div class="preview__controls">
    <button
      class="btn btn--ghost btn--icon btn--s preview__button"
      type="button"
      aria-label="Back to the start of this section"
      title="Back a section"
      onclick={previousChapter}
    >
      <Icon name="previous" />
    </button>
    <!-- Focus starts here, so Space plays and pauses straight away. -->
    <!-- svelte-ignore a11y_autofocus -->
    <button
      class="btn btn--ghost btn--icon preview__button preview__toggle"
      type="button"
      aria-label={isPlaying ? 'Pause' : 'Play'}
      onclick={toggle}
      autofocus
    >
      <Icon name={isPlaying ? 'pause' : 'play'} />
    </button>
    <button
      class="btn btn--ghost btn--icon btn--s preview__button"
      type="button"
      aria-label="On to the next section"
      title="Next section"
      disabled={chapterIndex >= plan.chapters.length - 1}
      onclick={nextChapter}
    >
      <Icon name="next" />
    </button>
    <span class="preview__time">{clock(positionMs)} / {formatDuration(plan.durationMs)}</span>
    <span class="preview__now">
      <span class="preview__number">{chapter.number}.</span>
      {chapter.title}
    </span>
    <button
      class="btn btn--ghost btn--icon btn--s preview__sound"
      type="button"
      aria-label={isMuted ? 'Turn the sound on' : 'Mute'}
      aria-pressed={isMuted}
      title={isMuted ? 'Turn the sound on' : 'Mute'}
      onclick={() => (isMuted = !isMuted)}
    >
      <Icon name={isMuted ? 'muted' : 'sound'} />
    </button>
  </div>
</div>

<style>
  .preview {
    display: grid;
    gap: 10px;
  }

  .preview__stage {
    position: relative;
    width: min(100%, calc(66vh * var(--frame-width) / var(--frame-height)));
    aspect-ratio: var(--frame-width) / var(--frame-height);
    margin-inline: auto;
    overflow: hidden;
    border-radius: var(--radius);
    background: #000;
    cursor: pointer;
  }

  .preview__backdrop {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    filter: blur(14px);
    transform: scale(1.15);
  }

  .preview__deck {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    visibility: hidden;
  }

  .preview--crop .preview__deck {
    object-fit: cover;
  }

  .preview__deck--shown {
    visibility: visible;
  }

  /* A tall hit area around a thin bar, one segment per section. */
  .preview__timeline {
    display: flex;
    gap: 3px;
    padding: 6px 0;
    cursor: pointer;
    touch-action: none;
  }

  .preview__timeline:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    border-radius: 4px;
  }

  .preview__chapter {
    position: relative;
    flex-basis: 0;
    min-width: 4px;
    height: 6px;
    overflow: hidden;
    border-radius: 3px;
    background: var(--border);
    transition: transform 0.12s;
  }

  .preview__timeline:hover .preview__chapter {
    transform: scaleY(1.35);
  }

  .preview__fill {
    height: 100%;
    background: var(--accent);
  }

  .preview__controls {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }

  .preview__button :global(.icon) {
    fill: currentColor;
  }

  .preview__toggle :global(.icon) {
    width: 18px;
    height: 18px;
  }

  .preview__time {
    margin: 0 10px 0 6px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .preview__now {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--text-secondary);
    font-size: 13px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .preview__number {
    font-variant-numeric: tabular-nums;
  }

  .preview__sound {
    color: var(--text-secondary);
  }
</style>

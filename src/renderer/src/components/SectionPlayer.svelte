<!--
  Plays one section's file the way the export will: from the trim start to
  the trim end, jumping over cuts. Under the video, the sound wave and the
  bar share one timeline, with the cuts hatched in red. "Skip cuts" (over
  the video, with mute and full screen) turns skipping off, to hear what a
  cut takes out.
  Given `onCutChange`, each cut gets a grip at either edge. Given
  `onTrimChange`, the timeline shows the whole file, the parts trimmed off
  dimmed, and the trim gets a grip at either end. Dragging a grip zooms the
  timeline in around it, so an edge can be put on the end of a word, and the
  video shows the frame at the edge; letting go saves it. `markedMs` draws a
  cut being marked, from there to the playhead.
  It fills the height it's given: the timeline takes what it needs along the
  bottom and the video gets the rest.
  The file itself is never changed.
-->
<script lang="ts">
  import type { Cut, Waveform as WaveformData } from '../../../shared/api'
  import { mergeRanges, type Range } from '../../../shared/cuts'
  import {
    blendViews,
    moveEdge,
    msToX,
    panToKeep,
    SHORTEST_CUT_MS,
    SHORTEST_TRIM_MS,
    xToMs,
    zoomAround,
    type View
  } from '../../../shared/timeline'
  import { formatClock } from '../format'
  import Waveform from './Waveform.svelte'

  interface Props {
    fileId: number
    durationMs: number
    trimStartMs: number | null
    trimEndMs: number | null
    cuts: Cut[]
    skipCuts?: boolean
    autoplay?: boolean
    /** Where a cut being marked starts; it's drawn from there to the playhead. */
    markedMs?: number | null
    /** Called as the playhead moves, with its place in the file. */
    onTime?: (ms: number) => void
    /**
     * Save a cut whose edge was dragged. A rejection's message shows under
     * the player and the edge goes back.
     */
    onCutChange?: (cutId: number, startMs: number, endMs: number) => Promise<void>
    /** Save a trim whose end was dragged; a rejection is shown the same way. */
    onTrimChange?: (startMs: number, endMs: number) => Promise<void>
  }

  let {
    fileId,
    durationMs,
    trimStartMs,
    trimEndMs,
    cuts,
    skipCuts = $bindable(true),
    autoplay = false,
    markedMs = null,
    onTime,
    onCutChange,
    onTrimChange
  }: Props = $props()

  /** How much of the file the timeline shows while an edge is moved. */
  const ZOOMED_SPAN_MS = 4_000
  const ZOOM_DURATION_MS = 200
  /** Within this share of either side, a dragged edge carries the view along. */
  const PAN_MARGIN = 0.08
  /** The same for the pointer, but never wider than this, however wide the timeline. */
  const PAN_MARGIN_MAX_PX = 40
  /** How fast the view is carried along: this share of its width per frame. */
  const PAN_STEP = 1 / 60
  /** Arrow keys move a focused edge this far; with Shift, ten times as far. */
  const NUDGE_MS = 10
  /** After the last arrow key, the edge is saved this long later. */
  const NUDGE_SAVE_DELAY_MS = 700

  type Edge = 'start' | 'end'
  const EDGES: Edge[] = ['start', 'end']

  /** What a grip moves: a cut (by its id) or the section's trim. */
  type Target = number | 'trim'

  interface Drag {
    target: Target
    edge: Edge
    original: Range
    by: 'pointer' | 'keys'
    /** The pointer across the timeline, in pixels, less where on the grip it took hold. */
    pointerX: number | null
    grabOffset: number
  }

  let player: HTMLDivElement | undefined = $state()
  let video: HTMLVideoElement | undefined = $state()
  let bar: HTMLDivElement | undefined = $state()
  let positionMs = $state(0)
  let isPaused = $state(true)
  let isMuted = $state(false)
  let isFullscreen = $state(false)

  let waveform: WaveformData | null = $state(null)
  let waveStatus: 'loading' | 'ready' | 'none' = $state('loading')

  /** The zoomed view while an edge is moved (or the zoom eases out); null shows the whole trim. */
  let zoomedView: View | null = $state(null)
  let drag = $state<Drag | null>(null)
  /** The cut or trim being moved, as it is now, shown in place of the saved one until the save lands. */
  let moved = $state<{ target: Target; range: Range } | null>(null)
  let editError: string | null = $state(null)

  const movedTrim = $derived(moved?.target === 'trim' ? moved.range : null)
  const windowStart = $derived(movedTrim?.startMs ?? trimStartMs ?? 0)
  const windowEnd = $derived(movedTrim?.endMs ?? trimEndMs ?? durationMs)
  /** Zoomed out, the timeline shows the trim, or the whole file while the trim can be changed. */
  const wholeView = $derived(
    onTrimChange
      ? { startMs: 0, endMs: durationMs }
      : { startMs: trimStartMs ?? 0, endMs: trimEndMs ?? durationMs }
  )
  const view = $derived(zoomedView ?? wholeView)
  const shownCuts = $derived(
    moved === null || moved.target === 'trim'
      ? cuts
      : cuts.map((cut) => (cut.id === moved!.target ? { ...cut, ...moved!.range } : cut))
  )
  /** The parts of the file trimmed off, dimmed on the timeline. */
  const trimmedOff = $derived(
    [
      { startMs: 0, endMs: windowStart },
      { startMs: windowEnd, endMs: durationMs }
    ].filter((range) => range.endMs > range.startMs)
  )
  /** The cut being marked, from where it was started to the playhead. */
  const marking = $derived(
    markedMs === null
      ? null
      : { startMs: Math.min(markedMs, positionMs), endMs: Math.max(markedMs, positionMs) }
  )
  /** Every grip on the timeline: the trim's two ends, then each cut's two edges. */
  const grips = $derived([
    ...(onTrimChange
      ? EDGES.map((edge) => ({
          target: 'trim' as Target,
          edge,
          range: { startMs: windowStart, endMs: windowEnd },
          label: edge === 'start' ? 'Start of the section' : 'End of the section'
        }))
      : []),
    ...(onCutChange
      ? shownCuts.flatMap((cut) =>
          EDGES.map((edge) => ({
            target: cut.id as Target,
            edge,
            range: { startMs: cut.startMs, endMs: cut.endMs },
            label: `${edge === 'start' ? 'Start' : 'End'} of ${cut.label ?? 'cut'}`
          }))
        )
      : [])
  ])
  /** Cuts as the player skips them: joined where they overlap, clipped to the trim. */
  const skips = $derived(
    mergeRanges(shownCuts)
      .map((cut) => ({
        startMs: Math.max(cut.startMs, windowStart),
        endMs: Math.min(cut.endMs, windowEnd)
      }))
      .filter((cut) => cut.endMs > cut.startMs)
  )
  /** Where the dragged edge is, for the time slot and its tag. */
  const dragMs = $derived(
    drag && moved ? (drag.edge === 'start' ? moved.range.startMs : moved.range.endMs) : null
  )

  /** Where `ms` is across the timeline as it is now, as a percentage. */
  const percent = (ms: number): number => msToX(view, 100, ms)
  const isShown = (ms: number): boolean => ms >= view.startMs && ms <= view.endMs

  /** A stretch drawn on the timeline: its left and width, clipped to what's shown. */
  function placement(range: Range): string | null {
    const left = Math.max(range.startMs, view.startMs)
    const right = Math.min(range.endMs, view.endMs)

    return right > left
      ? `left: ${percent(left)}%; width: ${percent(right) - percent(left)}%`
      : null
  }

  $effect(() => {
    const id = fileId
    let isCurrent = true
    waveform = null
    waveStatus = 'loading'

    // Called inside `then`, so a failure of any kind (even a call that
    // throws at once) lands in `catch` rather than leaving "Drawing sound…".
    Promise.resolve()
      .then(() => window.editor.library.waveform(id))
      .then((loaded) => {
        if (isCurrent) {
          waveform = loaded
          waveStatus = loaded ? 'ready' : 'none'
        }
      })
      .catch(() => {
        if (isCurrent) {
          waveStatus = 'none'
        }
      })

    return () => {
      isCurrent = false
    }
  })

  /** Move the playhead to `ms` in the file, kept inside the trim. */
  export function seek(ms: number): void {
    if (video) {
      video.currentTime = Math.min(Math.max(ms, windowStart), windowEnd) / 1000
      positionMs = video.currentTime * 1000
    }
  }

  export function play(): void {
    if (video && positionMs >= windowEnd - 50) {
      seek(windowStart)
    }

    video?.play().catch(() => {})
  }

  export function pause(): void {
    video?.pause()
  }

  /** Where the playhead is in the file, in milliseconds. */
  export function currentMs(): number {
    return (video?.currentTime ?? 0) * 1000
  }

  /** Hold the playhead to the rules: stop at the trim end, jump over cuts. */
  function follow(ms: number): void {
    positionMs = ms
    onTime?.(ms)

    if (!video) {
      return
    }

    if (ms >= windowEnd) {
      video.pause()
      video.currentTime = windowEnd / 1000

      return
    }

    if (ms < windowStart - 50) {
      video.currentTime = windowStart / 1000

      return
    }

    const inside =
      skipCuts && !video.paused && skips.find((cut) => ms >= cut.startMs && ms < cut.endMs)

    if (inside) {
      if (inside.endMs >= windowEnd) {
        video.pause()
      }

      video.currentTime = inside.endMs / 1000
    }
  }

  // While playing, check the playhead about once a frame (every 30 ms).
  // `timeupdate` alone fires too rarely to catch the start of a cut in
  // time, and per-frame video callbacks only arrive while the window is
  // actually being drawn.
  $effect(() => {
    const element = video

    if (!element || isPaused) {
      return
    }

    const timer = setInterval(() => follow(element.currentTime * 1000), 30)

    return () => clearInterval(timer)
  })

  function onLoaded(): void {
    seek(windowStart)

    if (autoplay) {
      play()
    }
  }

  function toggle(): void {
    if (video?.paused) {
      play()
    } else {
      pause()
    }
  }

  /** The time under the pointer, through the timeline as it is now. */
  function timeAt(event: PointerEvent): number {
    const box = (bar ?? (event.currentTarget as HTMLElement)).getBoundingClientRect()

    return Math.min(
      Math.max(xToMs(view, box.width, event.clientX - box.left), view.startMs),
      view.endMs
    )
  }

  function scrubTo(event: PointerEvent): void {
    seek(timeAt(event))
  }

  function scrubHandlers(element: HTMLElement): () => void {
    const down = (event: PointerEvent): void => {
      element.setPointerCapture(event.pointerId)
      scrubTo(event)
    }
    const move = (event: PointerEvent): void => {
      if (event.buttons === 1) {
        scrubTo(event)
      }
    }
    element.addEventListener('pointerdown', down)
    element.addEventListener('pointermove', move)

    return () => {
      element.removeEventListener('pointerdown', down)
      element.removeEventListener('pointermove', move)
    }
  }

  function onBarKey(event: KeyboardEvent): void {
    const steps: Record<string, number> = { ArrowLeft: -5_000, ArrowRight: 5_000 }

    if (event.key in steps) {
      event.preventDefault()
      seek(positionMs + steps[event.key])
    }
  }

  /**
   * Space plays and pauses when focus is anywhere in the player (the bar, a
   * grip) or nowhere in particular, as after a dialog closes or the section
   * reloads. Fields, buttons and menus keep Space for themselves, and while a
   * dialog is open only a player inside it answers.
   */
  function onDocumentKey(event: KeyboardEvent): void {
    if (event.key !== ' ' || event.defaultPrevented || event.repeat || !player) {
      return
    }

    const target = event.target as HTMLElement
    const isOurs = player.contains(target)
    const isLoose = target === document.body || target === document.documentElement
    const keepsSpace =
      ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName) || target.isContentEditable
    const openDialog = document.querySelector('dialog[open]')

    if (keepsSpace || !(isOurs || (isLoose && player.closest('dialog') === openDialog))) {
      return
    }

    event.preventDefault()
    toggle()
  }

  $effect(() => {
    document.addEventListener('keydown', onDocumentKey)

    return () => document.removeEventListener('keydown', onDocumentKey)
  })

  // ---- Showing the frame at a moving edge ----
  //
  // A seek into long-GOP video can take longer than a frame, so seeks are
  // never stacked: the next one starts when the last lands, always to the
  // latest place. The picture keeps up instead of falling behind.

  let isSeeking = false
  let nextSeekMs: number | null = null

  function showFrameAt(ms: number): void {
    // Just short of the trim end, which `follow` would otherwise hold to.
    nextSeekMs = Math.min(ms, windowEnd - 1)

    if (!isSeeking) {
      seekToNext()
    }
  }

  function seekToNext(): void {
    if (!video || nextSeekMs === null) {
      isSeeking = false

      return
    }

    isSeeking = true
    video.currentTime = nextSeekMs / 1000
    nextSeekMs = null
  }

  function onSeeked(): void {
    follow((video?.currentTime ?? 0) * 1000)

    if (isSeeking) {
      seekToNext()
    }
  }

  // ---- Zooming and carrying the view along ----

  let easing: { from: View; to: View; startedAt: number; then: View | null } | null = null
  let frame = 0

  /** Ease the view to `to`; when done it becomes `then` (null for the whole trim). */
  function easeTo(to: View, then: View | null): void {
    easing = { from: view, to, startedAt: performance.now(), then }
    runFrames()
  }

  function runFrames(): void {
    if (frame === 0) {
      frame = requestAnimationFrame(onFrame)
    }
  }

  function onFrame(now: number): void {
    frame = 0

    if (easing) {
      const progress = Math.min(1, (now - easing.startedAt) / ZOOM_DURATION_MS)
      const eased = 1 - (1 - progress) ** 3
      zoomedView = progress < 1 ? blendViews(easing.from, easing.to, eased) : easing.then

      if (progress >= 1) {
        easing = null
      }

      runFrames()

      return
    }

    if (drag?.by === 'pointer' && drag.pointerX !== null && zoomedView && moved && bar) {
      const width = bar.getBoundingClientRect().width
      const length = zoomedView.endMs - zoomedView.startMs
      // Follow where the edge can actually go, so the view stops when the
      // edge meets the other edge or the end of the trim.
      const wanted = xToMs(zoomedView, width, drag.pointerX)
      const reachable = edgeOf(placeEdge(drag.target, moved.range, drag.edge, wanted), drag.edge)
      const panned = panToKeep(
        zoomedView,
        reachable,
        length * Math.min(PAN_MARGIN, PAN_MARGIN_MAX_PX / width),
        wholeView,
        length * PAN_STEP
      )

      zoomedView = panned
      moveEdgeTo(xToMs(panned, width, drag.pointerX))

      runFrames()
    }
  }

  $effect(() => () => {
    cancelAnimationFrame(frame)
    clearTimeout(nudgeTimer)
  })

  // ---- Moving an edge ----

  function edgeOf(range: Range, edge: Edge): number {
    return edge === 'start' ? range.startMs : range.endMs
  }

  /**
   * `range` with its `edge` moved as near `ms` as it may go: a trim anywhere
   * in the file, a cut only inside the trim, each no shorter than its least.
   */
  function placeEdge(target: Target, range: Range, edge: Edge, ms: number): Range {
    const isTrim = target === 'trim'
    const low = isTrim ? 0 : windowStart
    const high = isTrim ? durationMs : windowEnd
    const shortest = isTrim ? SHORTEST_TRIM_MS : SHORTEST_CUT_MS

    return moveEdge(range, edge, Math.min(Math.max(ms, low), high), durationMs, shortest)
  }

  function beginMove(
    target: Target,
    range: Range,
    edge: Edge,
    by: Drag['by'],
    grip: HTMLElement
  ): Drag {
    video?.pause()
    editError = null
    const original = { startMs: range.startMs, endMs: range.endMs }
    const ms = edgeOf(original, edge)
    const width = bar?.getBoundingClientRect().width ?? 1
    // Zoom in keeping the edge where it is on screen, so it stays under the pointer.
    const anchor = Math.min(Math.max(msToX(view, width, ms) / width, 0), 1)

    const zoomed = zoomAround(ms, ZOOMED_SPAN_MS, wholeView, anchor)

    drag = { target, edge, original, by, pointerX: null, grabOffset: 0 }
    moved = { target, range: original }
    grip.focus()
    easeTo(zoomed, zoomed)
    showFrameAt(ms)

    return drag
  }

  function moveEdgeTo(ms: number): void {
    if (!drag || !moved) {
      return
    }

    const clamped = Math.min(Math.max(ms, view.startMs), view.endMs)
    const range = placeEdge(drag.target, moved.range, drag.edge, clamped)

    if (edgeOf(range, drag.edge) === edgeOf(moved.range, drag.edge)) {
      return
    }

    moved = { target: drag.target, range }
    showFrameAt(edgeOf(range, drag.edge))
  }

  function zoomOut(): void {
    easeTo(wholeView, null)
  }

  /** Save the moved edge; a refusal puts it back and says why. */
  async function finishMove(): Promise<void> {
    clearTimeout(nudgeTimer)
    const finished = drag
    const range = moved?.range

    drag = null
    zoomOut()

    if (!finished || !range) {
      moved = null

      return
    }

    if (range.startMs === finished.original.startMs && range.endMs === finished.original.endMs) {
      moved = null

      return
    }

    try {
      if (finished.target === 'trim') {
        await onTrimChange?.(range.startMs, range.endMs)
      } else {
        await onCutChange?.(finished.target, range.startMs, range.endMs)
      }
    } catch (failure) {
      editError = (failure as Error).message
    } finally {
      moved = null
    }
  }

  function cancelMove(): void {
    clearTimeout(nudgeTimer)

    if (drag) {
      showFrameAt(edgeOf(drag.original, drag.edge))
    }

    drag = null
    moved = null
    zoomOut()
  }

  function onGripDown(event: PointerEvent, target: Target, range: Range, edge: Edge): void {
    if (event.button !== 0 || !bar) {
      return
    }

    event.preventDefault()
    event.stopPropagation()
    const grip = event.currentTarget as HTMLElement
    grip.setPointerCapture(event.pointerId)
    const started = beginMove(target, range, edge, 'pointer', grip)
    const box = bar.getBoundingClientRect()
    started.grabOffset = event.clientX - box.left - msToX(view, box.width, edgeOf(range, edge))
  }

  function onGripMove(event: PointerEvent): void {
    if (drag?.by !== 'pointer' || !bar) {
      return
    }

    const box = bar.getBoundingClientRect()
    drag.pointerX = event.clientX - box.left - drag.grabOffset

    if (!easing) {
      moveEdgeTo(xToMs(view, box.width, drag.pointerX))
      runFrames()
    }
  }

  function onGripUp(): void {
    if (drag?.by === 'pointer') {
      finishMove()
    }
  }

  let nudgeTimer: ReturnType<typeof setTimeout> | undefined

  function onGripKey(event: KeyboardEvent, target: Target, range: Range, edge: Edge): void {
    if (event.key === 'Escape' && drag) {
      event.preventDefault()
      event.stopPropagation()
      cancelMove()

      return
    }

    if (event.key === 'Enter' && drag) {
      event.preventDefault()
      finishMove()

      return
    }

    const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0

    if (direction === 0 || (drag && drag.by !== 'keys')) {
      return
    }

    event.preventDefault()

    if (!drag) {
      beginMove(target, range, edge, 'keys', event.currentTarget as HTMLElement)
    }

    const step = direction * NUDGE_MS * (event.shiftKey ? 10 : 1)
    const nudged = placeEdge(target, moved!.range, edge, edgeOf(moved!.range, edge) + step)
    moved = { target, range: nudged }

    // Arrows aren't held to the zoomed view, so carry the view along instead.
    if (zoomedView && !easing) {
      const margin = (zoomedView.endMs - zoomedView.startMs) * PAN_MARGIN
      zoomedView = panToKeep(zoomedView, edgeOf(nudged, edge), margin, wholeView)
    }

    showFrameAt(edgeOf(nudged, edge))
    clearTimeout(nudgeTimer)
    nudgeTimer = setTimeout(finishMove, NUDGE_SAVE_DELAY_MS)
  }

  $effect(() => {
    const onChange = (): void => {
      isFullscreen = document.fullscreenElement === player
    }
    document.addEventListener('fullscreenchange', onChange)

    return () => document.removeEventListener('fullscreenchange', onChange)
  })

  function fullscreen(): void {
    if (document.fullscreenElement) {
      document.exitFullscreen()
    } else {
      player?.requestFullscreen()
    }
  }
</script>

<div
  class="section-player"
  class:section-player--paused={isPaused}
  bind:this={player}
  role="region"
  aria-label="Player"
>
  <div class="section-player__screen">
    <!-- svelte-ignore a11y_media_has_caption -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
    <video
      class="section-player__video"
      bind:this={video}
      bind:paused={isPaused}
      bind:muted={isMuted}
      src={window.editor.fileUrl(fileId)}
      preload="metadata"
      onloadedmetadata={onLoaded}
      onseeked={onSeeked}
      onclick={toggle}
    ></video>

    <div class="section-player__overlay section-player__overlay--left">
      <button
        class="section-player__icon section-player__icon--solid"
        type="button"
        aria-label={isPaused ? 'Play' : 'Pause'}
        title={isPaused ? 'Play' : 'Pause'}
        onclick={toggle}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {#if isPaused}
            <path d="M7 4.5v15l13-7.5z" />
          {:else}
            <path d="M6 4h4.5v16H6zM13.5 4H18v16h-4.5z" />
          {/if}
        </svg>
      </button>
      <span class="section-player__time">
        {dragMs === null ? formatClock(positionMs) : formatClock(dragMs, 2)}
      </span>
    </div>

    <div class="section-player__overlay">
      {#if cuts.length > 0}
        <label class="section-player__skip">
          <input type="checkbox" bind:checked={skipCuts} />
          Skip cuts
        </label>
      {/if}
      <button
        class="section-player__icon"
        type="button"
        aria-label={isMuted ? 'Unmute' : 'Mute'}
        title={isMuted ? 'Unmute' : 'Mute'}
        onclick={() => (isMuted = !isMuted)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" stroke="none" />
          {#if isMuted}
            <path d="M17 9l5 6M22 9l-5 6" />
          {:else}
            <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />
          {/if}
        </svg>
      </button>
      <button
        class="section-player__icon"
        type="button"
        aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
        title={isFullscreen ? 'Exit full screen' : 'Full screen'}
        onclick={fullscreen}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {#if isFullscreen}
            <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
          {:else}
            <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
          {/if}
        </svg>
      </button>
    </div>
  </div>

  <div class="section-player__timeline">
    <div class="section-player__wave" {@attach scrubHandlers}>
      <Waveform {waveform} status={waveStatus} {view}>
        {#each trimmedOff as range (range.startMs)}
          {@const style = placement(range)}
          {#if style}
            <div class="section-player__trimmed" {style}></div>
          {/if}
        {/each}
        {#if marking}
          {@const style = placement(marking)}
          {#if style}
            <div class="section-player__cut section-player__cut--marking" {style}></div>
          {/if}
        {/if}
        {#each skips as cut (cut.startMs)}
          {@const style = placement(cut)}
          {#if style}
            <div
              class="section-player__cut section-player__cut--wave"
              class:section-player__cut--played={!skipCuts}
              {style}
            ></div>
          {/if}
        {/each}
        {#if isShown(positionMs)}
          <div class="section-player__head" style="left: {percent(positionMs)}%"></div>
        {/if}
      </Waveform>
    </div>

    <div
      class="section-player__bar"
      bind:this={bar}
      role="slider"
      tabindex="0"
      aria-label="Position"
      aria-valuemin={windowStart / 1000}
      aria-valuemax={windowEnd / 1000}
      aria-valuenow={positionMs / 1000}
      aria-valuetext={formatClock(positionMs)}
      {@attach scrubHandlers}
      onkeydown={onBarKey}
    >
      {#each trimmedOff as range (range.startMs)}
        {@const style = placement(range)}
        {#if style}
          <div class="section-player__trimmed" {style}></div>
        {/if}
      {/each}
      {#if marking}
        {@const style = placement(marking)}
        {#if style}
          <div class="section-player__cut section-player__cut--marking" {style}></div>
        {/if}
      {/if}
      {#each skips as cut (cut.startMs)}
        {@const style = placement(cut)}
        {#if style}
          <div
            class="section-player__cut"
            class:section-player__cut--played={!skipCuts}
            {style}
            title={shownCuts
              .filter((entry) => entry.startMs < cut.endMs && entry.endMs > cut.startMs)
              .map((entry) => entry.label ?? 'Cut')
              .join(', ')}
          ></div>
        {/if}
      {/each}
      {#if isShown(positionMs)}
        <div class="section-player__head" style="left: {percent(positionMs)}%"></div>
      {/if}
    </div>

    {#if grips.length > 0}
      <div class="section-player__grips" class:section-player__grips--zoomed={zoomedView !== null}>
        {#each grips as grip (`${grip.target}-${grip.edge}`)}
          {@const ms = edgeOf(grip.range, grip.edge)}
          {@const isTrim = grip.target === 'trim'}
          {@const isMoving = drag?.target === grip.target && drag.edge === grip.edge}
          {#if isMoving || (isShown(ms) && (isTrim || (ms >= windowStart && ms <= windowEnd)))}
            <div
              class="section-player__grip"
              class:section-player__grip--trim={isTrim}
              class:section-player__grip--trim-end={isTrim && grip.edge === 'end'}
              class:section-player__grip--moving={isMoving}
              style="left: {percent(ms)}%"
              role="slider"
              tabindex="0"
              aria-label={grip.label}
              aria-valuemin={(isTrim ? 0 : windowStart) / 1000}
              aria-valuemax={(isTrim ? durationMs : windowEnd) / 1000}
              aria-valuenow={ms / 1000}
              aria-valuetext={formatClock(ms, 2)}
              title={isTrim
                ? 'Drag to trim. Arrow keys nudge it; Escape puts it back.'
                : 'Drag to move this edge. Arrow keys nudge it; Escape puts it back.'}
              onpointerdown={(event) => onGripDown(event, grip.target, grip.range, grip.edge)}
              onpointermove={onGripMove}
              onpointerup={onGripUp}
              onpointercancel={cancelMove}
              onkeydown={(event) => onGripKey(event, grip.target, grip.range, grip.edge)}
            >
              {#if isMoving}
                <span class="section-player__tag text-xs">{formatClock(ms, 2)}</span>
              {/if}
            </div>
          {/if}
        {/each}
      </div>
    {/if}
  </div>

  {#if editError}
    <p class="text-xs" data-intent="danger">{editError}</p>
  {/if}
</div>

<style>
  .section-player {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 100%;
    height: 100%;
    min-height: 0;
  }

  .section-player:fullscreen {
    padding: 16px;
    background: #000;
    color: #fff;
  }

  .section-player__screen {
    position: relative;
    flex: 1;
    min-height: 140px;
    border-radius: var(--radius);
    background: #000;
    overflow: hidden;
  }

  /* Out of the flow, so the video's own size never pushes the timeline down. */
  .section-player__video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    cursor: pointer;
  }

  /* Over the video, bottom right (and play · time bottom left): shown while
     paused, on hover, or with focus inside. */
  .section-player__overlay {
    position: absolute;
    right: 10px;
    bottom: 10px;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border-radius: 999px;
    background: rgb(0 0 0 / 0.55);
    color: #fff;
    opacity: 0;
    transition: opacity 0.2s;
  }

  .section-player__overlay--left {
    right: auto;
    left: 10px;
    padding-right: 12px;
  }

  .section-player--paused .section-player__overlay,
  .section-player__screen:hover .section-player__overlay,
  .section-player__overlay:focus-within {
    opacity: 1;
  }

  .section-player__icon {
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    cursor: pointer;
  }

  .section-player__icon {
    width: 30px;
    height: 30px;
    border-radius: 50%;
  }

  .section-player__icon:hover {
    background: rgb(255 255 255 / 0.18);
  }

  .section-player__icon svg {
    width: 19px;
    height: 19px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .section-player__icon--solid svg {
    fill: currentColor;
    stroke: none;
  }

  .section-player__icon:focus-visible,
  .section-player__skip:focus-within {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .section-player__skip {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 0 10px 0 8px;
    height: 30px;
    border-radius: 999px;
    font-size: 12px;
    white-space: nowrap;
    cursor: pointer;
  }

  .section-player__skip:hover {
    background: rgb(255 255 255 / 0.18);
  }

  /* The wave over the bar, full width; the grips span both. */
  .section-player__timeline {
    position: relative;
    display: grid;
    flex: none;
    grid-template-rows: clamp(44px, 8vh, 84px) auto;
    align-items: center;
    row-gap: 6px;
  }

  .section-player__wave {
    grid-column: 1;
    grid-row: 1;
    height: 100%;
    border-radius: 4px;
    background: var(--surface-sunken);
    cursor: pointer;
    touch-action: none;
    overflow: hidden;
  }

  .section-player__bar {
    grid-column: 1;
    grid-row: 2;
    position: relative;
    height: 16px;
    border-radius: 8px;
    background: var(--surface-sunken);
    border: 1px solid var(--border);
    cursor: pointer;
    touch-action: none;
  }

  .section-player__bar:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .section-player__cut {
    position: absolute;
    top: 0;
    bottom: 0;
    background: repeating-linear-gradient(-45deg, var(--danger) 0 3px, var(--danger-soft) 3px 6px);
    opacity: 0.85;
  }

  .section-player__cut--wave {
    opacity: 0.35;
  }

  /* A cut being marked: from where it was started to the playhead. */
  .section-player__cut--marking {
    opacity: 0.5;
    box-shadow: inset 0 0 0 1px var(--danger);
  }

  /* Trimmed off: there on the timeline, greyed out, never played. */
  .section-player__trimmed {
    position: absolute;
    top: 0;
    bottom: 0;
    background: rgb(29 29 31 / 0.38);
    pointer-events: none;
  }

  /* Playing through cuts: still marked, just quieter. */
  .section-player__cut--played {
    opacity: 0.4;
  }

  .section-player__head {
    position: absolute;
    top: -3px;
    bottom: -3px;
    width: 3px;
    margin-left: -1.5px;
    border-radius: 2px;
    background: var(--accent);
    pointer-events: none;
  }

  /* Spans the wave and the bar; only the grips take the pointer. */
  .section-player__grips {
    grid-column: 1;
    grid-row: 1 / 3;
    position: relative;
    align-self: stretch;
    pointer-events: none;
  }

  .section-player__grip {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 10px;
    margin-left: -5px;
    cursor: ew-resize;
    pointer-events: auto;
    touch-action: none;
  }

  .section-player__grip::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 4px;
    width: 2px;
    border-radius: 1px;
    background: var(--danger);
    opacity: 0.55;
  }

  .section-player__grip:hover::before,
  .section-player__grip--moving::before {
    opacity: 1;
  }

  /* The trim's ends: a bracket in the accent colour, standing over the timeline's ends. */
  .section-player__grip--trim {
    width: 14px;
    margin-left: -7px;
  }

  .section-player__grip--trim::before {
    left: 5px;
    width: 4px;
    border-radius: 2px;
    background: var(--accent);
    opacity: 0.8;
  }

  .section-player__grip--trim::after {
    content: '';
    position: absolute;
    top: -3px;
    left: 5px;
    width: 9px;
    height: 4px;
    border-radius: 2px;
    background: var(--accent);
    opacity: 0.8;
  }

  .section-player__grip--trim-end::after {
    left: 0;
  }

  .section-player__grip--trim:hover::after,
  .section-player__grip--trim.section-player__grip--moving::after {
    opacity: 1;
  }

  .section-player__grip:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 0;
    border-radius: 3px;
  }

  .section-player__tag {
    position: absolute;
    bottom: calc(100% + 4px);
    left: 50%;
    transform: translateX(-50%);
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--text);
    color: var(--surface);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  /* While zoomed, a quiet frame says the timeline isn't the whole section. */
  .section-player__grips--zoomed {
    box-shadow: inset 0 0 0 1px var(--accent);
    border-radius: 4px;
  }

  .section-player__time {
    min-width: 3.4em;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
</style>

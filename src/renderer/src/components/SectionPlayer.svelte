<!--
  Plays one section's file the way the export will: from the trim start to
  the trim end, jumping over cuts. The bar shows the cuts hatched in red.
  "Play everything" turns skipping off, to hear what a cut takes out.
  The file itself is never changed.
-->
<script lang="ts">
  import type { Cut } from '../../../shared/api'
  import { keptDuration, mergeRanges } from '../../../shared/cuts'
  import { formatClock, formatDuration } from '../format'

  interface Props {
    src: string
    durationMs: number
    trimStartMs: number | null
    trimEndMs: number | null
    cuts: Cut[]
    skipCuts?: boolean
    autoplay?: boolean
    /** Called as the playhead moves, with its place in the file. */
    onTime?: (ms: number) => void
  }

  let {
    src,
    durationMs,
    trimStartMs,
    trimEndMs,
    cuts,
    skipCuts = $bindable(true),
    autoplay = false,
    onTime
  }: Props = $props()

  let player: HTMLDivElement | undefined = $state()
  let video: HTMLVideoElement | undefined = $state()
  let positionMs = $state(0)
  let isPaused = $state(true)
  let isMuted = $state(false)

  const windowStart = $derived(trimStartMs ?? 0)
  const windowEnd = $derived(trimEndMs ?? durationMs)
  const windowLength = $derived(Math.max(1, windowEnd - windowStart))
  /** Cuts as the player skips them: joined where they overlap, clipped to the trim. */
  const skips = $derived(
    mergeRanges(cuts)
      .map((cut) => ({
        startMs: Math.max(cut.startMs, windowStart),
        endMs: Math.min(cut.endMs, windowEnd)
      }))
      .filter((cut) => cut.endMs > cut.startMs)
  )
  const playsMs = $derived(keptDuration(durationMs, trimStartMs, trimEndMs, cuts))

  const percent = (ms: number): number => ((ms - windowStart) / windowLength) * 100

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

  function scrubTo(event: PointerEvent): void {
    const bar = event.currentTarget as HTMLElement
    const box = bar.getBoundingClientRect()
    const fraction = Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1)
    seek(windowStart + fraction * windowLength)
  }

  function onBarKey(event: KeyboardEvent): void {
    const steps: Record<string, number> = { ArrowLeft: -5_000, ArrowRight: 5_000 }

    if (event.key in steps) {
      event.preventDefault()
      seek(positionMs + steps[event.key])
    }
  }

  function onKey(event: KeyboardEvent): void {
    const target = event.target as HTMLElement

    if (event.key === ' ' && !['INPUT', 'TEXTAREA', 'BUTTON'].includes(target.tagName)) {
      event.preventDefault()
      toggle()
    }
  }

  function fullscreen(): void {
    if (document.fullscreenElement) {
      document.exitFullscreen()
    } else {
      player?.requestFullscreen()
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="section-player" bind:this={player} role="region" aria-label="Player" onkeydown={onKey}>
  <!-- svelte-ignore a11y_media_has_caption -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
  <video
    class="section-player__video"
    bind:this={video}
    bind:paused={isPaused}
    bind:muted={isMuted}
    {src}
    preload="metadata"
    onloadedmetadata={onLoaded}
    onseeked={() => follow((video?.currentTime ?? 0) * 1000)}
    onclick={toggle}
  ></video>

  <div class="section-player__controls">
    <button class="btn btn--ghost btn--s" type="button" onclick={toggle}>
      {isPaused ? 'Play' : 'Pause'}
    </button>

    <div
      class="section-player__bar"
      role="slider"
      tabindex="0"
      aria-label="Position"
      aria-valuemin={windowStart / 1000}
      aria-valuemax={windowEnd / 1000}
      aria-valuenow={positionMs / 1000}
      aria-valuetext={formatClock(positionMs)}
      onpointerdown={(event) => {
        ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
        scrubTo(event)
      }}
      onpointermove={(event) => {
        if (event.buttons === 1) {
          scrubTo(event)
        }
      }}
      onkeydown={onBarKey}
    >
      {#each skips as cut (cut.startMs)}
        <div
          class="section-player__cut"
          class:section-player__cut--played={!skipCuts}
          style="left: {percent(cut.startMs)}%; width: {percent(cut.endMs) - percent(cut.startMs)}%"
          title={cuts
            .filter((entry) => entry.startMs < cut.endMs && entry.endMs > cut.startMs)
            .map((entry) => entry.label ?? 'Cut')
            .join(', ')}
        ></div>
      {/each}
      <div class="section-player__head" style="left: {percent(positionMs)}%"></div>
    </div>

    <span class="section-player__time text-xs">
      {formatClock(positionMs)}
      <span class="text-secondary">· plays {formatDuration(playsMs)}</span>
    </span>

    {#if cuts.length > 0}
      <label class="section-player__skip text-xs">
        <input type="checkbox" bind:checked={skipCuts} />
        Skip cuts
      </label>
    {/if}
    <button class="btn btn--ghost btn--s" type="button" onclick={() => (isMuted = !isMuted)}>
      {isMuted ? 'Unmute' : 'Mute'}
    </button>
    <button class="btn btn--ghost btn--s" type="button" onclick={fullscreen}>Full screen</button>
  </div>
</div>

<style>
  .section-player {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
  }

  .section-player:fullscreen {
    justify-content: center;
    padding: 16px;
    background: #000;
  }

  .section-player__video {
    width: 100%;
    max-height: 60vh;
    border-radius: var(--radius);
    background: #000;
    cursor: pointer;
  }

  .section-player:fullscreen .section-player__video {
    max-height: none;
    flex: 1;
    min-height: 0;
  }

  .section-player__controls {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .section-player:fullscreen .section-player__controls {
    color: #fff;
  }

  .section-player__bar {
    position: relative;
    flex: 1;
    height: 14px;
    border-radius: 7px;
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

  /* Playing everything: the cut is still marked, just quieter. */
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

  .section-player__time {
    min-width: 9.5em;
    font-variant-numeric: tabular-nums;
  }

  .section-player__skip {
    display: flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }
</style>

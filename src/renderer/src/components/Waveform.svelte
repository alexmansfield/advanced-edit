<!--
  A file's sound wave for the stretch the timeline shows, drawn on a canvas
  so it stays sharp at any zoom. Marks (cuts, the playhead) go on top as
  children. While the wave is read it says so; a file without sound says
  that instead.
-->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Waveform } from '../../../shared/api'
  import { peaksForPixels, type View } from '../../../shared/timeline'

  interface Props {
    waveform: Waveform | null
    status: 'loading' | 'ready' | 'none'
    view: View
    children?: Snippet
  }

  let { waveform, status, view, children }: Props = $props()

  let canvas: HTMLCanvasElement | undefined = $state()
  let width = $state(0)
  let height = $state(0)

  $effect(() => {
    const element = canvas

    if (!element) {
      return
    }

    const observer = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width
      height = entry.contentRect.height
    })
    observer.observe(element)

    return () => observer.disconnect()
  })

  $effect(() => {
    if (canvas && width > 0 && height > 0) {
      draw(canvas, waveform, view, width, height)
    }
  })

  /** One bar per device pixel, mirrored about the middle. */
  function draw(
    element: HTMLCanvasElement,
    wave: Waveform | null,
    shown: View,
    cssWidth: number,
    cssHeight: number
  ): void {
    const scale = window.devicePixelRatio || 1
    element.width = Math.round(cssWidth * scale)
    element.height = Math.round(cssHeight * scale)
    const context = element.getContext('2d')

    if (!context) {
      return
    }

    context.clearRect(0, 0, element.width, element.height)

    if (!wave) {
      return
    }

    const middle = element.height / 2
    const columns = peaksForPixels(wave.peaks, wave.bucketsPerSecond, shown, element.width)
    context.fillStyle = getComputedStyle(element).color

    columns.forEach((peak, column) => {
      const half = Math.max(0.5 * scale, (peak / 255) * middle)
      context.fillRect(column, middle - half, 1, half * 2)
    })
  }
</script>

<div class="waveform">
  <canvas class="waveform__canvas" bind:this={canvas}></canvas>
  {#if status !== 'ready'}
    <span class="waveform__note text-xs">
      {status === 'loading' ? 'Drawing sound…' : 'No sound'}
    </span>
  {/if}
  {@render children?.()}
</div>

<style>
  .waveform {
    position: relative;
    height: 100%;
  }

  .waveform__canvas {
    display: block;
    width: 100%;
    height: 100%;
    color: var(--text-secondary);
  }

  .waveform__note {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: var(--text-secondary);
    pointer-events: none;
  }
</style>

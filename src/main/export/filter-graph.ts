import type { Fit } from '../../shared/api'
import type { Canvas } from './recipe'

/**
 * The ffmpeg video filter that fits the video labelled `input` into the canvas, ending in the
 * output label `[v]`: a constant frame rate, square pixels and 4:2:0, so
 * every normalized piece is identical in format and the pieces can be
 * joined without re-encoding.
 */
export function filterGraph(fit: Fit, canvas: Canvas, fps: number, input = '[0:v]'): string {
  const { width: w, height: h } = canvas
  const finish = `fps=${fps},setsar=1,format=yuv420p[v]`

  switch (fit) {
    case 'bars':
      return (
        `${input}scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
        `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,${finish}`
      )
    case 'crop':
      return `${input}scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},${finish}`
    case 'blur':
      return (
        `${input}split=2[bg][fg];` +
        `[bg]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=20:2[blurred];` +
        `[fg]scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2[sharp];` +
        `[blurred][sharp]overlay=(W-w)/2:(H-h)/2,${finish}`
      )
  }
}

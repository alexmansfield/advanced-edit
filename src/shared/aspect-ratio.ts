/**
 * The shape of a picture, independent of its pixel count: 2048×1536 and
 * 1440×1080 are the same 4:3.
 */
export interface AspectRatio {
  width: number
  height: number
}

/**
 * Ratios people know by name, landscape first, so a recording within a
 * whisker of one is labelled with it rather than as a decimal.
 */
const NAMED: [string, number, number][] = [
  ['16:9', 16, 9],
  ['16:10', 16, 10],
  ['3:2', 3, 2],
  ['4:3', 4, 3],
  ['1:1', 1, 1],
  ['19.5:9', 39, 18]
]

/** How close a ratio must be to a named one to borrow its name. */
const NAMING_TOLERANCE = 0.005

export function ratioValue(ratio: AspectRatio): number {
  return ratio.width / ratio.height
}

export function isPortrait(ratio: AspectRatio): boolean {
  return ratio.height > ratio.width
}

/**
 * Whether the two shapes differ by less than the tolerance, relative to
 * `a`: a picture fitted into the other's frame would show bars too thin to
 * notice.
 */
export function ratiosMatch(a: AspectRatio, b: AspectRatio, tolerance: number): boolean {
  return Math.abs(ratioValue(a) - ratioValue(b)) / ratioValue(a) < tolerance
}

export function ratiosEqual(a: AspectRatio, b: AspectRatio): boolean {
  return a.width * b.height === b.width * a.height
}

/** The same shape in lowest terms: 1920×1080 → 16×9. */
export function reduceRatio(ratio: AspectRatio): AspectRatio {
  const divisor = greatestCommonDivisor(ratio.width, ratio.height)

  return { width: ratio.width / divisor, height: ratio.height / divisor }
}

/**
 * The ratio as people say it: `4:3`, `9:16` for a portrait 16:9, or the
 * decimal `1.43:1` for an iPad that matches no common shape.
 */
export function ratioLabel(ratio: AspectRatio): string {
  const portrait = isPortrait(ratio)
  const landscape = portrait ? ratio.height / ratio.width : ratioValue(ratio)

  for (const [name, width, height] of NAMED) {
    if (Math.abs(landscape - width / height) / (width / height) < NAMING_TOLERANCE) {
      return portrait ? name.split(':').reverse().join(':') : name
    }
  }

  const decimal = String(Number(landscape.toFixed(2)))

  return portrait ? `1:${decimal}` : `${decimal}:1`
}

function greatestCommonDivisor(a: number, b: number): number {
  return b === 0 ? a : greatestCommonDivisor(b, a % b)
}

import type { Fit } from '../../shared/api'

/** The ways a file of another shape can fit the project's frame, as the app words them. */
export const FITS: { value: Fit; label: string; description: string }[] = [
  {
    value: 'blur',
    label: 'Blurred fill',
    description: 'Files of another shape sit over a blurred copy of themselves.'
  },
  {
    value: 'bars',
    label: 'Bars',
    description: 'Files of another shape get solid bars around them.'
  },
  {
    value: 'crop',
    label: 'Crop to fill',
    description: 'Files of another shape are zoomed to fill the frame, cutting off the edges.'
  }
]

export function fitFor(value: Fit): (typeof FITS)[number] {
  return FITS.find((fit) => fit.value === value) ?? FITS[0]
}

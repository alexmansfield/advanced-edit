import type { FrameInfo } from '../../shared/api'
import { type AspectRatio, ratioLabel, ratiosEqual, ratiosMatch } from '../../shared/aspect-ratio'

/** What deciding the frame needs to know about one section. */
export interface FramedSection {
  id: number
  /** The file's size as displayed, or null while the section waits for a file. */
  size: AspectRatio | null
}

export interface FrameDecision {
  status: 'pending' | 'automatic' | 'chosen' | 'needs-choice'
  /** The frame exports are made in; null while pending or needing a choice. */
  ratio: AspectRatio | null
  /** Sections grouped by their file's shape, in section order. */
  groups: { ratio: AspectRatio; sectionIds: number[] }[]
}

const WIDESCREEN: AspectRatio = { width: 16, height: 9 }

/**
 * The frame a project is exported in, and why.
 *
 * By default a project keeps the shape its files were recorded in. Only
 * sections with a file count. When the files disagree beyond the tolerance,
 * someone has to pick, and the groups say which sections have which shape.
 * An explicit pick wins over everything and stays until reset.
 */
export function decideFrame(
  sections: FramedSection[],
  chosen: AspectRatio | null,
  tolerance: number
): FrameDecision {
  const groups: FrameDecision['groups'] = []

  for (const section of sections) {
    if (!section.size) {
      continue
    }

    const group = groups.find((entry) => ratiosMatch(entry.ratio, section.size!, tolerance))

    if (group) {
      group.sectionIds.push(section.id)
    } else {
      groups.push({ ratio: section.size, sectionIds: [section.id] })
    }
  }

  if (chosen) {
    return { status: 'chosen', ratio: chosen, groups }
  }

  if (groups.length === 0) {
    return { status: 'pending', ratio: null, groups }
  }

  return groups.length === 1
    ? { status: 'automatic', ratio: groups[0].ratio, groups }
    : { status: 'needs-choice', ratio: null, groups }
}

/**
 * The shapes offered when someone has to pick: each one the files were
 * recorded in, most sections first, then 16:9 when it isn't among them.
 */
export function frameOptions(decision: FrameDecision): AspectRatio[] {
  const options = [...decision.groups]
    .sort((a, b) => b.sectionIds.length - a.sectionIds.length)
    .map((group) => group.ratio)

  return options.some((option) => ratiosEqual(option, WIDESCREEN))
    ? options
    : [...options, WIDESCREEN]
}

/** The decision as the screens show it. */
export function presentFrame(decision: FrameDecision): Omit<FrameInfo, 'fit'> {
  return {
    status: decision.status,
    label: decision.ratio ? ratioLabel(decision.ratio) : null,
    ratio: decision.ratio,
    groups: decision.groups.map((group) => ({
      label: ratioLabel(group.ratio),
      sectionIds: group.sectionIds
    })),
    options:
      decision.status === 'needs-choice'
        ? frameOptions(decision).map((ratio) => ({ ...ratio, label: ratioLabel(ratio) }))
        : []
  }
}

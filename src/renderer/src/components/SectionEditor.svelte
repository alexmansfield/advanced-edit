<!--
  The selected section: its player, with the trim's ends and each cut's edges
  to drag on the timeline, and under it the way to mark a new cut ("Cut from
  here", play or scrub, "End cut here"). "Left out" opens the list of trims
  and cuts, each with a label to edit, a way to hear it, and a way to put it
  back; it starts closed, leaving its room to the video.
  The file itself is never changed; the export follows the trim and cuts.
-->
<script lang="ts">
  import type { Cut, Section } from '../../../shared/api'
  import { formatClock, formatDuration } from '../format'
  import Icon from './Icon.svelte'
  import InlineTitle from './InlineTitle.svelte'
  import SectionPlayer from './SectionPlayer.svelte'

  interface Props {
    /** A section with a file that can be played. */
    section: Section
    /** Whether the list of trims and cuts is open. */
    showRemovals?: boolean
    onSaved: () => Promise<void>
  }

  let { section, showRemovals = $bindable(false), onSaved }: Props = $props()

  /** How far before a cut "Play across" starts, so you hear the join. */
  const LEAD_IN_MS = 2_000

  let player: SectionPlayer | undefined = $state()
  let skipCuts = $state(true)
  /** Where the cut being marked starts, until "End cut here". */
  let markedMs: number | null = $state(null)
  let error: string | null = $state(null)

  const file = $derived(section.file!)

  /** What the trim takes off each end of the file; null where nothing is. */
  const trimmedStart = $derived(
    section.trimStartMs !== null && section.trimStartMs > 0
      ? { startMs: 0, endMs: section.trimStartMs }
      : null
  )
  const trimmedEnd = $derived(
    section.trimEndMs !== null && section.trimEndMs < file.durationMs
      ? { startMs: section.trimEndMs, endMs: file.durationMs }
      : null
  )
  const removalCount = $derived(section.cuts.length + (trimmedStart ? 1 : 0) + (trimmedEnd ? 1 : 0))

  /** Run a change and reload; a refusal shows under the tools. */
  async function attempt(work: () => Promise<unknown>): Promise<void> {
    error = null

    try {
      await work()
    } catch (failure) {
      error = (failure as Error).message
    }

    await onSaved()
  }

  /** A refusal from a drag on the player goes back to the player, which shows it. */
  async function saveDragged(work: () => Promise<unknown>): Promise<void> {
    try {
      await work()
    } finally {
      await onSaved()
    }
  }

  function startCut(): void {
    error = null
    markedMs = player?.currentMs() ?? 0
  }

  function endCut(): void {
    const from = markedMs
    const to = player?.currentMs() ?? 0
    markedMs = null

    if (from !== null) {
      player?.pause()
      attempt(() =>
        window.editor.sections.addCut(section.id, Math.min(from, to), Math.max(from, to), null)
      )
    }
  }

  /** Play from just before the cut with skipping on, to hear the join as the export will. */
  function playAcross(cut: Cut): void {
    skipCuts = true
    player?.seek(cut.startMs - LEAD_IN_MS)
    player?.play()
  }
</script>

<div class="section-editor">
  <div class="section-editor__player">
    <SectionPlayer
      bind:this={player}
      bind:skipCuts
      fileId={file.id}
      durationMs={file.durationMs}
      trimStartMs={section.trimStartMs}
      trimEndMs={section.trimEndMs}
      cuts={section.cuts}
      {markedMs}
      onTrimChange={(startMs, endMs) =>
        saveDragged(() => window.editor.sections.trim(section.id, startMs, endMs))}
      onCutChange={(cutId, startMs, endMs) =>
        saveDragged(() =>
          window.editor.sections.updateCut(
            cutId,
            startMs,
            endMs,
            section.cuts.find((cut) => cut.id === cutId)?.label ?? null
          )
        )}
    />
  </div>

  <div class="section-editor__tools">
    <div class="cluster">
      {#if markedMs === null}
        <button class="btn btn--outline btn--s" type="button" onclick={startCut}>
          <Icon name="scissors" /> Cut from here
        </button>
      {:else}
        <button class="btn btn--solid btn--s" type="button" onclick={endCut}>End cut here</button>
        <button class="btn btn--ghost btn--s" type="button" onclick={() => (markedMs = null)}>
          Cancel
        </button>
      {/if}
    </div>
    <p class="section-editor__hint text-xs text-secondary">
      {#if markedMs === null}
        Drag the blue ends of the timeline to trim.
      {:else}
        Cutting from {formatClock(markedMs, 2)}. Play or scrub to where the cut should end.
      {/if}
    </p>
    {#if removalCount > 0}
      <button
        class="btn btn--ghost btn--s section-editor__toggle"
        class:section-editor__toggle--open={showRemovals}
        type="button"
        aria-expanded={showRemovals}
        title={showRemovals ? 'Hide the trims and cuts' : 'List the trims and cuts'}
        onclick={() => (showRemovals = !showRemovals)}
      >
        Left out ({removalCount})
        <Icon name="chevron" />
      </button>
    {/if}
  </div>

  {#if error}
    <p class="text-xs" data-intent="danger">{error}</p>
  {/if}

  {#if showRemovals && removalCount > 0}
    <div class="section-editor__removals">
      <p class="section-editor__explain text-xs text-secondary">
        Left out of the export. A trim takes time off the start or end; a cut takes out a stretch in
        between. The file itself isn't changed.
      </p>
      <ul class="section-editor__cuts">
        {#if trimmedStart}
          <li class="section-editor__cut">
            <span class="section-editor__swatch section-editor__swatch--trim" aria-hidden="true"
            ></span>
            <span class="section-editor__label">Trimmed off the start</span>
            <button
              class="section-editor__times text-xs"
              type="button"
              title="Go to where the section now starts"
              onclick={() => player?.seek(trimmedStart.endMs)}
            >
              {formatClock(trimmedStart.startMs, 2)}–{formatClock(trimmedStart.endMs, 2)} · {formatDuration(
                trimmedStart.endMs - trimmedStart.startMs
              )}
            </button>
            <span class="section-editor__actions">
              <button
                class="btn btn--ghost btn--s"
                type="button"
                title="Play from where the section now starts"
                onclick={() => {
                  player?.seek(trimmedStart.endMs)
                  player?.play()
                }}
              >
                <Icon name="play" /> Play start
              </button>
              <button
                class="btn btn--ghost btn--icon btn--s"
                type="button"
                data-intent="danger"
                aria-label="Put back the start"
                title="Put back what was trimmed off the start"
                onclick={() =>
                  attempt(() => window.editor.sections.trim(section.id, null, section.trimEndMs))}
              >
                <Icon name="close" />
              </button>
            </span>
          </li>
        {/if}
        {#each section.cuts as cut (cut.id)}
          <li class="section-editor__cut">
            <span class="section-editor__swatch" aria-hidden="true"></span>
            <span class="section-editor__label">
              <InlineTitle
                value={cut.label ?? ''}
                label="cut label"
                placeholder="Cut"
                onSave={(label) =>
                  window.editor.sections
                    .updateCut(cut.id, cut.startMs, cut.endMs, label === '' ? null : label)
                    .then(onSaved)}
              />
            </span>
            <button
              class="section-editor__times text-xs"
              type="button"
              title="Go to the start of this cut"
              onclick={() => player?.seek(cut.startMs)}
            >
              {formatClock(cut.startMs, 2)}–{formatClock(cut.endMs, 2)} · {formatDuration(
                cut.endMs - cut.startMs
              )}
            </button>
            <span class="section-editor__actions">
              <button
                class="btn btn--ghost btn--s"
                type="button"
                title="Play from just before the cut, skipping it"
                onclick={() => playAcross(cut)}
              >
                <Icon name="play" /> Play across
              </button>
              <button
                class="btn btn--ghost btn--icon btn--s"
                type="button"
                data-intent="danger"
                aria-label="Remove {cut.label ?? 'this cut'}"
                title="Remove this cut"
                onclick={() => attempt(() => window.editor.sections.removeCut(cut.id))}
              >
                <Icon name="close" />
              </button>
            </span>
          </li>
        {/each}
        {#if trimmedEnd}
          <li class="section-editor__cut">
            <span class="section-editor__swatch section-editor__swatch--trim" aria-hidden="true"
            ></span>
            <span class="section-editor__label">Trimmed off the end</span>
            <button
              class="section-editor__times text-xs"
              type="button"
              title="Go to just before where the section now ends"
              onclick={() => player?.seek(trimmedEnd.startMs - LEAD_IN_MS)}
            >
              {formatClock(trimmedEnd.startMs, 2)}–{formatClock(trimmedEnd.endMs, 2)} · {formatDuration(
                trimmedEnd.endMs - trimmedEnd.startMs
              )}
            </button>
            <span class="section-editor__actions">
              <button
                class="btn btn--ghost btn--s"
                type="button"
                title="Play the last few seconds before where the section now ends"
                onclick={() => {
                  player?.seek(trimmedEnd.startMs - LEAD_IN_MS)
                  player?.play()
                }}
              >
                <Icon name="play" /> Play end
              </button>
              <button
                class="btn btn--ghost btn--icon btn--s"
                type="button"
                data-intent="danger"
                aria-label="Put back the end"
                title="Put back what was trimmed off the end"
                onclick={() =>
                  attempt(() => window.editor.sections.trim(section.id, section.trimStartMs, null))}
              >
                <Icon name="close" />
              </button>
            </span>
          </li>
        {/if}
      </ul>
    </div>
  {/if}
</div>

<style>
  .section-editor {
    display: flex;
    flex-direction: column;
    gap: 10px;
    height: 100%;
    min-height: 0;
  }

  .section-editor__player {
    flex: 1;
    min-height: 0;
  }

  .section-editor__tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    min-height: 28px;
  }

  .section-editor__toggle {
    margin-left: auto;
  }

  .section-editor__toggle :global(.icon) {
    transition: transform 0.15s;
  }

  /* The list opens upwards into the video's room, so the arrow points up until then. */
  .section-editor__toggle:not(.section-editor__toggle--open) :global(.icon) {
    transform: rotate(180deg);
  }

  .section-editor__hint {
    margin: 0;
  }

  .section-editor__removals {
    display: grid;
    flex: none;
    align-content: start;
    gap: 6px;
    max-height: min(30vh, 260px);
    overflow-y: auto;
  }

  .section-editor__explain {
    margin: 0;
  }

  .section-editor__cuts {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--border);
  }

  .section-editor__cut {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    padding: 4px 0;
    border-bottom: 1px solid var(--border);
    font-size: 13px;
  }

  .section-editor__swatch {
    width: 10px;
    height: 10px;
    flex: none;
    border-radius: 2px;
    background: repeating-linear-gradient(-45deg, var(--danger) 0 2px, var(--danger-soft) 2px 4px);
  }

  /* Matches the timeline, where trimmed-off ends are greyed out. */
  .section-editor__swatch--trim {
    background: rgb(29 29 31 / 0.38);
  }

  .section-editor__label {
    min-width: 0;
    font-weight: 500;
  }

  .section-editor__times {
    padding: 2px 4px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }

  .section-editor__times:hover {
    background: var(--surface-sunken);
    color: var(--text);
  }

  .section-editor__actions {
    display: flex;
    gap: 2px;
    margin-left: auto;
  }
</style>

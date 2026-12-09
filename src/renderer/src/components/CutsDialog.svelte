<!--
  A section's cuts: the stretches of its file to leave out. Mark a cut from
  the playhead ("Start here" / "End here") or type the times, give it a
  label, and check each one by playing across it. The file is never changed;
  the export leaves the cuts out.
-->
<script lang="ts">
  import type { Cut, Section } from '../../../shared/api'
  import { formatClock, formatDuration, parseClock } from '../format'
  import Dialog from './Dialog.svelte'
  import SectionPlayer from './SectionPlayer.svelte'

  interface Props {
    open: boolean
    section: Section | null
    onSaved: () => Promise<void>
  }

  let { open = $bindable(), section, onSaved }: Props = $props()

  /** How far before a cut "Play across" starts, so you hear the join. */
  const LEAD_IN_MS = 2_000

  let player: SectionPlayer | undefined = $state()
  let skipCuts = $state(false)
  let editingId: number | null = $state(null)
  let start = $state('')
  let end = $state('')
  let label = $state('')
  let error: string | null = $state(null)

  const file = $derived(section?.file ?? null)
  const canPreview = $derived(file !== null && file.status !== 'missing')

  $effect(() => {
    if (open) {
      reset()
      skipCuts = false
    }
  })

  function reset(): void {
    editingId = null
    start = ''
    end = ''
    label = ''
    error = null
  }

  function mark(which: 'start' | 'end'): void {
    const time = formatClock(player?.currentMs() ?? 0, 2)

    if (which === 'start') {
      start = time
    } else {
      end = time
    }
  }

  function edit(cut: Cut): void {
    editingId = cut.id
    start = formatClock(cut.startMs, 2)
    end = formatClock(cut.endMs, 2)
    label = cut.label ?? ''
    error = null
    player?.seek(cut.startMs)
  }

  /** Play from just before the cut with skipping on, to hear the join as the export will. */
  function playAcross(cut: Cut): void {
    skipCuts = true
    player?.seek(cut.startMs - LEAD_IN_MS)
    player?.play()
  }

  async function attempt(work: () => Promise<unknown>): Promise<void> {
    error = null

    try {
      await work()
      await onSaved()
    } catch (failure) {
      error = (failure as Error).message
    }
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault()

    if (!section) {
      return
    }

    const startMs = parseClock(start)
    const endMs = parseClock(end)

    if (typeof startMs !== 'number' || typeof endMs !== 'number') {
      error = 'Give the cut a start and an end, like 0:43.60.'

      return
    }

    const id = section.id
    const text = label.trim() === '' ? null : label

    attempt(async () => {
      if (editingId === null) {
        await window.editor.sections.addCut(id, startMs, endMs, text)
      } else {
        await window.editor.sections.updateCut(editingId, startMs, endMs, text)
      }

      reset()
    })
  }
</script>

<Dialog
  bind:open
  wide
  title="Cuts"
  lede="Leave parts of this file out. The file itself isn’t changed: the player skips the cuts, and the export leaves them out."
>
  <div class="stack">
    {#if section && file && canPreview}
      <SectionPlayer
        bind:this={player}
        bind:skipCuts
        src={window.editor.fileUrl(file.id)}
        durationMs={file.durationMs}
        trimStartMs={section.trimStartMs}
        trimEndMs={section.trimEndMs}
        cuts={section.cuts}
      />
    {:else}
      <p class="text-xs text-secondary">No preview: the file is missing. Type the times instead.</p>
    {/if}

    <form id="cut-form" class="stack" onsubmit={submit}>
      <div class="cluster">
        <div class="field">
          <label class="field__label" for="cut-start">Cut from</label>
          <input
            class="input cuts__time"
            id="cut-start"
            type="text"
            inputmode="decimal"
            placeholder="0:00.00"
            bind:value={start}
          />
        </div>
        {#if canPreview}
          <button class="btn btn--outline btn--s" type="button" onclick={() => mark('start')}>
            Start here
          </button>
        {/if}
        <div class="field">
          <label class="field__label" for="cut-end">To</label>
          <input
            class="input cuts__time"
            id="cut-end"
            type="text"
            inputmode="decimal"
            placeholder="0:00.00"
            bind:value={end}
          />
        </div>
        {#if canPreview}
          <button class="btn btn--outline btn--s" type="button" onclick={() => mark('end')}>
            End here
          </button>
        {/if}
        <div class="field cuts__label">
          <label class="field__label" for="cut-label">What it is (optional)</label>
          <input
            class="input"
            id="cut-label"
            type="text"
            maxlength="255"
            placeholder="Hotels and directions"
            bind:value={label}
          />
        </div>
      </div>
      <div class="cluster">
        <button class="btn btn--solid btn--s" type="submit">
          {editingId === null ? 'Add cut' : 'Save cut'}
        </button>
        {#if editingId !== null}
          <button class="btn btn--ghost btn--s" type="button" onclick={reset}>Cancel edit</button>
        {/if}
      </div>
      {#if error}
        <p class="text-xs" data-intent="danger">{error}</p>
      {/if}
    </form>

    {#if section && section.cuts.length > 0}
      <ul class="cuts__list">
        {#each section.cuts as cut (cut.id)}
          <li class="cuts__item" class:cuts__item--editing={cut.id === editingId}>
            <div class="cuts__what">
              <strong>{cut.label ?? 'Cut'}</strong>
              <span class="text-xs text-secondary">
                {formatClock(cut.startMs, 2)}–{formatClock(cut.endMs, 2)} · {formatDuration(
                  cut.endMs - cut.startMs
                )}
              </span>
            </div>
            <div class="cluster">
              {#if canPreview}
                <button class="btn btn--ghost btn--s" type="button" onclick={() => playAcross(cut)}>
                  Play across
                </button>
              {/if}
              <button class="btn btn--ghost btn--s" type="button" onclick={() => edit(cut)}>
                Edit
              </button>
              <button
                class="btn btn--ghost btn--s"
                type="button"
                data-intent="danger"
                onclick={() =>
                  attempt(async () => {
                    await window.editor.sections.removeCut(cut.id)

                    if (editingId === cut.id) {
                      reset()
                    }
                  })}
              >
                Remove
              </button>
            </div>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="text-xs text-secondary">No cuts yet.</p>
    {/if}
  </div>

  {#snippet footer()}
    <button class="btn btn--solid" type="button" onclick={() => (open = false)}>Done</button>
  {/snippet}
</Dialog>

<style>
  .cuts__time {
    width: 7.5em;
    font-variant-numeric: tabular-nums;
  }

  .cuts__label {
    flex: 1;
    min-width: 12em;
  }

  .cuts__list {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--border);
  }

  .cuts__item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 0;
    border-bottom: 1px solid var(--border);
  }

  .cuts__item--editing {
    background: var(--surface-sunken);
  }

  .cuts__what {
    display: flex;
    flex-direction: column;
  }
</style>

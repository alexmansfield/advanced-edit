<!--
  One project: its sections in order, each with its file (or waiting for
  one). The header is the title block (crumbs, title, a summary line and a
  trash button whose drop-down asks before deleting the project), then an action bar that sticks under the
  app bar so it stays in reach however long the list grows: adding sections
  on the left, the frame and export on the right. Frame and export trouble
  comes down above the sections only when something needs a decision or went
  wrong. Titles are edited where they stand; a
  section is reordered by its drag handle (or the arrow keys on it), and
  opened up to see its file's details and play, trim and cut it in place.
  Every file comes from the library picker, which also adds new files.
-->
<script lang="ts">
  import type { ExportStatus, Project, Section } from '../../../shared/api'
  import { tick } from 'svelte'
  import { ratioLabel } from '../../../shared/aspect-ratio'
  import { keptDuration } from '../../../shared/cuts'
  import ExportControls from '../components/ExportControls.svelte'
  import ExportNotices from '../components/ExportNotices.svelte'
  import FrameChoice from '../components/FrameChoice.svelte'
  import FrameControls from '../components/FrameControls.svelte'
  import Icon from '../components/Icon.svelte'
  import InlineTitle from '../components/InlineTitle.svelte'
  import LibraryPicker from '../components/LibraryPicker.svelte'
  import SectionEditor from '../components/SectionEditor.svelte'
  import { formatClock, formatDuration, formatRelative } from '../format'

  interface Props {
    projectId: number
    onBack: () => void
  }

  let { projectId, onBack }: Props = $props()

  let project: Project | null = $state(null)
  let exportStatus: ExportStatus | null = $state(null)
  let loadError: string | null = $state(null)
  /** A message to show beside one section, or (key 0) under the list. */
  let messages: Record<number, string> = $state({})
  /** The section opened up to play, trim and cut; one at a time. */
  let openId: number | null = $state(null)
  /** The section just added, whose title opens ready to type over. */
  let newSectionId: number | null = $state(null)
  /** What went wrong at the last export button pressed, shown above the sections. */
  let exportError: string | null = $state(null)

  let isPickingFromLibrary = $state(false)
  let pickingFor: Section | null = $state(null)

  // Reordering by drag: the section held, and the gap (0 = before the first) it would drop into.
  let draggingId: number | null = $state(null)
  let dropGap: number | null = $state(null)
  const draggingIndex = $derived(
    (project as Project | null)?.sections.findIndex((section) => section.id === draggingId) ?? -1
  )
  /** The gap to mark, unless dropping there would leave the section where it is. */
  const shownGap = $derived(
    dropGap === null || dropGap === draggingIndex || dropGap === draggingIndex + 1 ? null : dropGap
  )

  /** Counts reloads, so a slow one that finishes after a newer one is ignored. */
  let latestRefresh = 0

  async function refresh(): Promise<void> {
    const thisRefresh = ++latestRefresh

    try {
      const [loadedProject, loadedStatus] = await Promise.all([
        window.editor.projects.get(projectId),
        window.editor.exports.status(projectId)
      ])

      if (thisRefresh === latestRefresh) {
        project = loadedProject
        exportStatus = loadedStatus
      }
    } catch (failure) {
      loadError = (failure as Error).message
    }
  }

  /** Run a change, then reload the project; a failure shows beside `messageKey`. */
  async function change(messageKey: number, work: () => Promise<unknown>): Promise<void> {
    delete messages[messageKey]

    try {
      await work()
    } catch (failure) {
      messages[messageKey] = (failure as Error).message
    }

    await refresh()
  }

  /** Add a section at the end with its title ready to type over. */
  async function addSection(): Promise<void> {
    await change(0, async () => {
      const id = await window.editor.sections.add(projectId, 'New section', null)
      newSectionId = id
    })
    await revealLastSection()
  }

  /** Bring the end of the list into view, where new sections land. */
  async function revealLastSection(): Promise<void> {
    await tick()
    document
      .querySelector('.sections__slot:last-child')
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }

  /** Rename the section, keeping its notes (not shown for now). */
  async function renameSection(section: Section, title: string): Promise<void> {
    await window.editor.sections.update(section.id, title, section.notes)
    await refresh()
  }

  /** Rename the project, keeping its description (not shown for now). */
  async function renameProject(title: string): Promise<void> {
    await window.editor.projects.update(projectId, title, project?.description ?? null)
    await refresh()
  }

  /** Move a section from one place to another, showing the new order before it's saved. */
  function reorder(section: Section, from: number, to: number): void {
    if (!project || to === from || to < 0 || to >= project.sections.length) {
      return
    }

    const order = [...project.sections]
    order.splice(to, 0, ...order.splice(from, 1))
    project = { ...project, sections: order }
    change(section.id, () => window.editor.sections.moveTo(section.id, to))
  }

  function onHandleDragStart(event: DragEvent, section: Section): void {
    const card = (event.currentTarget as HTMLElement).closest<HTMLElement>('.card')

    if (!event.dataTransfer || !card) {
      return
    }

    const box = card.getBoundingClientRect()
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-section', String(section.id))
    event.dataTransfer.setDragImage(card, event.clientX - box.left, event.clientY - box.top)
    draggingId = section.id
  }

  function onListDragOver(event: DragEvent): void {
    if (draggingId === null) {
      return
    }

    event.preventDefault()
    event.dataTransfer!.dropEffect = 'move'
    const slot = (event.target as HTMLElement).closest<HTMLElement>('[data-index]')

    if (slot) {
      const box = slot.getBoundingClientRect()
      const index = Number(slot.dataset.index)
      dropGap = event.clientY < box.top + box.height / 2 ? index : index + 1
    }
  }

  function onListDrop(event: DragEvent): void {
    const section = project?.sections[draggingIndex]

    if (!section || dropGap === null) {
      return
    }

    event.preventDefault()
    reorder(section, draggingIndex, dropGap > draggingIndex ? dropGap - 1 : dropGap)
    endDrag()
  }

  function endDrag(): void {
    draggingId = null
    dropGap = null
  }

  /** Up and down arrows on the handle move the section, keeping focus on the handle. */
  async function onHandleKey(event: KeyboardEvent, section: Section, index: number): Promise<void> {
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0

    if (step === 0) {
      return
    }

    event.preventDefault()
    reorder(section, index, index + step)
    await tick()
    document.querySelector<HTMLElement>(`[data-handle="${section.id}"]`)?.focus()
  }

  /** Close the menu the item is in, then do what it says. */
  function fromMenu(event: MouseEvent, action: () => void): void {
    ;(event.currentTarget as HTMLElement).closest<HTMLElement>('[popover]')?.hidePopover()
    action()
  }

  function removeSection(section: Section): void {
    if (confirm(`Delete “${section.title}”? Its file stays in the library and on disk.`)) {
      change(section.id, () => window.editor.sections.remove(section.id))
    }
  }

  function clearFile(section: Section): void {
    if (confirm('Remove the file from this section? It stays in the library.')) {
      change(section.id, () => window.editor.sections.clearFile(section.id))
    }
  }

  function openLibrary(section: Section | null): void {
    pickingFor = section
    isPickingFromLibrary = true
  }

  async function pickFromLibrary(ids: number[]): Promise<void> {
    if (pickingFor) {
      await window.editor.sections.useFile(pickingFor.id, ids[0])
    } else {
      await window.editor.sections.addFromLibrary(projectId, ids)
    }

    await refresh()

    if (!pickingFor) {
      await revealLastSection()
    }
  }

  async function deleteProject(): Promise<void> {
    await window.editor.projects.delete(projectId)
    onBack()
  }

  /** The whole project's length in the export, counting only sections with a file. */
  const totalMs = $derived(
    (project as Project | null)?.sections.reduce(
      (total, { file, trimStartMs, trimEndMs, cuts }) =>
        file === null ? total : total + keptDuration(file.durationMs, trimStartMs, trimEndMs, cuts),
      0
    ) ?? 0
  )

  /** Where the export stands, in a few words for under the title. */
  const exportSummary = $derived.by(() => {
    const status = exportStatus as ExportStatus | null

    if (!status) {
      return ''
    }

    const { progress, latest, blocker } = status

    if (progress) {
      return progress.stage === 'queued'
        ? 'Waiting for another export to finish…'
        : progress.stage === 'joining'
          ? 'Exporting: joining the sections…'
          : `Exporting: preparing section ${progress.part} of ${progress.partCount}…`
    }

    if (blocker) {
      return blocker
    }

    return latest?.finishedAt ? `Exported ${formatRelative(latest.finishedAt)}` : 'Not exported yet'
  })

  /** How long the section runs in the export, after its trim and cuts. */
  function lengthOf(section: Section): string | null {
    const file = section.file

    return file === null
      ? null
      : formatDuration(
          keptDuration(file.durationMs, section.trimStartMs, section.trimEndMs, section.cuts)
        )
  }

  function describe(section: Section): string {
    const file = section.file!
    const isTrimmed = section.trimStartMs !== null || section.trimEndMs !== null

    return [
      `${file.displayWidth}×${file.displayHeight} (${ratioLabel({ width: file.displayWidth, height: file.displayHeight })})`,
      `file ${formatDuration(file.durationMs)}`,
      isTrimmed
        ? `Trimmed ${formatClock(section.trimStartMs ?? 0)}–${section.trimEndMs === null ? 'end' : formatClock(section.trimEndMs)}`
        : null,
      describeCuts(section),
      file.hasAudio ? null : 'no sound'
    ]
      .filter(Boolean)
      .join(' · ')
  }

  /** "2 cuts (−0:09)": how many, and how much they take out of the trimmed section. */
  function describeCuts(section: Section): string | null {
    if (section.cuts.length === 0 || !section.file) {
      return null
    }

    const { durationMs } = section.file
    const removed =
      keptDuration(durationMs, section.trimStartMs, section.trimEndMs, []) -
      keptDuration(durationMs, section.trimStartMs, section.trimEndMs, section.cuts)
    const count = section.cuts.length === 1 ? '1 cut' : `${section.cuts.length} cuts`

    return `${count} (−${formatDuration(removed)})`
  }

  // Changes made outside the app (by Claude, through the MCP server) show up
  // as they are saved, and again whenever the window comes back to the front.
  $effect(() => {
    const onFocus = (): void => {
      refresh()
    }
    window.addEventListener('focus', onFocus)
    const stopWatching = window.editor.onOutsideChange(onFocus)

    return () => {
      window.removeEventListener('focus', onFocus)
      stopWatching()
    }
  })

  // Progress arrives as events while an export runs; a finished export reloads everything.
  $effect(() =>
    window.editor.exports.onProgress((event) => {
      if (event.projectId !== projectId || !exportStatus) {
        return
      }

      if ('finished' in event) {
        refresh()
      } else {
        exportStatus = { ...exportStatus, progress: event }
      }
    })
  )

  refresh()
</script>

{#if loadError}
  <div class="empty-state">
    <div class="empty-state__title">{loadError}</div>
    <button class="btn btn--outline" type="button" onclick={onBack}>Back to projects</button>
  </div>
{:else if project}
  <section class="page">
    <header class="project-header">
      <div class="project-header__top">
        <div class="project-header__main">
          <nav class="page__crumbs" aria-label="Breadcrumb">
            <a href="#projects" onclick={(event) => (event.preventDefault(), onBack())}>Projects</a>
            <span aria-hidden="true">›</span>
          </nav>
          <h1 class="page__title">
            <InlineTitle value={project.title} label="project title" onSave={renameProject} />
          </h1>
          <p class="page__lede project-header__lede">
            {project.sections.length === 1 ? '1 section' : `${project.sections.length} sections`}
            {#if totalMs > 0}· {formatDuration(totalMs)}{/if}
            {#if exportSummary}· {exportSummary}{/if}
            {#if exportStatus?.latest && exportStatus.isOutOfDate && !exportStatus.progress && !exportStatus.blocker}
              <span class="project-header__stale">· out of date</span>
            {/if}
          </p>
        </div>
        <button
          class="btn btn--ghost btn--icon btn--s project-header__delete"
          type="button"
          popovertarget="delete-project"
          aria-label="Delete this project"
          title="Delete this project"
          style="anchor-name: --delete-project"
        >
          <Icon name="trash" />
        </button>
        <div
          class="menu delete-confirm"
          id="delete-project"
          popover
          role="alertdialog"
          aria-labelledby="delete-project-title"
          aria-describedby="delete-project-text"
          style="position-anchor: --delete-project"
        >
          <p class="delete-confirm__title" id="delete-project-title">Delete this project?</p>
          <p class="delete-confirm__text" id="delete-project-text">
            “{project.title}” and its {project.sections.length === 1
              ? 'section'
              : `${project.sections.length} sections`} go with it. The files stay in the library and on
            disk. This can’t be undone.
          </p>
          <div class="cluster cluster--end">
            <!-- Focus lands on the safe choice each time the drop-down opens. -->
            <!-- svelte-ignore a11y_autofocus -->
            <button
              class="btn btn--ghost btn--s"
              type="button"
              popovertarget="delete-project"
              popovertargetaction="hide"
              autofocus
            >
              Keep it
            </button>
            <button
              class="btn btn--solid btn--s"
              type="button"
              data-intent="danger"
              onclick={deleteProject}
            >
              Delete project
            </button>
          </div>
        </div>
      </div>
    </header>

    <div class="project-bar">
      <div class="project-bar__inner">
        <button
          class="btn btn--outline btn--s"
          type="button"
          popovertarget="add-menu"
          style="anchor-name: --add-menu"
        >
          <Icon name="plus" />
          Add section
          <Icon name="chevron" />
        </button>
        <div
          class="menu add-menu"
          id="add-menu"
          popover
          style="position-anchor: --add-menu; position-area: bottom span-right"
        >
          <button
            class="menu__item add-menu__item"
            type="button"
            onclick={(event) => fromMenu(event, addSection)}
          >
            <span class="add-menu__label">Empty section</span>
            <span class="add-menu__text">Name it now, give it a file later</span>
          </button>
          <button
            class="menu__item add-menu__item"
            type="button"
            onclick={(event) => fromMenu(event, () => openLibrary(null))}
          >
            <span class="add-menu__label">From files…</span>
            <span class="add-menu__text">Each file you pick becomes a section</span>
          </button>
        </div>
        {#if exportStatus}
          <div class="project-bar__export">
            <FrameControls {projectId} status={exportStatus} onChanged={refresh} />
            <span class="project-bar__divider" aria-hidden="true"></span>
            <ExportControls
              {projectId}
              projectTitle={project.title}
              status={exportStatus}
              bind:error={exportError}
              onChanged={refresh}
            />
          </div>
        {/if}
      </div>
    </div>

    {#if messages[0]}
      <p class="text-xs" data-intent="danger">{messages[0]}</p>
    {/if}

    {#if exportStatus}
      <FrameChoice
        {projectId}
        status={exportStatus}
        sections={project.sections}
        onChanged={refresh}
      />
      <ExportNotices status={exportStatus} error={exportError} />
    {/if}

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="sections" ondragover={onListDragOver} ondrop={onListDrop}>
      {#each project.sections as section, index (section.id)}
        {@const file = section.file}
        {@const canOpen = file !== null && file.status !== 'missing'}
        {@const isOpen = canOpen && openId === section.id}
        <div
          class="sections__slot"
          class:sections__slot--drop-before={shownGap === index}
          class:sections__slot--drop-after={shownGap === project.sections.length &&
            index === project.sections.length - 1}
          data-index={index}
        >
          <section class="card" class:sections__card--dragging={draggingId === section.id}>
            <div class="card__header sections__header">
              <button
                class="sections__handle"
                type="button"
                draggable="true"
                data-handle={section.id}
                aria-label="Move {section.title}. Up and down arrows move it."
                title="Drag to reorder"
                ondragstart={(event) => onHandleDragStart(event, section)}
                ondragend={endDrag}
                onkeydown={(event) => onHandleKey(event, section, index)}
              >
                <Icon name="grip" />
              </button>
              <h2 class="card__title sections__title">
                <span class="sections__number">{index + 1}.</span>
                <InlineTitle
                  value={section.title}
                  label="section title"
                  startEditing={newSectionId === section.id}
                  onSave={(title) => renameSection(section, title)}
                />
              </h2>
              {#if file?.status === 'missing'}
                <span class="badge" data-intent="danger">File missing</span>
              {:else if file?.status === 'changed'}
                <span class="badge" data-intent="warning">File changed</span>
              {/if}
              {#if file !== null}
                <span class="sections__length text-secondary" title="Length in the export">
                  {lengthOf(section)}
                </span>
              {/if}
              <div class="sections__controls">
                <button
                  class="btn btn--ghost btn--icon btn--s"
                  type="button"
                  popovertarget="section-menu-{section.id}"
                  aria-label="Settings for {section.title}"
                  title="Settings"
                  style="anchor-name: --section-menu-{section.id}"
                >
                  <Icon name="gear" />
                </button>
                <div
                  class="menu"
                  id="section-menu-{section.id}"
                  popover
                  style="position-anchor: --section-menu-{section.id}"
                >
                  <button
                    class="menu__item"
                    type="button"
                    onclick={(event) => fromMenu(event, () => openLibrary(section))}
                  >
                    {file === null ? 'Choose a file…' : 'Replace file…'}
                  </button>
                  {#if file !== null}
                    <button
                      class="menu__item"
                      type="button"
                      onclick={(event) => fromMenu(event, () => clearFile(section))}
                    >
                      Remove this file
                    </button>
                  {/if}
                  <button
                    class="menu__item"
                    type="button"
                    data-intent="danger"
                    onclick={(event) => fromMenu(event, () => removeSection(section))}
                  >
                    Delete this section
                  </button>
                </div>
                {#if canOpen}
                  <button
                    class="btn btn--ghost btn--icon btn--s sections__toggle"
                    class:sections__toggle--open={isOpen}
                    type="button"
                    aria-expanded={isOpen}
                    aria-label={isOpen
                      ? 'Close the player'
                      : 'Open the player to play, trim and cut'}
                    title={isOpen ? 'Close the player' : 'Play, trim and cut'}
                    onclick={() => (openId = isOpen ? null : section.id)}
                  >
                    <Icon name="chevron" />
                  </button>
                {/if}
              </div>
            </div>

            {#if file === null}
              <div class="card__body cluster">
                <span class="text-secondary">No file yet.</span>
                <button
                  class="btn btn--solid btn--s"
                  type="button"
                  onclick={() => openLibrary(section)}
                >
                  Choose a file…
                </button>
              </div>
            {:else if file.status === 'missing'}
              <div class="card__body">
                <p class="text-xs" data-intent="danger">Not found at {file.path}</p>
              </div>
            {:else if isOpen}
              <div class="card__body">
                <div class="row__title">{file.filename}</div>
                <div class="row__meta text-xs">{describe(section)}</div>
                <div class="sections__editor">
                  <SectionEditor {section} onSaved={refresh} />
                </div>
              </div>
            {/if}
            {#if messages[section.id]}
              <div class="card__body">
                <p class="text-xs" data-intent="danger">{messages[section.id]}</p>
              </div>
            {/if}
          </section>
        </div>
      {:else}
        <div class="empty-state">
          <div class="empty-state__title">No sections yet</div>
          <p class="empty-state__text">
            Break the project into the parts people will record separately: an intro, each feature,
            a wrap-up. Add the sections first and give them files later, or start from files you
            already have and each becomes a section.
          </p>
          <div class="cluster">
            <button class="btn btn--solid" type="button" onclick={addSection}>
              Add a section
            </button>
            <button class="btn btn--outline" type="button" onclick={() => openLibrary(null)}>
              Start from files…
            </button>
          </div>
        </div>
      {/each}
    </div>
  </section>

  <LibraryPicker
    bind:open={isPickingFromLibrary}
    sectionTitle={pickingFor?.title}
    currentFileId={pickingFor?.file?.id ?? null}
    onPick={pickFromLibrary}
  />
{/if}

<style>
  .project-header__top {
    display: flex;
    align-items: flex-start;
    gap: 12px;
  }

  .project-header__main {
    flex: 1;
    min-width: 0;
  }

  .project-header__delete {
    margin-top: 22px;
    color: var(--text-secondary);
  }

  .project-header__delete:hover,
  .project-header__delete:popover-open,
  .project-header__delete:has(+ :popover-open) {
    color: var(--danger);
  }

  .delete-confirm {
    width: 280px;
    padding: 12px;
  }

  .delete-confirm__title {
    font-weight: 600;
  }

  .delete-confirm__text {
    margin: 4px 0 12px;
    color: var(--text-secondary);
    font-size: 12px;
  }

  .project-header__lede {
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }

  .project-header__stale {
    color: var(--warning);
  }

  /*
   * The action bar sticks just under the app bar (44px), bleeding to the
   * edges of the page's padding so sections scroll cleanly beneath it. It
   * only draws its rule once it's stuck over the list.
   */
  .project-bar {
    position: sticky;
    top: 44px;
    z-index: 5;
    margin: -6px -20px 0;
    container-type: scroll-state;
  }

  .project-bar__inner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 20px;
    border-bottom: 1px solid transparent;
    transition:
      background-color 0.15s,
      border-color 0.15s;
  }

  @container scroll-state(stuck: top) {
    .project-bar__inner {
      background: color-mix(in srgb, var(--bg) 85%, transparent);
      backdrop-filter: blur(12px);
      border-bottom-color: var(--border);
    }
  }

  .project-bar__inner > .btn :global(.icon:last-child) {
    width: 0.9em;
    height: 0.9em;
    margin-right: -2px;
    color: var(--text-secondary);
  }

  .project-bar__export {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .project-bar__divider {
    width: 1px;
    height: 18px;
    margin: 0 4px;
    background: var(--border);
  }

  .add-menu {
    width: 260px;
  }

  .add-menu__item {
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    height: auto;
    padding: 6px 10px;
  }

  .add-menu__label {
    font-weight: 500;
  }

  .add-menu__text {
    color: var(--text-secondary);
    font-size: 12px;
  }

  .sections {
    display: grid;
    gap: 16px;
  }

  /* Where a dragged section would land: a line in the gap above (or below the last). */
  .sections__slot {
    position: relative;
  }

  .sections__slot--drop-before::before,
  .sections__slot--drop-after::after {
    content: '';
    position: absolute;
    left: 8px;
    right: 8px;
    height: 4px;
    border-radius: 2px;
    background: var(--accent);
  }

  .sections__slot--drop-before::before {
    top: -10px;
  }

  .sections__slot--drop-after::after {
    bottom: -10px;
  }

  .sections__card--dragging {
    opacity: 0.4;
  }

  .sections__header {
    flex-wrap: nowrap;
    align-items: center;
    gap: 6px;
    padding-left: 6px;
  }

  .sections__handle {
    display: grid;
    place-items: center;
    width: 22px;
    height: 28px;
    flex: none;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--text-secondary);
    font-size: 16px;
    cursor: grab;
  }

  .sections__handle:hover {
    background: var(--surface-sunken);
    color: var(--text);
  }

  .sections__handle:active {
    cursor: grabbing;
  }

  .sections__handle:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .sections__title {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
  }

  .sections__number {
    flex: none;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .sections__length {
    flex: none;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }

  .sections__controls {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: none;
  }

  .sections__toggle :global(.icon) {
    transition: transform 0.15s;
  }

  .sections__toggle--open :global(.icon) {
    transform: rotate(180deg);
  }

  .sections__editor {
    margin-top: 12px;
  }
</style>

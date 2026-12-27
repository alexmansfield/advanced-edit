<!--
  One project, filling the window. Along the top: the title and a summary
  line, then the frame, Preview (the project played live from its edits),
  Export and a "more" menu (the last export, Show in Finder and Delete).
  On the left, the sections in order: click one to work on it, drag its
  handle (or use the arrow keys on it) to move it. The rest is the selected
  section: the video as big as fits, with its timeline along the bottom.
  In a narrow window the sections tuck away behind a button.
  Frame and export trouble comes down under the top row only when something
  needs a decision or went wrong.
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
  import PreviewButton from '../components/PreviewButton.svelte'
  import ProjectMenu from '../components/ProjectMenu.svelte'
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
  /** A message to show beside one section, or (key 0) above the list. */
  let messages: Record<number, string> = $state({})
  /** The section picked in the list; until one is, or once it's gone, the first shows. */
  let selectedId: number | null = $state(null)
  const selected = $derived.by(() => {
    const sections = (project as Project | null)?.sections ?? []

    return sections.find((section) => section.id === selectedId) ?? sections[0] ?? null
  })
  /** Whether the sections are out, in a window too narrow to always show them. */
  let isNavOpen = $state(false)
  /** Whether the list of trims and cuts is open, kept from section to section. */
  let showRemovals = $state(false)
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
      select(id)
      newSectionId = id
    })
    await revealSelected()
  }

  /** Show a section on the right, putting the list away if it was over it. */
  function select(id: number): void {
    selectedId = id
    newSectionId = null
    isNavOpen = false
  }

  /** A clicked row gives up focus, so Space goes on to play the section. */
  function onRowClick(event: MouseEvent, section: Section): void {
    select(section.id)

    if (event.detail > 0) {
      ;(event.currentTarget as HTMLElement).blur()
    }
  }

  async function revealSelected(): Promise<void> {
    await tick()
    document
      .querySelector('.sections__row--selected')
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }

  function onWindowKey(event: KeyboardEvent): void {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      isNavOpen = false
    }
  }

  /** Rename the section, keeping its notes (not shown for now). */
  async function renameSection(section: Section, title: string): Promise<void> {
    await window.editor.sections.update(section.id, title, section.notes)
    newSectionId = null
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
    const row = (event.currentTarget as HTMLElement).closest<HTMLElement>('.sections__row')

    if (!event.dataTransfer || !row) {
      return
    }

    const box = row.getBoundingClientRect()
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-section', String(section.id))
    event.dataTransfer.setDragImage(row, event.clientX - box.left, event.clientY - box.top)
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
      // Stay near where it was, rather than jumping back to the first.
      if (project && selected?.id === section.id) {
        const index = project.sections.findIndex(({ id }) => id === section.id)
        selectedId = (project.sections[index + 1] ?? project.sections[index - 1])?.id ?? null
      }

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
      await refresh()

      return
    }

    const before = new Set(project?.sections.map((section) => section.id))
    await window.editor.sections.addFromLibrary(projectId, ids)
    await refresh()
    const firstAdded = project?.sections.find((section) => !before.has(section.id))

    if (firstAdded) {
      select(firstAdded.id)
      await revealSelected()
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

<svelte:window onkeydown={onWindowKey} />

{#if loadError}
  <div class="empty-state">
    <div class="empty-state__title">{loadError}</div>
    <button class="btn btn--outline" type="button" onclick={onBack}>Back to projects</button>
  </div>
{:else if project}
  <div class="workspace">
    <header class="project-header">
      <button
        class="btn btn--outline btn--s project-header__nav"
        type="button"
        aria-expanded={isNavOpen}
        aria-controls="sections-nav"
        onclick={() => (isNavOpen = !isNavOpen)}
      >
        Sections
      </button>
      <div class="project-header__main">
        <div class="project-header__line">
          <nav class="project-header__crumbs" aria-label="Breadcrumb">
            <a href="#projects" onclick={(event) => (event.preventDefault(), onBack())}>Projects</a>
            <span aria-hidden="true">›</span>
          </nav>
          <h1 class="project-header__title">
            <InlineTitle value={project.title} label="project title" onSave={renameProject} />
          </h1>
        </div>
        <p class="project-header__lede">
          {project.sections.length === 1 ? '1 section' : `${project.sections.length} sections`}
          {#if totalMs > 0}· {formatDuration(totalMs)}{/if}
          {#if exportSummary}· {exportSummary}{/if}
          {#if exportStatus?.latest && exportStatus.isOutOfDate && !exportStatus.progress && !exportStatus.blocker}
            <span class="project-header__stale">· out of date</span>
          {/if}
        </p>
      </div>
      {#if exportStatus}
        <div class="project-header__actions">
          <FrameControls {projectId} status={exportStatus} onChanged={refresh} />
          <span class="project-header__divider" aria-hidden="true"></span>
          <PreviewButton {project} status={exportStatus} />
          <ExportControls
            {projectId}
            status={exportStatus}
            bind:error={exportError}
            onChanged={refresh}
          />
          <ProjectMenu
            {projectId}
            projectTitle={project.title}
            sectionCount={project.sections.length}
            status={exportStatus}
            bind:error={exportError}
            onDelete={deleteProject}
          />
        </div>
      {/if}
    </header>

    {#if exportStatus}
      <div class="workspace__notices">
        <FrameChoice
          {projectId}
          status={exportStatus}
          sections={project.sections}
          onChanged={refresh}
        />
        <ExportNotices status={exportStatus} error={exportError} />
      </div>
    {/if}

    <div class="workspace__columns">
      <nav
        class="sections"
        class:sections--open={isNavOpen}
        id="sections-nav"
        aria-label="Sections"
      >
        <div class="sections__top">
          <h2 class="sections__heading">Sections</h2>
          <button
            class="btn btn--ghost btn--s"
            type="button"
            popovertarget="add-menu"
            style="anchor-name: --add-menu"
          >
            <Icon name="plus" />
            Add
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
        </div>
        {#if messages[0]}
          <p class="sections__message text-xs" data-intent="danger">{messages[0]}</p>
        {/if}
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <ol class="sections__list" ondragover={onListDragOver} ondrop={onListDrop}>
          {#each project.sections as section, index (section.id)}
            {@const file = section.file}
            <li
              class="sections__slot"
              class:sections__slot--drop-before={shownGap === index}
              class:sections__slot--drop-after={shownGap === project.sections.length &&
                index === project.sections.length - 1}
              data-index={index}
            >
              <div
                class="sections__row"
                class:sections__row--selected={selected?.id === section.id}
                class:sections__row--dragging={draggingId === section.id}
              >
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
                <button
                  class="sections__pick"
                  type="button"
                  aria-current={selected?.id === section.id ? 'true' : undefined}
                  onclick={(event) => onRowClick(event, section)}
                >
                  <span class="sections__title">
                    <span class="sections__number">{index + 1}.</span>
                    {section.title}
                  </span>
                  <span class="sections__meta">
                    {#if file === null}
                      No file yet
                    {:else}
                      <span title="Length in the export">{lengthOf(section)}</span>
                      {#if file.status === 'missing'}
                        <span class="badge" data-intent="danger">File missing</span>
                      {:else if file.status === 'changed'}
                        <span class="badge" data-intent="warning">File changed</span>
                      {/if}
                    {/if}
                  </span>
                </button>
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
              </div>
              {#if messages[section.id]}
                <p class="sections__message text-xs" data-intent="danger">{messages[section.id]}</p>
              {/if}
            </li>
          {/each}
        </ol>
      </nav>
      {#if isNavOpen}
        <button
          class="workspace__scrim"
          type="button"
          tabindex="-1"
          aria-label="Hide the sections"
          onclick={() => (isNavOpen = false)}
        ></button>
      {/if}

      <div class="stage">
        <!-- A keyed list of one, so a title still being saved as its section goes
             away is saved to that section, not to the one shown next. -->
        {#each selected ? [selected] : [] as section (section.id)}
          {@const file = section.file}
          <header class="stage__header">
            <h2 class="stage__title">
              <InlineTitle
                value={section.title}
                label="section title"
                startEditing={newSectionId === section.id}
                onSave={(title) => renameSection(section, title)}
              />
            </h2>
            {#if file !== null}
              {@const details = `${file.filename} · ${describe(section)}`}
              <p class="stage__details text-xs text-secondary" title={details}>{details}</p>
            {/if}
          </header>
          {#if file === null}
            <div class="empty-state stage__empty">
              <div class="empty-state__title">No file yet</div>
              <p class="empty-state__text">
                Give this section a file to play, trim and cut it here.
              </p>
              <button class="btn btn--solid" type="button" onclick={() => openLibrary(section)}>
                Choose a file…
              </button>
            </div>
          {:else if file.status === 'missing'}
            <div class="empty-state stage__empty">
              <div class="empty-state__title">File missing</div>
              <p class="empty-state__text stage__path">Not found at {file.path}</p>
              <button class="btn btn--outline" type="button" onclick={() => openLibrary(section)}>
                Replace file…
              </button>
            </div>
          {:else}
            <div class="stage__editor">
              <SectionEditor {section} bind:showRemovals onSaved={refresh} />
            </div>
          {/if}
        {:else}
          <div class="empty-state stage__empty">
            <div class="empty-state__title">No sections yet</div>
            <p class="empty-state__text">
              Break the project into the parts people will record separately: an intro, each
              feature, a wrap-up. Add the sections first and give them files later, or start from
              files you already have and each becomes a section.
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
    </div>
  </div>

  <LibraryPicker
    bind:open={isPickingFromLibrary}
    sectionTitle={pickingFor?.title}
    currentFileId={pickingFor?.file?.id ?? null}
    onPick={pickFromLibrary}
  />
{/if}

<style>
  .workspace {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .project-header {
    display: flex;
    flex: none;
    align-items: center;
    gap: 16px;
    padding: 8px 16px;
    border-bottom: 1px solid var(--border);
  }

  .project-header__main {
    flex: 1;
    min-width: 0;
  }

  .project-header__line {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .project-header__crumbs {
    display: flex;
    flex: none;
    gap: 6px;
    color: var(--text-secondary);
  }

  .project-header__crumbs a {
    color: inherit;
  }

  .project-header__crumbs a:hover {
    color: var(--text);
  }

  .project-header__title {
    min-width: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .project-header__lede {
    overflow: hidden;
    color: var(--text-secondary);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .project-header__stale {
    color: var(--warning);
  }

  .project-header__actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
  }

  .project-header__divider {
    width: 1px;
    height: 18px;
    margin: 0 4px;
    background: var(--border);
  }

  /* Only there when the window is too narrow to keep the sections out. */
  .project-header__nav {
    display: none;
  }

  .workspace__notices {
    display: grid;
    flex: none;
    gap: 8px;
    max-height: 40vh;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
    overflow-y: auto;
  }

  .workspace__notices:not(:has(*)) {
    display: none;
  }

  .workspace__columns {
    position: relative;
    display: grid;
    flex: 1;
    grid-template-columns: 280px minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    min-height: 0;
  }

  .workspace__scrim {
    display: none;
  }

  .sections {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-right: 1px solid var(--border);
    background: var(--surface-sunken);
  }

  .sections__top {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    padding: 8px 8px 4px 16px;
  }

  .sections__top > .btn :global(.icon:last-child) {
    width: 0.9em;
    height: 0.9em;
    margin-right: -2px;
    color: var(--text-secondary);
  }

  .sections__heading {
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 600;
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

  .sections__list {
    display: grid;
    flex: 1;
    align-content: start;
    gap: 4px;
    min-height: 0;
    padding: 4px 8px 16px;
    overflow-y: auto;
  }

  /* Where a dragged section would land: a line in the gap above (or below the last). */
  .sections__slot {
    position: relative;
    min-width: 0;
  }

  .sections__slot--drop-before::before,
  .sections__slot--drop-after::after {
    content: '';
    position: absolute;
    z-index: 1;
    left: 4px;
    right: 4px;
    height: 4px;
    border-radius: 2px;
    background: var(--accent);
  }

  .sections__slot--drop-before::before {
    top: -4px;
  }

  .sections__slot--drop-after::after {
    bottom: -4px;
  }

  .sections__row {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 4px 0 2px;
    border-radius: var(--radius);
  }

  .sections__row:hover {
    background: color-mix(in srgb, var(--text) 5%, transparent);
  }

  .sections__row--selected,
  .sections__row--selected:hover {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
  }

  .sections__row--dragging {
    opacity: 0.4;
  }

  .sections__handle {
    display: grid;
    place-items: center;
    width: 20px;
    height: 28px;
    flex: none;
    border-radius: 6px;
    color: var(--text-secondary);
    font-size: 16px;
    cursor: grab;
  }

  .sections__handle:hover {
    color: var(--text);
  }

  .sections__handle:active {
    cursor: grabbing;
  }

  .sections__handle:focus-visible,
  .sections__pick:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }

  .sections__pick {
    flex: 1;
    min-width: 0;
    padding: 7px 4px;
    border-radius: 6px;
    text-align: left;
  }

  .sections__title {
    display: -webkit-box;
    overflow: hidden;
    font-size: 13px;
    font-weight: 500;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .sections__number {
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .sections__meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    color: var(--text-secondary);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .sections__message {
    padding: 4px 8px;
  }

  /* The selected section: its video takes whatever height the rest leaves. */
  .stage {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    min-height: 0;
    padding: 10px 16px 12px;
    overflow-y: auto;
  }

  .stage__header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: 24px;
  }

  /* Keeps its width and lets the details shorten, so its pencil never wraps below. */
  .stage__title {
    flex: none;
    max-width: 65%;
    font-weight: 600;
  }

  .stage__details {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    font-variant-numeric: tabular-nums;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .stage__editor {
    flex: 1;
    min-height: 0;
  }

  .stage__empty {
    flex: 1;
    align-content: center;
  }

  .stage__path {
    overflow-wrap: anywhere;
  }

  @media (max-width: 1000px) {
    .project-header__nav {
      display: inline-flex;
    }

    .workspace__columns {
      grid-template-columns: minmax(0, 1fr);
    }

    .sections {
      position: absolute;
      z-index: 4;
      top: 0;
      bottom: 0;
      left: 0;
      width: 280px;
      box-shadow: 0 8px 24px rgb(0 0 0 / 0.14);
      visibility: hidden;
      transform: translateX(-100%);
      transition:
        transform 0.15s,
        visibility 0.15s;
    }

    .sections--open {
      visibility: visible;
      transform: none;
    }

    .workspace__scrim {
      position: absolute;
      z-index: 3;
      inset: 0;
      display: block;
      background: rgb(0 0 0 / 0.25);
      cursor: default;
    }
  }
</style>

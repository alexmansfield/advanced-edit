<!--
  One project: its export and frame, then its sections in order, each with
  its file (or waiting for one), and the dialogs for editing sections,
  picking files and trimming.
-->
<script lang="ts">
  import type { ExportStatus, Project, Section } from '../../../shared/api'
  import { ratioLabel } from '../../../shared/aspect-ratio'
  import { keptDuration } from '../../../shared/cuts'
  import CutsDialog from '../components/CutsDialog.svelte'
  import Dialog from '../components/Dialog.svelte'
  import ExportCard from '../components/ExportCard.svelte'
  import FrameCard from '../components/FrameCard.svelte'
  import LibraryPicker from '../components/LibraryPicker.svelte'
  import SectionPlayer from '../components/SectionPlayer.svelte'
  import TrimDialog from '../components/TrimDialog.svelte'
  import { formatClock, formatDuration } from '../format'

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
  let playingId: number | null = $state(null)
  let isReadingFiles = $state(false)

  // Section dialog
  let isEditingSection = $state(false)
  let editingSectionId: number | null = $state(null)
  let sectionTitle = $state('')
  let sectionNotes = $state('')
  let sectionError: string | null = $state(null)

  // Project dialogs
  let isEditingProject = $state(false)
  let projectTitle = $state('')
  let projectDescription = $state('')
  let projectError: string | null = $state(null)
  let isConfirmingDelete = $state(false)

  // Library and trim dialogs
  let isPickingFromLibrary = $state(false)
  let pickingFor: Section | null = $state(null)
  let isTrimming = $state(false)
  let trimming: Section | null = $state(null)
  let isCutting = $state(false)
  let cuttingId: number | null = $state(null)
  /** The section being cut, as last loaded, so the dialog sees its new cuts. */
  const cutting = $derived(
    (project as Project | null)?.sections.find((section) => section.id === cuttingId) ?? null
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

  function openNewSection(): void {
    editingSectionId = null
    sectionTitle = ''
    sectionNotes = ''
    sectionError = null
    isEditingSection = true
  }

  function openEditSection(section: Section): void {
    editingSectionId = section.id
    sectionTitle = section.title
    sectionNotes = section.notes ?? ''
    sectionError = null
    isEditingSection = true
  }

  async function saveSection(event: SubmitEvent): Promise<void> {
    event.preventDefault()

    try {
      if (editingSectionId === null) {
        await window.editor.sections.add(projectId, sectionTitle, sectionNotes)
      } else {
        await window.editor.sections.update(editingSectionId, sectionTitle, sectionNotes)
      }

      isEditingSection = false
      await refresh()
    } catch (failure) {
      sectionError = (failure as Error).message
    }
  }

  function removeSection(section: Section): void {
    if (confirm(`Delete “${section.title}”? Its file stays in the library and on disk.`)) {
      change(section.id, () => window.editor.sections.remove(section.id))
    }
  }

  function chooseFile(section: Section): void {
    change(section.id, async () => {
      const result = await window.editor.sections.chooseFile(section.id)

      if (result.refused) {
        throw new Error(`${result.refused} isn't a video this app can read.`)
      }
    })
  }

  function clearFile(section: Section): void {
    if (confirm('Remove the file from this section? It stays in the library.')) {
      change(section.id, () => window.editor.sections.clearFile(section.id))
    }
  }

  async function addFromFiles(): Promise<void> {
    isReadingFiles = true

    try {
      await change(0, async () => {
        const result = await window.editor.sections.addFromFiles(projectId)

        if (result.refused.length > 0) {
          throw new Error(
            `Not added, because they aren't videos this app can read: ${result.refused.join(', ')}`
          )
        }
      })
    } finally {
      isReadingFiles = false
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
  }

  function openCuts(section: Section): void {
    cuttingId = section.id
    isCutting = true
  }

  function openTrim(section: Section): void {
    trimming = section
    isTrimming = true
  }

  function openEditProject(): void {
    projectTitle = project?.title ?? ''
    projectDescription = project?.description ?? ''
    projectError = null
    isEditingProject = true
  }

  async function saveProject(event: SubmitEvent): Promise<void> {
    event.preventDefault()

    try {
      await window.editor.projects.update(projectId, projectTitle, projectDescription)
      isEditingProject = false
      await refresh()
    } catch (failure) {
      projectError = (failure as Error).message
    }
  }

  async function deleteProject(): Promise<void> {
    await window.editor.projects.delete(projectId)
    onBack()
  }

  function describe(section: Section): string {
    const file = section.file!
    const isTrimmed = section.trimStartMs !== null || section.trimEndMs !== null

    return [
      `${file.displayWidth}×${file.displayHeight} (${ratioLabel({ width: file.displayWidth, height: file.displayHeight })})`,
      formatDuration(
        keptDuration(file.durationMs, section.trimStartMs, section.trimEndMs, section.cuts)
      ),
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

  // Changes made outside the app (by Claude, writing to the database) show
  // up when the window comes back to the front.
  $effect(() => {
    const onFocus = (): void => {
      refresh()
    }
    window.addEventListener('focus', onFocus)

    return () => window.removeEventListener('focus', onFocus)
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
    <header class="page__header">
      <div>
        <nav class="page__crumbs" aria-label="Breadcrumb">
          <a href="#projects" onclick={(event) => (event.preventDefault(), onBack())}>Projects</a>
          <span aria-hidden="true">›</span>
        </nav>
        <h1 class="page__title">{project.title}</h1>
        <p class="page__lede">{project.description ?? 'Each section is recorded on its own.'}</p>
      </div>
      <button class="btn btn--ghost btn--s" type="button" onclick={openEditProject}>Rename…</button>
    </header>

    {#if exportStatus}
      <ExportCard {projectId} status={exportStatus} onChanged={refresh} />
      <FrameCard
        {projectId}
        status={exportStatus}
        sections={project.sections}
        onChanged={refresh}
      />
    {/if}

    {#each project.sections as section, index (section.id)}
      {@const file = section.file}
      <section class="card">
        <div class="card__header">
          <div>
            <h2 class="card__title">{index + 1}. {section.title}</h2>
            {#if section.notes}
              <p class="card__lede notes">{section.notes}</p>
            {/if}
          </div>
          <div class="cluster">
            <button
              class="btn btn--ghost btn--icon btn--s"
              type="button"
              aria-label="Move earlier"
              title="Move earlier"
              disabled={index === 0}
              onclick={() => change(section.id, () => window.editor.sections.move(section.id, -1))}
            >
              ↑
            </button>
            <button
              class="btn btn--ghost btn--icon btn--s"
              type="button"
              aria-label="Move later"
              title="Move later"
              disabled={index === project.sections.length - 1}
              onclick={() => change(section.id, () => window.editor.sections.move(section.id, 1))}
            >
              ↓
            </button>
            <button
              class="btn btn--ghost btn--s"
              type="button"
              onclick={() => openEditSection(section)}
            >
              Edit
            </button>
            <button
              class="btn btn--ghost btn--s"
              type="button"
              data-intent="danger"
              onclick={() => removeSection(section)}
            >
              Delete
            </button>
          </div>
        </div>

        <div class="card__body">
          {#if file === null}
            <p class="text-secondary">No file yet.</p>
          {:else}
            <div class="row">
              <div class="row__body">
                <div class="row__title">
                  {file.filename}
                  {#if file.status === 'missing'}
                    <span class="badge" data-intent="danger">File missing</span>
                  {:else if file.status === 'changed'}
                    <span class="badge" data-intent="warning">File changed</span>
                  {/if}
                </div>
                <div class="row__meta text-xs">{describe(section)}</div>
                {#if file.status === 'missing'}
                  <p class="text-xs" data-intent="danger">Not found at {file.path}</p>
                {/if}
              </div>
              <div class="row__actions">
                {#if file.status !== 'missing'}
                  <button
                    class="btn btn--outline btn--s"
                    type="button"
                    onclick={() => (playingId = playingId === section.id ? null : section.id)}
                  >
                    {playingId === section.id ? 'Close' : 'Play'}
                  </button>
                  <button
                    class="btn btn--ghost btn--s"
                    type="button"
                    onclick={() => openTrim(section)}
                  >
                    Trim
                  </button>
                  <button
                    class="btn btn--ghost btn--s"
                    type="button"
                    onclick={() => openCuts(section)}
                  >
                    Cuts
                  </button>
                {/if}
                <button
                  class="btn btn--ghost btn--s"
                  type="button"
                  data-intent="danger"
                  onclick={() => clearFile(section)}
                >
                  Remove file
                </button>
              </div>
              {#if playingId === section.id}
                <div class="section-playback">
                  <SectionPlayer
                    src={window.editor.fileUrl(file.id)}
                    durationMs={file.durationMs}
                    trimStartMs={section.trimStartMs}
                    trimEndMs={section.trimEndMs}
                    cuts={section.cuts}
                    autoplay
                  />
                </div>
              {/if}
            </div>
          {/if}
        </div>

        <div class="card__footer">
          <div class="cluster">
            <button
              class="btn {file === null ? 'btn--solid' : 'btn--outline'} btn--s"
              type="button"
              onclick={() => chooseFile(section)}
            >
              {file === null ? 'Choose a file…' : 'Replace file…'}
            </button>
            <button
              class="btn btn--ghost btn--s"
              type="button"
              onclick={() => openLibrary(section)}
            >
              From the library…
            </button>
            {#if messages[section.id]}
              <span class="text-xs" data-intent="danger">{messages[section.id]}</span>
            {/if}
          </div>
        </div>
      </section>
    {:else}
      <div class="empty-state">
        <div class="empty-state__title">No sections yet</div>
        <p class="empty-state__text">
          Break the project into the parts people will record separately: an intro, each feature, a
          wrap-up. Add the sections first and give them files later, or start from files you already
          have and each becomes a section.
        </p>
      </div>
    {/each}

    {#if messages[0]}
      <p class="text-xs" data-intent="danger">{messages[0]}</p>
    {/if}

    <div class="cluster cluster--between">
      <div class="cluster">
        <button class="btn btn--solid" type="button" onclick={openNewSection}>Add a section</button>
        <button
          class="btn btn--outline"
          type="button"
          disabled={isReadingFiles}
          onclick={addFromFiles}
        >
          {isReadingFiles ? 'Reading the files…' : 'New sections from files…'}
        </button>
        <button class="btn btn--outline" type="button" onclick={() => openLibrary(null)}>
          New sections from the library…
        </button>
      </div>
      <button
        class="btn btn--ghost btn--s"
        type="button"
        data-intent="danger"
        onclick={() => (isConfirmingDelete = true)}
      >
        Delete this project
      </button>
    </div>
  </section>

  <Dialog
    bind:open={isEditingSection}
    title={editingSectionId === null ? 'Add a section' : 'Edit section'}
  >
    <form id="section-form" class="stack" onsubmit={saveSection}>
      <div class="field">
        <label class="field__label" for="section-title">Title</label>
        <!-- svelte-ignore a11y_autofocus -->
        <input
          class="input"
          id="section-title"
          type="text"
          bind:value={sectionTitle}
          required
          maxlength="255"
          autofocus
        />
      </div>
      <div class="field">
        <label class="field__label" for="section-notes">Notes</label>
        <textarea class="textarea" id="section-notes" rows="4" bind:value={sectionNotes}></textarea>
        <p class="field__help">What to show, the script, anything whoever records it needs.</p>
      </div>
      {#if sectionError}
        <p class="field__error">{sectionError}</p>
      {/if}
    </form>
    {#snippet footer()}
      <button class="btn btn--ghost" type="button" onclick={() => (isEditingSection = false)}>
        Cancel
      </button>
      <button class="btn btn--solid" type="submit" form="section-form">Save section</button>
    {/snippet}
  </Dialog>

  <Dialog bind:open={isEditingProject} title="Rename project">
    <form id="project-form" class="stack" onsubmit={saveProject}>
      <div class="field">
        <label class="field__label" for="edit-project-title">Title</label>
        <input
          class="input"
          id="edit-project-title"
          type="text"
          bind:value={projectTitle}
          required
          maxlength="255"
        />
      </div>
      <div class="field">
        <label class="field__label" for="edit-project-description">Description</label>
        <textarea
          class="textarea"
          id="edit-project-description"
          rows="3"
          bind:value={projectDescription}></textarea>
      </div>
      {#if projectError}
        <p class="field__error">{projectError}</p>
      {/if}
    </form>
    {#snippet footer()}
      <button class="btn btn--ghost" type="button" onclick={() => (isEditingProject = false)}>
        Cancel
      </button>
      <button class="btn btn--solid" type="submit" form="project-form">Save</button>
    {/snippet}
  </Dialog>

  <Dialog
    bind:open={isConfirmingDelete}
    title="Delete {project.title}?"
    lede="Every section goes with it."
  >
    <p>The files stay in the library and where they are on disk. This cannot be undone.</p>
    {#snippet footer()}
      <button class="btn btn--ghost" type="button" onclick={() => (isConfirmingDelete = false)}>
        Keep it
      </button>
      <button class="btn btn--solid" type="button" data-intent="danger" onclick={deleteProject}>
        Delete it
      </button>
    {/snippet}
  </Dialog>

  <LibraryPicker
    bind:open={isPickingFromLibrary}
    sectionTitle={pickingFor?.title}
    currentFileId={pickingFor?.file?.id ?? null}
    onPick={pickFromLibrary}
  />

  <TrimDialog bind:open={isTrimming} section={trimming} onSaved={refresh} />
  <CutsDialog bind:open={isCutting} section={cutting} onSaved={refresh} />
{/if}

<style>
  .notes {
    white-space: pre-line;
  }

  .section-playback {
    flex-basis: 100%;
    margin-top: 8px;
  }
</style>

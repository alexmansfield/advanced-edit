<!-- Every project, most recently changed first, and the new-project dialog. -->
<script lang="ts">
  import type { ProjectSummary } from '../../../shared/api'
  import Dialog from '../components/Dialog.svelte'
  import { formatRelative } from '../format'

  interface Props {
    onOpen: (projectId: number) => void
  }

  let { onOpen }: Props = $props()

  let projects: ProjectSummary[] = $state([])
  let isCreating = $state(false)
  let title = $state('')
  let description = $state('')
  let error: string | null = $state(null)

  async function refresh(): Promise<void> {
    projects = await window.editor.projects.list()
  }

  function openCreate(): void {
    title = ''
    description = ''
    error = null
    isCreating = true
  }

  async function create(event: SubmitEvent): Promise<void> {
    event.preventDefault()

    try {
      const id = await window.editor.projects.create(title, description)
      isCreating = false
      onOpen(id)
    } catch (failure) {
      error = (failure as Error).message
    }
  }

  // Claude's changes, made through the MCP server, show up as they are saved.
  $effect(() => window.editor.onOutsideChange(() => refresh()))

  refresh()
</script>

<section class="page">
  <header class="page__header">
    <div>
      <h1 class="page__title">Projects</h1>
      <p class="page__lede">Each project is a demo video, built one section at a time.</p>
    </div>
    <button class="btn btn--solid" type="button" onclick={openCreate}>New project</button>
  </header>

  {#if projects.length === 0}
    <div class="empty-state">
      <div class="empty-state__title">No projects yet</div>
      <p class="empty-state__text">
        A project is a list of sections, each recorded on its own. Give each section a file, and
        Export joins them, in order, into the final video.
      </p>
    </div>
  {:else}
    <div class="card">
      <table class="table">
        <thead>
          <tr>
            <th>Project</th>
            <th>Sections with a file</th>
            <th>Last changed</th>
          </tr>
        </thead>
        <tbody>
          {#each projects as project (project.id)}
            <tr>
              <td class="table__primary">
                <a
                  href="#project-{project.id}"
                  onclick={(event) => (event.preventDefault(), onOpen(project.id))}
                >
                  {project.title}
                </a>
              </td>
              <td class="table__secondary">
                {project.filledSectionCount} of {project.sectionCount}
              </td>
              <td class="table__secondary">{formatRelative(project.updatedAt)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>

<Dialog bind:open={isCreating} title="New project" lede="Name it now; add its sections next.">
  <form id="new-project-form" class="stack" onsubmit={create}>
    <div class="field">
      <label class="field__label" for="project-title">Title</label>
      <!-- svelte-ignore a11y_autofocus -->
      <input
        class="input"
        id="project-title"
        type="text"
        bind:value={title}
        required
        maxlength="255"
        autofocus
      />
    </div>
    <div class="field">
      <label class="field__label" for="project-description">Description</label>
      <textarea class="textarea" id="project-description" rows="3" bind:value={description}
      ></textarea>
      <p class="field__help">Optional. Shown under the title.</p>
    </div>
    {#if error}
      <p class="field__error">{error}</p>
    {/if}
  </form>
  {#snippet footer()}
    <button class="btn btn--ghost" type="button" onclick={() => (isCreating = false)}>
      Cancel
    </button>
    <button class="btn btn--solid" type="submit" form="new-project-form">Create project</button>
  {/snippet}
</Dialog>

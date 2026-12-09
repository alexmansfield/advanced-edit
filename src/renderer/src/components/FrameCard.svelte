<!--
  The frame the project is exported in, and how files of another shape fit
  it. When the sections were recorded in different shapes, asks for a pick.
-->
<script lang="ts">
  import type { ExportStatus, Fit, Section } from '../../../shared/api'

  interface Props {
    projectId: number
    status: ExportStatus
    sections: Section[]
    onChanged: () => Promise<void>
  }

  let { projectId, status, sections, onChanged }: Props = $props()

  const FITS: { value: Fit; label: string; description: string }[] = [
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

  const frame = $derived(status.frame)
  const fitDescription = $derived(FITS.find((fit) => fit.value === status.fit)?.description ?? '')

  function sectionName(id: number): string {
    const index = sections.findIndex((section) => section.id === id)

    return `${index + 1}. ${sections[index]?.title ?? ''}`
  }

  async function update(work: () => Promise<unknown>): Promise<void> {
    await work()
    await onChanged()
  }
</script>

{#if frame.status === 'needs-choice'}
  <div class="notice" data-intent="warning">
    <div class="notice__body">
      <div class="notice__title">These sections were recorded in different shapes</div>
      <p class="notice__text">
        Pick one frame for the whole project, or replace the files that don’t match. {fitDescription}
      </p>
      <ul class="frame-groups">
        {#each frame.groups as group (group.label)}
          <li><strong>{group.label}</strong>: {group.sectionIds.map(sectionName).join(', ')}</li>
        {/each}
      </ul>
      <div class="cluster">
        {#each frame.options as option (option.label)}
          <button
            class="btn btn--outline btn--s"
            type="button"
            onclick={() =>
              update(() =>
                window.editor.projects.chooseAspectRatio(projectId, option.width, option.height)
              )}
          >
            Use {option.label}
          </button>
        {/each}
      </div>
    </div>
  </div>
{:else}
  <div class="card">
    <div class="card__header">
      <div>
        <div class="card__title">
          {#if frame.status === 'pending'}
            Frame: not known yet
          {:else if frame.status === 'automatic'}
            Frame: {frame.label}
          {:else}
            Frame: {frame.label}, picked
          {/if}
        </div>
        <p class="card__lede">
          {#if frame.status === 'pending'}
            The project takes the shape its files were recorded in, once the first file is added.
          {:else if frame.status === 'automatic'}
            Every file has this shape, so the project keeps it.
          {:else}
            {fitDescription}
          {/if}
        </p>
      </div>
      <div class="cluster">
        <select
          class="select select--s"
          aria-label="How files of another shape fit"
          value={status.fit}
          onchange={(event) =>
            update(() =>
              window.editor.projects.chooseFit(projectId, event.currentTarget.value as Fit)
            )}
        >
          {#each FITS as fit (fit.value)}
            <option value={fit.value}>{fit.label}</option>
          {/each}
        </select>
        {#if frame.status === 'chosen'}
          <button
            class="btn btn--ghost btn--s"
            type="button"
            onclick={() => update(() => window.editor.projects.resetAspectRatio(projectId))}
          >
            Follow the files instead
          </button>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .frame-groups {
    margin: 6px 0 10px;
    padding-left: 18px;
    list-style: disc;
  }
</style>

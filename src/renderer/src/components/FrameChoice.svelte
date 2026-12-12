<!--
  Shown above the sections only when they were recorded in different shapes:
  the export can't start until one frame is picked for the whole project.
  The rest of the time the frame is a quiet button in the header (FrameControls).
-->
<script lang="ts">
  import type { ExportStatus, Section } from '../../../shared/api'
  import { fitFor } from '../fits'

  interface Props {
    projectId: number
    status: ExportStatus
    sections: Section[]
    onChanged: () => Promise<void>
  }

  let { projectId, status, sections, onChanged }: Props = $props()

  const frame = $derived(status.frame)

  function sectionName(id: number): string {
    const index = sections.findIndex((section) => section.id === id)

    return `${index + 1}. ${sections[index]?.title ?? ''}`
  }

  async function choose(width: number, height: number): Promise<void> {
    await window.editor.projects.chooseAspectRatio(projectId, width, height)
    await onChanged()
  }
</script>

{#if frame.status === 'needs-choice'}
  <div class="notice" data-intent="warning">
    <div class="notice__body">
      <div class="notice__title">These sections were recorded in different shapes</div>
      <p class="notice__text">
        Pick one frame for the whole project, or replace the files that don’t match. {fitFor(
          status.fit
        ).description}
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
            onclick={() => choose(option.width, option.height)}
          >
            Use {option.label}
          </button>
        {/each}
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

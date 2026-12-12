<!--
  Export trouble that needs reading, shown above the sections: a failed
  export, a video moved away from where it was saved, or an error from the
  last button pressed. Quiet states (out of date, not exported yet) stay in
  the header instead.
-->
<script lang="ts">
  import type { ExportStatus } from '../../../shared/api'

  interface Props {
    status: ExportStatus
    error: string | null
  }

  let { status, error }: Props = $props()

  const progress = $derived(status.progress)
  const latest = $derived(status.latest)
  const isFailed = $derived(status.failure !== null && !progress)
  const isMissing = $derived(latest !== null && !latest.fileExists && !progress)
</script>

{#if error}
  <div class="notice" data-intent="danger">
    <p class="notice__text">{error}</p>
  </div>
{/if}

{#if isFailed}
  <div class="notice" data-intent="danger">
    <div class="notice__body">
      <div class="notice__title">The last export failed</div>
      <p class="notice__text">{status.failure}</p>
    </div>
  </div>
{/if}

{#if isMissing && latest}
  <div class="notice" data-intent="warning">
    <div class="notice__body">
      <div class="notice__title">The exported video has moved</div>
      <p class="notice__text export-path">
        It is no longer at {latest.path}. It was moved or deleted outside the app.
      </p>
    </div>
  </div>
{/if}

<style>
  .export-path {
    overflow-wrap: anywhere;
  }
</style>

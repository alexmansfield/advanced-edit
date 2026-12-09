<script lang="ts">
  import Library from './screens/Library.svelte'

  type Screen = 'projects' | 'library'

  let screen: Screen = $state('projects')
</script>

<nav class="topbar">
  <button class:is-current={screen === 'projects'} onclick={() => (screen = 'projects')}>
    Projects
  </button>
  <button class:is-current={screen === 'library'} onclick={() => (screen = 'library')}>
    Library
  </button>
</nav>

<main class="screen">
  {#if screen === 'projects'}
    <h1>Projects</h1>
  {:else}
    <Library />
  {/if}
</main>

<style>
  .topbar {
    display: flex;
    gap: 16px;
    padding: 12px 24px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
  }

  .is-current {
    font-weight: 600;
  }

  .screen {
    padding: 24px;
  }

  h1 {
    font-size: 20px;
    font-weight: 600;
  }
</style>

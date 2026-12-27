<!-- The app shell: the top bar and whichever screen is showing. -->
<script lang="ts">
  import Library from './screens/Library.svelte'
  import ProjectEditor from './screens/ProjectEditor.svelte'
  import Projects from './screens/Projects.svelte'

  type Screen = { name: 'projects' } | { name: 'project'; id: number } | { name: 'library' }

  let screen: Screen = $state({ name: 'projects' })
  /** Bumped on every navigation, so clicking the current tab reloads it. */
  let visit = $state(0)

  function go(next: Screen): void {
    screen = next
    visit++
    window.scrollTo(0, 0)
  }
</script>

<header class="app__bar">
  <span class="app__brand">Advanced Edit</span>
  <nav class="app__nav" aria-label="Main">
    <a
      class="app__link"
      href="#projects"
      aria-current={screen.name !== 'library' ? 'page' : undefined}
      onclick={(event) => (event.preventDefault(), go({ name: 'projects' }))}
    >
      Projects
    </a>
    <a
      class="app__link"
      href="#library"
      aria-current={screen.name === 'library' ? 'page' : undefined}
      onclick={(event) => (event.preventDefault(), go({ name: 'library' }))}
    >
      Library
    </a>
  </nav>
</header>

<main class="app__main" class:app__main--workspace={screen.name === 'project'}>
  {#key visit}
    {#if screen.name === 'projects'}
      <Projects onOpen={(id) => go({ name: 'project', id })} />
    {:else if screen.name === 'project'}
      {#key screen.id}
        <ProjectEditor projectId={screen.id} onBack={() => go({ name: 'projects' })} />
      {/key}
    {:else}
      <Library />
    {/if}
  {/key}
</main>

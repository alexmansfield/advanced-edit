<!-- The app shell: the top bar and whichever screen is showing. -->
<script lang="ts">
  import Library from './screens/Library.svelte'
  import ProjectEditor from './screens/ProjectEditor.svelte'
  import Projects from './screens/Projects.svelte'

  type Screen = { name: 'projects' } | { name: 'project'; id: number } | { name: 'library' }

  let screen: Screen = $state({ name: 'projects' })

  function go(next: Screen): void {
    screen = next
    window.scrollTo(0, 0)
  }
</script>

<header class="app__bar">
  <span class="app__brand">Advanced Evaluations Video Editor</span>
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

<main class="app__main">
  {#if screen.name === 'projects'}
    <Projects onOpen={(id) => go({ name: 'project', id })} />
  {:else if screen.name === 'project'}
    {#key screen.id}
      <ProjectEditor projectId={screen.id} onBack={() => go({ name: 'projects' })} />
    {/key}
  {:else}
    <Library />
  {/if}
</main>

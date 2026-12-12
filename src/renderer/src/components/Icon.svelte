<!--
  A small line icon, drawn in the text colour at the text's size. Decorative:
  the button it sits in carries the label.
-->
<script lang="ts" module>
  const PATHS = {
    check: 'M20 6 9 17l-5-5',
    chevron: 'm6 9 6 6 6-6',
    close: 'M18 6 6 18M6 6l12 12',
    folder: 'M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z',
    frame: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
    more: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM7.75 11.3a.7.7 0 1 0 0 1.4.7.7 0 1 0 0-1.4zM12 11.3a.7.7 0 1 0 0 1.4.7.7 0 1 0 0-1.4zM16.25 11.3a.7.7 0 1 0 0 1.4.7.7 0 1 0 0-1.4z',
    muted: 'M11 5 6 9H2v6h4l5 4zM22 9l-6 6M16 9l6 6',
    next: 'm5 4 10 8-10 8zM19 5v14',
    pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
    pencil: 'M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z',
    play: 'M8 5v14l11-7z',
    previous: 'M19 20 9 12l10-8zM5 19V5',
    plus: 'M12 5v14M5 12h14',
    trash:
      'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6',
    sound: 'M11 5 6 9H2v6h4l5 4zM15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14',
    scissors:
      'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12'
  }

  export type IconName = keyof typeof PATHS
</script>

<script lang="ts">
  interface Props {
    name: IconName
  }

  let { name }: Props = $props()
</script>

<svg
  class="icon line-icon"
  class:line-icon--dots={name === 'grip'}
  viewBox="0 0 24 24"
  aria-hidden="true"
>
  <path d={PATHS[name]} />
</svg>

<style>
  .line-icon {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* The grip's dots are zero-length strokes, so they need a heavier pen. */
  .line-icon--dots {
    stroke-width: 3.5;
  }
</style>

<!-- A sign on a button. Its name is the title of the button. -->
<script lang="ts" module>
  const PATHS = {
    undo: 'M9 5 4 10l5 5M4 10h10a5 5 0 0 1 0 10h-3',
    redo: 'm15 5 5 5-5 5M20 10H10a5 5 0 0 0 0 10h3',
    down: 'm7 10 5 5 5-5',
    save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
    discard: 'M6 3h8l4 4v14H6zM9.5 11l5 5M14.5 11l-5 5',
    compare: 'M12 4v16M7 20h10M5 7h14M5 7l-3 7h6zM19 7l-3 7h6z',
    menu: 'M4 7h16M4 12h16M4 17h16',
    copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
    training: 'M5 19v-5M12 19V9M19 19V4',
    text: 'M5 4h14v16H5zM8 9h8M8 13h8M8 17h5',
    details: 'M4 4h8l8 8-8 8-8-8zM8 8h.01',
    versions: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
    share: 'M10 14l4-4M8 11l-3 3a3.500 3.500 0 0 0 5 5l3-3M16 13l3-3a3.500 3.500 0 0 0-5-5l-3 3',
    game: 'M12 16V4M7 9l5-5 5 5M5 14v6h14v-6',
    remove: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v5M14 11v5',
    again: 'M20 11a8 8 0 1 0-2.3 6M20 4v7h-7',
    place: 'M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.500C5 14.800 12 21 12 21zM12 7.500a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400z',
    adviser: 'M12 3l2.2 6.800L21 12l-6.800 2.200L12 21l-2.200-6.800L3 12l6.800-2.200z',
    other: 'M4 8h13l-4-4M20 16H7l4 4',
    close: 'M6 6l12 12M18 6 6 18',
  };
  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  let { name }: { name: IconName } = $props();
</script>

<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d={PATHS[name]} /></svg>

<style>
  svg {
    display: block;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>

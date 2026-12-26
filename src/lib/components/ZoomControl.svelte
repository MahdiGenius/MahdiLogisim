<script lang="ts">
  import { app, ZOOM_OPTIONS } from '../state.svelte';

  let listOpen = $state(false);
  let rootEl: HTMLDivElement | undefined = $state();

  const GRID = [0, 3, 6, 9];

  function onDocPointerDown(e: PointerEvent) {
    if (listOpen && rootEl && !rootEl.contains(e.target as Node)) listOpen = false;
  }

  $effect(() => {
    if (!listOpen) return;
    window.addEventListener('pointerdown', onDocPointerDown, true);
    return () => window.removeEventListener('pointerdown', onDocPointerDown, true);
  });

  function choose(z: number) {
    app.setZoom(z);
    listOpen = false;
  }
</script>

<div class="zoombar" bind:this={rootEl}>
  <button
    type="button"
    class="zoom-combo"
    aria-haspopup="listbox"
    aria-expanded={listOpen}
    title="Zoom factor"
    onclick={() => (listOpen = !listOpen)}
  >
    <span class="zoom-value">{app.zoomLabel}</span>
  </button>

  <div class="zoom-spinner">
    <button type="button" class="spin up" aria-label="Zoom in" title="Zoom in" onclick={() => app.zoomIn()}>
      <svg width="5" height="3" viewBox="0 0 5 3" aria-hidden="true">
        <path d="M2 0h1v1h1v1h1v1h-5v-1h1v-1h1z" fill="#000000" />
      </svg>
    </button>
    <button type="button" class="spin down" aria-label="Zoom out" title="Zoom out" onclick={() => app.zoomOut()}>
      <svg width="5" height="3" viewBox="0 0 5 3" aria-hidden="true">
        <path d="M0 0h5v1h-1v1h-1v1h-1v-1h-1v-1h-1z" fill="#000000" />
      </svg>
    </button>
  </div>

  <!-- GridIcon from Logisim's ZoomControl: 15x15 toggle at the right edge. -->
  <button
    type="button"
    class="zoom-grid"
    aria-label="Show grid"
    aria-pressed={app.showGrid}
    title="Show grid"
    onclick={() => app.toggleGrid()}
  >
    {#each GRID as gy (gy)}
      {#each GRID as gx (gx)}
        <i style:left={`${3 + gx}px`} style:top={`${5 + gy}px`} class={app.showGrid ? '' : 'off'}></i>
      {/each}
    {/each}
  </button>

  {#if listOpen}
    <div class="zoom-list" role="listbox" aria-label="Zoom options">
      {#each ZOOM_OPTIONS as z}
        <button
          type="button"
          role="option"
          aria-selected={Math.abs(app.zoom - z) < 0.5}
          class="zoom-opt {Math.abs(app.zoom - z) < 0.5 ? 'active' : ''}"
          onclick={() => choose(z)}
        >
          <span class="zoom-opt-check">{Math.abs(app.zoom - z) < 0.5 ? '✓' : ''}</span>
          <span>{z}%</span>
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .zoombar {
    flex: none;
    position: relative;
    height: 20px;
    background: #f0f0f0;
  }

  .zoom-combo {
    position: absolute;
    left: 0;
    top: 0;
    width: 231px;
    height: 20px;
    padding: 0;
    background: #f0f0f0;
    border: 1px solid #abadb3;
    box-shadow:
      inset 0 1px 0 #ffffff,
      inset 0 -2px 0 #ffffff;
    cursor: default;
    text-align: left;
    display: block;
  }

  .zoom-value {
    display: block;
    position: relative;
    top: -1px;
    margin: 0 0 0 2px;
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-size: 11px;
    font-weight: 400;
    line-height: 15px;
    color: #000000;
    white-space: nowrap;
  }

  .zoom-spinner {
    position: absolute;
    left: 214px;
    top: 3px;
    width: 15px;
    height: 15px;
    z-index: 2;
  }

  .spin {
    position: absolute;
    left: 0;
    width: 15px;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: linear-gradient(#eaeaea, #e5e5e5);
    border: 0;
    border-left: 1px solid #acacac;
    border-right: 1px solid #acacac;
    cursor: default;
  }

  .spin svg {
    display: block;
    shape-rendering: crispEdges;
  }

  .spin.up {
    top: 0;
    height: 7px;
    border-bottom: 1px solid #acacac;
    padding-bottom: 1px;
  }

  .spin.down {
    top: 7px;
    height: 8px;
    border-bottom: 1px solid #acacac;
    padding-bottom: 1px;
  }

  .spin:active {
    background: #dcdcdc;
  }

  .zoom-grid {
    position: absolute;
    left: 230px;
    top: 0;
    width: 15px;
    height: 20px;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: default;
  }

  .zoom-grid i {
    position: absolute;
    display: block;
    width: 1px;
    height: 1px;
    background: #000000;
  }

  .zoom-grid i.off {
    background: #a8a8a8;
  }

  .zoom-grid:active {
    background: #e0e0e0;
  }

  .zoom-list {
    position: absolute;
    left: 2px;
    bottom: 22px;
    min-width: 118px;
    z-index: 60;
    background: #f2f2f2;
    border: 1px solid #a0a0a0;
    box-shadow: 2px 2px 3px rgba(0, 0, 0, 0.25);
    padding: 2px 0;
  }

  .zoom-opt {
    display: flex;
    align-items: center;
    width: 100%;
    height: 22px;
    padding: 0 10px 0 0;
    border: 0;
    background: transparent;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 12px;
    color: #000000;
    text-align: left;
    cursor: default;
  }

  .zoom-opt:hover {
    background: #cce8ff;
  }

  .zoom-opt-check {
    flex: none;
    width: 22px;
    text-align: center;
    font-size: 11px;
  }
</style>

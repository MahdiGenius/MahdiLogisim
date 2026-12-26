<script lang="ts">
  import { app } from '../state.svelte';

  type Item = { icon: string; tip: string; enabled: boolean; action?: string };

  // ExplorerToolbarModel project actions: Add circuit, Move up, Move down, Remove.
  // Up/Down/Remove stay disabled until multiple circuits exist (Milestone 3).
  const items: Item[] = [
    { icon: 'projadd.gif', tip: 'Add a circuit', enabled: true, action: 'project.addCircuit' },
    { icon: 'projup.gif', tip: 'Move circuit up', enabled: false },
    { icon: 'projdown.gif', tip: 'Move circuit down', enabled: false },
    { icon: 'projdel.gif', tip: 'Remove circuit', enabled: false },
  ];
</script>

<div class="toolbox-toolbar" role="toolbar" aria-label="Project actions">
  {#each items as it}
    <button
      type="button"
      class="ttb-btn"
      title={it.tip}
      aria-label={it.tip}
      disabled={!it.enabled}
      onclick={() => it.enabled && it.action && app.notify('Adding circuits arrives with subcircuits in Milestone 3')}
    >
      <img class="px" src={`/icons/${it.icon}`} alt="" width="16" height="16" draggable="false" />
    </button>
  {/each}
</div>

<style>
  .toolbox-toolbar {
    flex: none;
    height: 21px;
    background: #f0f0f0;
    display: flex;
    align-items: flex-start;
    overflow: hidden;
  }

  .ttb-btn {
    flex: none;
    position: relative;
    width: 20px;
    height: 21px;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: default;
  }

  .ttb-btn img {
    position: absolute;
    left: 2px;
    top: 2px;
    width: 16px;
    height: 16px;
    display: block;
  }

  .ttb-btn:disabled img {
    opacity: 0.3;
  }

  .ttb-btn:not(:disabled):active {
    background: #e0e0e0;
  }
</style>

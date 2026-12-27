<script lang="ts">
  import { app } from '../state.svelte';
  import { runAction } from '../actions';
  import ExplorerTree from './ExplorerTree.svelte';
  import SimTree from './SimTree.svelte';
  import AttributesPane from './AttributesPane.svelte';

  let tab = $state<'explorer' | 'attributes'>(app.mobileDrawerTab);

  // Close the drawer after picking a tool, switching circuits, or selecting a
  // component (e.g. from the simulation tree), so the canvas is visible again.
  let lastTool = app.selectedTool;
  let lastCircuit = app.currentCircuitName;
  let lastSelComps = app.selComponents.join('|');
  let lastSelWires = app.selWires.join('|');

  $effect(() => {
    const open = app.mobileDrawerOpen;
    const tool = app.selectedTool;
    const circuit = app.currentCircuitName;
    const selComps = app.selComponents.join('|');
    const selWires = app.selWires.join('|');
    if (!open) {
      lastTool = tool;
      lastCircuit = circuit;
      lastSelComps = selComps;
      lastSelWires = selWires;
      return;
    }
    if (
      tool !== lastTool ||
      circuit !== lastCircuit ||
      selComps !== lastSelComps ||
      selWires !== lastSelWires
    ) {
      app.mobileDrawerOpen = false;
    }
    lastTool = tool;
    lastCircuit = circuit;
    lastSelComps = selComps;
    lastSelWires = selWires;
  });

  function close() {
    app.mobileDrawerOpen = false;
  }

  function setTab(next: 'explorer' | 'attributes') {
    tab = next;
    app.mobileDrawerTab = next;
  }
</script>

<div
  class="d-backdrop"
  role="presentation"
  onpointerdown={(e) => {
    if (e.target === e.currentTarget) close();
  }}
>
  <div class="drawer" role="dialog" aria-modal="true" aria-label="Explorer and attributes">
    <header class="d-head">
      <div class="d-tabs" role="tablist" aria-label="Panels">
        <button
          type="button"
          role="tab"
          class="d-tab {tab === 'explorer' ? 'active' : ''}"
          aria-selected={tab === 'explorer'}
          onclick={() => setTab('explorer')}
        >
          Explorer
        </button>
        <button
          type="button"
          role="tab"
          class="d-tab {tab === 'attributes' ? 'active' : ''}"
          aria-selected={tab === 'attributes'}
          onclick={() => setTab('attributes')}
        >
          Attributes
        </button>
      </div>
      <button type="button" class="d-close" aria-label="Close panel" onclick={close}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M1 1l12 12M13 1L1 13" stroke="currentColor" stroke-width="1.6" />
        </svg>
      </button>
    </header>

    {#if tab === 'explorer'}
      <div class="d-tools" role="toolbar" aria-label="Explorer actions">
        <div class="d-group">
          <button
            type="button"
            class="d-tbtn {app.explorerView === 'toolbox' ? 'selected' : ''}"
            aria-label="Explorer: project toolbox"
            aria-pressed={app.explorerView === 'toolbox'}
            onclick={() => runAction(app, 'project.viewToolbox')}
          >
            <img class="px" src="/icons/projtool.gif" alt="" width="16" height="16" />
          </button>
          <button
            type="button"
            class="d-tbtn {app.explorerView === 'simulation' ? 'selected' : ''}"
            aria-label="Explorer: simulation hierarchy"
            aria-pressed={app.explorerView === 'simulation'}
            onclick={() => runAction(app, 'project.viewSimulation')}
          >
            <img class="px" src="/icons/projsim.gif" alt="" width="16" height="16" />
          </button>
        </div>
        <div class="d-group">
          <button
            type="button"
            class="d-tbtn"
            aria-label="Add a circuit"
            onclick={() => runAction(app, 'project.addCircuit')}
          >
            <img class="px" src="/icons/projadd.gif" alt="" width="16" height="16" />
          </button>
          <button type="button" class="d-tbtn" aria-label="Move circuit up" disabled>
            <img class="px dim" src="/icons/projup.gif" alt="" width="16" height="16" />
          </button>
          <button type="button" class="d-tbtn" aria-label="Move circuit down" disabled>
            <img class="px dim" src="/icons/projdown.gif" alt="" width="16" height="16" />
          </button>
          <button type="button" class="d-tbtn" aria-label="Remove circuit" disabled>
            <img class="px dim" src="/icons/projdel.gif" alt="" width="16" height="16" />
          </button>
        </div>
      </div>
      <div class="d-tree">
        {#if app.explorerView === 'toolbox'}
          <ExplorerTree scale={2} />
        {:else}
          <SimTree scale={2} />
        {/if}
      </div>
    {:else}
      <div class="d-attrs">
        <AttributesPane embedded />
      </div>
    {/if}
  </div>
</div>

<style>
  .d-backdrop {
    position: fixed;
    inset: 0;
    z-index: 700;
    background: rgba(0, 0, 0, 0.35);
    display: flex;
    justify-content: flex-start;
  }

  .drawer {
    width: min(92vw, 360px);
    height: 100%;
    background: #f0f0f0;
    border-right: 1px solid #828790;
    box-shadow: 3px 0 12px rgba(0, 0, 0, 0.25);
    display: flex;
    flex-direction: column;
    padding-top: env(safe-area-inset-top);
  }

  .d-head {
    flex: none;
    height: 46px;
    background: #ffffff;
    border-bottom: 1px solid #a0a0a0;
    display: flex;
    align-items: stretch;
  }

  .d-tabs {
    flex: 1;
    display: flex;
    align-items: stretch;
    padding-left: 4px;
  }

  .d-tab {
    padding: 0 14px;
    border: 0;
    border-bottom: 3px solid transparent;
    background: transparent;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 13px;
    font-weight: 600;
    color: #666666;
  }

  .d-tab.active {
    color: #111111;
    border-bottom-color: #0078d7;
  }

  .d-close {
    flex: none;
    width: 46px;
    padding: 0;
    border: 0;
    background: transparent;
    color: #555555;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .d-close:active {
    background: #e0e0e0;
  }

  .d-tools {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    height: 46px;
    padding: 0 6px;
    background: #f0f0f0;
    border-bottom: 1px solid #828790;
  }

  .d-group {
    display: flex;
    gap: 2px;
  }

  .d-tbtn {
    position: relative;
    width: 40px;
    height: 38px;
    padding: 0;
    border: 0;
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .d-tbtn img {
    display: block;
    width: 24px;
    height: 24px;
  }

  .d-tbtn img.dim {
    opacity: 0.4;
  }

  .d-tbtn.selected::after {
    content: '';
    position: absolute;
    inset: 4px;
    border: 2px solid #000000;
    pointer-events: none;
  }

  .d-tbtn:active:not(:disabled) {
    background: #e0e0e0;
  }

  .d-tree {
    flex: 1;
    min-height: 0;
    position: relative;
    background: #ffffff;
    border-left: 1px solid #828790;
    overflow: hidden;
  }

  .d-attrs {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: #f0f0f0;
    overflow: auto;
  }
</style>

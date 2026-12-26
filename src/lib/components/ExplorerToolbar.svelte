<script lang="ts">
  import { app } from '../state.svelte';
  import { runAction } from '../actions';
</script>

<!-- ExplorerToolbarModel: [Toolbox, Simulation] | [Layout, Appearance] -->
<div class="explorer-toolbar" role="toolbar" aria-label="Explorer views">
  <button
    type="button"
    class="xtb-btn {app.explorerView === 'toolbox' ? 'selected' : ''}"
    title="Show project circuits and libraries in explorer pane"
    aria-label="Show project circuits and libraries in explorer pane"
    aria-pressed={app.explorerView === 'toolbox'}
    onclick={() => runAction(app, 'project.viewToolbox')}
  >
    <img
      class="px {app.explorerView === 'toolbox' ? 'dim' : ''}"
      src="/icons/projtool.gif"
      alt=""
      width="16"
      height="16"
      draggable="false"
    />
  </button>
  <button
    type="button"
    class="xtb-btn {app.explorerView === 'simulation' ? 'selected' : ''}"
    title="Show simulation hierarchy in explorer pane"
    aria-label="Show simulation hierarchy in explorer pane"
    aria-pressed={app.explorerView === 'simulation'}
    onclick={() => runAction(app, 'project.viewSimulation')}
  >
    <img class="px" src="/icons/projsim.gif" alt="" width="16" height="16" draggable="false" />
  </button>
  <span class="xtb-sep" aria-hidden="true"></span>
  <button
    type="button"
    class="xtb-btn {app.editorView === 'layout' ? 'selected' : ''}"
    title="Edit viewed circuit's layout"
    aria-label="Edit viewed circuit's layout"
    aria-pressed={app.editorView === 'layout'}
    onclick={() => runAction(app, 'project.editLayout')}
  >
    <img class="px" src="/icons/projlayo.gif" alt="" width="16" height="16" draggable="false" />
  </button>
  <button
    type="button"
    class="xtb-btn {app.editorView === 'appearance' ? 'selected' : ''}"
    title="Edit viewed circuit's subcircuit appearance"
    aria-label="Edit viewed circuit's subcircuit appearance"
    aria-pressed={app.editorView === 'appearance'}
    onclick={() => runAction(app, 'project.editAppearance')}
  >
    <img class="px" src="/icons/projapp.gif" alt="" width="16" height="16" draggable="false" />
  </button>
</div>

<style>
  .explorer-toolbar {
    flex: none;
    height: 22px;
    background: #f0f0f0;
    display: flex;
    align-items: flex-start;
    overflow: hidden;
  }

  .xtb-btn {
    flex: none;
    position: relative;
    width: 20px;
    height: 22px;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: default;
  }

  .xtb-btn img {
    position: absolute;
    left: 2px;
    top: 2px;
    width: 16px;
    height: 16px;
    display: block;
  }

  .xtb-btn img.dim {
    opacity: 0.3;
  }

  .xtb-btn.selected::after {
    content: '';
    position: absolute;
    left: 1px;
    top: 0;
    width: 18px;
    height: 20px;
    border: 2px solid #000;
    pointer-events: none;
  }

  .xtb-sep {
    flex: none;
    position: relative;
    width: 8px;
    height: 22px;
  }

  .xtb-sep::after {
    content: '';
    position: absolute;
    left: 5px;
    top: 3px;
    width: 2px;
    height: 14px;
    background: #808080;
  }
</style>

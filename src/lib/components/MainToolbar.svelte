<script lang="ts">
  import { app, type ToolId } from '../state.svelte';

  let { variant = 'desktop' }: { variant?: 'desktop' | 'mobile' } = $props();

  type TBItem = { kind: 'tool'; tool: ToolId; icon: string; tip: string } | { kind: 'sep' };

  // Default project toolbar (resources/logisim/default.templ):
  // Poke Tool, Edit Tool, Text Tool | Pin (in), Pin (out), NOT Gate, AND Gate, OR Gate
  const items: TBItem[] = [
    { kind: 'tool', tool: 'poke', icon: 'poke.gif', tip: 'Poke Tool — change values within circuit (Ctrl-1)' },
    { kind: 'tool', tool: 'edit', icon: 'select.gif', tip: 'Edit Tool — edit selection and add wires (Ctrl-2)' },
    { kind: 'tool', tool: 'text', icon: 'text.gif', tip: 'Text Tool — edit text in circuit (Ctrl-3)' },
    { kind: 'sep' },
    { kind: 'tool', tool: 'pin-in', icon: 'pinInput.gif', tip: 'Pin — input pin (Ctrl-4)' },
    { kind: 'tool', tool: 'pin-out', icon: 'pinOutputReversed.gif', tip: 'Pin — output pin (Ctrl-5)' },
    { kind: 'tool', tool: 'not', icon: 'notGate.gif', tip: 'NOT Gate (Ctrl-6)' },
    { kind: 'tool', tool: 'and', icon: 'andGate.gif', tip: 'AND Gate (Ctrl-7)' },
    { kind: 'tool', tool: 'or', icon: 'orGate.gif', tip: 'OR Gate (Ctrl-8)' },
  ];
</script>

<div class="main-toolbar {variant}" role="toolbar" aria-label="Project tools">
  {#each items as it}
    {#if it.kind === 'sep'}
      <span class="tb-sep" aria-hidden="true"></span>
    {:else}
      <button
        type="button"
        class="tb-btn {app.selectedTool === it.tool ? 'selected' : ''}"
        title={it.tip}
        aria-label={it.tip}
        aria-pressed={app.selectedTool === it.tool}
        onclick={() => app.selectTool(it.tool)}
      >
        <img class="px" src={`/icons/${it.icon}`} alt="" width="16" height="16" draggable="false" />
      </button>
    {/if}
  {/each}
</div>

<style>
  .main-toolbar {
    flex: none;
    background: #f0f0f0;
    border-bottom: 1px solid #828790;
    display: flex;
    align-items: flex-start;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
  }

  .main-toolbar::-webkit-scrollbar {
    display: none;
  }

  .main-toolbar.desktop {
    height: 29px;
  }

  .tb-btn {
    flex: none;
    position: relative;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: default;
  }

  .tb-btn img {
    position: absolute;
    display: block;
  }

  .main-toolbar.desktop .tb-btn {
    width: 28px;
    height: 28px;
  }

  .main-toolbar.desktop .tb-btn img {
    left: 6px;
    top: 6px;
    width: 16px;
    height: 16px;
  }

  .main-toolbar.desktop .tb-btn.selected::after {
    content: '';
    position: absolute;
    inset: 1px;
    border: 2px solid #000;
    pointer-events: none;
  }

  .main-toolbar.desktop .tb-btn:active:not(.selected) {
    background: #e0e0e0;
  }

  .main-toolbar.desktop .tb-sep {
    flex: none;
    position: relative;
    width: 8px;
    height: 28px;
  }

  .main-toolbar.desktop .tb-sep::after {
    content: '';
    position: absolute;
    left: 5px;
    top: 4px;
    width: 2px;
    height: 20px;
    background: #808080;
  }

  /* Mobile: the same order and identity with touch-sized targets. */
  .main-toolbar.mobile {
    height: 48px;
    align-items: center;
    border-bottom: 1px solid #a0a0a0;
    padding: 0 2px;
  }

  .main-toolbar.mobile .tb-btn {
    width: 44px;
    height: 44px;
  }

  .main-toolbar.mobile .tb-btn img {
    left: 8px;
    top: 8px;
    width: 28px;
    height: 28px;
  }

  .main-toolbar.mobile .tb-btn.selected::after {
    content: '';
    position: absolute;
    inset: 2px;
    border: 2px solid #000;
    border-radius: 2px;
    pointer-events: none;
  }

  .main-toolbar.mobile .tb-btn:active {
    background: #dcdcdc;
  }

  .main-toolbar.mobile .tb-sep {
    flex: none;
    position: relative;
    width: 10px;
    height: 48px;
  }

  .main-toolbar.mobile .tb-sep::after {
    content: '';
    position: absolute;
    left: 4px;
    top: 12px;
    width: 2px;
    height: 24px;
    background: #808080;
  }
</style>

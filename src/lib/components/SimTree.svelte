<script lang="ts">
  import { app } from '../state.svelte';
  import { attrStr } from '../sim/library';

  let { scale = 1 }: { scale?: number } = $props();

  type Row = {
    key: string;
    depth: number;
    icon?: 'project' | 'circuit';
    label: string;
    value?: string;
    compId?: string;
  };

  const rows = $derived.by((): Row[] => {
    const res = app.simResult;
    const out: Row[] = [
      { key: 'root', depth: 0, icon: 'project', label: app.projectLabel },
      { key: 'circuit', depth: 1, icon: 'circuit', label: app.currentCircuitName },
    ];
    if (res) {
      for (const ct of res.topo.comps) {
        const lab = attrStr(ct.comp.attrs, 'label', '');
        const val = app.simDisplayFor(ct.comp);
        out.push({
          key: `comp:${ct.comp.id}`,
          depth: 2,
          label: lab ? `${ct.comp.name} — ${lab}` : ct.comp.name,
          value: val === null ? undefined : val,
          compId: ct.comp.id,
        });
      }
    }
    return out;
  });

  const s = $derived(scale);
  const rowH = $derived(18 * s);

  function clickRow(row: Row) {
    if (row.compId) app.setSelection([row.compId], []);
  }

  function onRowKey(e: KeyboardEvent, row: Row) {
    if (!row.compId) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      clickRow(row);
    }
  }
</script>

<div class="sim-scroll">
  <div class="sim-tree" role="tree" aria-label="Simulation hierarchy">
    {#each rows as row (row.key)}
      <div
        class="sim-row {row.compId ? 'selectable' : ''}"
        role="treeitem"
        aria-selected="false"
        tabindex={row.compId ? 0 : -1}
        style:height={`${rowH}px`}
        style:padding-left={`${(6 + row.depth * 16) * s}px`}
        onclick={() => clickRow(row)}
        onkeydown={(e) => onRowKey(e, row)}
      >
        {#if row.icon === 'project'}
          <img
            class="px sim-ic"
            src="/img/tree-closed.png"
            alt=""
            width={16 * s}
            height={16 * s}
            draggable="false"
          />
        {:else if row.icon === 'circuit'}
          <img
            class="px sim-ic20"
            src="/img/subcirc-current20.png"
            alt=""
            width={20 * s}
            height={20 * s}
            draggable="false"
          />
        {:else}
          <span class="sim-dot" aria-hidden="true"></span>
        {/if}
        <span class="sim-label" style:font-size={`${11 * s}px`}>{row.label}</span>
        {#if row.value !== undefined}
          <span class="sim-val" style:font-size={`${11 * s}px`}>{row.value}</span>
        {/if}
      </div>
    {/each}
  </div>
</div>

<style>
  .sim-scroll {
    position: absolute;
    inset: 0;
    overflow: auto;
    background: #ffffff;
  }

  .sim-tree {
    min-width: 100%;
    padding: 2px 0;
  }

  .sim-row {
    display: flex;
    align-items: center;
    white-space: nowrap;
    padding-right: 6px;
    cursor: default;
    box-sizing: border-box;
  }

  .sim-row.selectable:active {
    background: #cce8ff;
  }

  .sim-ic {
    flex: none;
    display: block;
  }

  .sim-ic20 {
    flex: none;
    display: block;
    margin: 0 -2px;
  }

  .sim-dot {
    flex: none;
    width: 4px;
    height: 4px;
    margin: 0 6px 0 4px;
    border-radius: 50%;
    background: #808080;
  }

  .sim-label {
    flex: none;
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    color: #111111;
  }

  .sim-val {
    flex: none;
    margin-left: 8px;
    font-family: Consolas, 'Courier New', monospace;
    color: #003c8f;
  }
</style>

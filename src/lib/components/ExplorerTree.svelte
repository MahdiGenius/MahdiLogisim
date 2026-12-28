<script lang="ts">
  import { app, type TreeSelection } from '../state.svelte';
  import { LIBRARIES } from '../libraries';

  /** scale = 1 matches Logisim's 16px JTree rows; mobile drawers use 2 for touch targets. */
  let { scale = 1 }: { scale?: number } = $props();

  type Row =
    | { kind: 'root'; key: string; label: string }
    | { kind: 'circuit'; key: string; label: string; name: string }
    | { kind: 'library'; key: string; label: string; libId: string; expanded: boolean }
    | { kind: 'tool'; key: string; label: string; libId: string; icon: string; tip?: string };

  const rows = $derived.by(() => {
    const out: Row[] = [{ kind: 'root', key: 'root', label: app.projectLabel }];
    for (const c of app.circuits) {
      out.push({ kind: 'circuit', key: `circuit:${c.name}`, label: c.name, name: c.name });
    }
    for (const lib of LIBRARIES) {
      const expanded = !!app.expanded[`lib:${lib.id}`];
      out.push({ kind: 'library', key: `lib:${lib.id}`, label: lib.name, libId: lib.id, expanded });
      if (expanded) {
        for (const t of lib.tools) {
          out.push({
            kind: 'tool',
            key: `tool:${lib.id}:${t.name}`,
            label: t.name,
            libId: lib.id,
            icon: t.icon,
            tip: t.tip,
          });
        }
      }
    }
    return out;
  });

  const s = $derived(scale);
  const rowH = $derived(16 * s);

  // Vertical hash line runs from the first child row down to the centre of the last row.
  const vline = $derived.by(() => {
    const n = rows.length;
    if (n < 2) return null;
    const top = 16 * s;
    const lastCenter = (n - 1) * 16 * s + 8 * s;
    return {
      top,
      left: 8 * s,
      height: Math.max(1, lastCenter - top + 1),
      step: 2 * s,
    };
  });

  function isSelected(row: Row): boolean {
    const sel = app.selection;
    if (!sel) return false;
    switch (row.kind) {
      case 'root':
        return sel.kind === 'project';
      case 'circuit':
        return sel.kind === 'circuit' && sel.name === row.name;
      case 'library':
        return sel.kind === 'library' && sel.id === row.libId;
      case 'tool':
        return sel.kind === 'tool' && sel.library === row.libId && sel.name === row.label;
    }
  }

  function select(row: Row) {
    let sel: TreeSelection;
    if (row.kind === 'root') sel = { kind: 'project' };
    else if (row.kind === 'circuit') sel = { kind: 'circuit', name: row.name };
    else if (row.kind === 'library') sel = { kind: 'library', id: row.libId };
    else sel = { kind: 'tool', library: row.libId, name: row.label };
    app.selectNode(sel);
  }

  function toggleLibrary(libId: string) {
    app.toggleExpanded(`lib:${libId}`);
  }

  function onRowKey(e: KeyboardEvent, row: Row) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      select(row);
    } else if (e.key === 'ArrowRight' && row.kind === 'library' && !row.expanded) {
      e.preventDefault();
      toggleLibrary(row.libId);
    } else if (e.key === 'ArrowLeft' && row.kind === 'library' && row.expanded) {
      e.preventDefault();
      toggleLibrary(row.libId);
    }
  }
</script>

<div class="tree-scroll">
  <div
    class="tree-canvas"
    role="tree"
    aria-label="Project explorer"
    style:height={`${rows.length * rowH}px`}
  >
    {#if vline}
      <span
        class="vline"
        aria-hidden="true"
        style:left={`${vline.left}px`}
        style:top={`${vline.top}px`}
        style:height={`${vline.height}px`}
        style:background-image={`repeating-linear-gradient(to bottom, #808080 0, #808080 ${s}px, transparent ${s}px, transparent ${vline.step}px)`}
      ></span>
    {/if}

    {#each rows as row, i (row.key)}
      <div
        class="trow {isSelected(row) ? 'selected' : ''}"
        role="treeitem"
        aria-selected={isSelected(row)}
        aria-expanded={row.kind === 'library' ? row.expanded : undefined}
        tabindex="0"
        style:top={`${i * rowH}px`}
        style:height={`${rowH}px`}
        onclick={() => select(row)}
        onkeydown={(e) => onRowKey(e, row)}
        ondblclick={() => row.kind === 'library' && toggleLibrary(row.libId)}
      >
        {#if i > 0}
          <span
            class="hline"
            aria-hidden="true"
            style:left={`${8 * s}px`}
            style:top={`${8 * s}px`}
            style:width={`${10 * s}px`}
            style:height={`${s}px`}
            style:background-image={`repeating-linear-gradient(to right, #808080 0, #808080 ${s}px, transparent ${s}px, transparent ${2 * s}px)`}
          ></span>
        {/if}

        {#if row.kind === 'library'}
          <button
            type="button"
            class="thandle"
            title={row.expanded ? `Collapse ${row.label}` : `Expand ${row.label}`}
            aria-label={row.expanded ? `Collapse ${row.label}` : `Expand ${row.label}`}
            style:left={`${4 * s}px`}
            style:top={`${4 * s}px`}
            style:width={`${9 * s}px`}
            style:height={`${9 * s}px`}
            onclick={(e) => {
              e.stopPropagation();
              toggleLibrary(row.libId);
            }}
          >
            <img
              class="px"
              src={row.expanded ? '/img/tree-expanded.png' : '/img/tree-collapsed.png'}
              alt=""
              width={9 * s}
              height={9 * s}
              draggable="false"
            />
          </button>
        {/if}

        <div
          class="tcell"
          style:left={`${(row.kind === 'root' ? 0 : 19) * s}px`}
          style:height={`${rowH}px`}
          title={row.kind === 'tool' ? row.tip : undefined}
        >
          {#if row.kind === 'root'}
            <img
              class="px ticon16"
              src="/img/tree-closed.png"
              alt=""
              width={16 * s}
              height={16 * s}
              draggable="false"
            />
          {:else if row.kind === 'circuit'}
            <span class="ticonbox" style:width={`${20 * s}px`} style:height={`${rowH}px`}>
              <img
                class="px ticon20"
                src="/img/subcirc-current20.png"
                alt=""
                width={20 * s}
                height={20 * s}
                style:top={`${-2 * s}px`}
                draggable="false"
              />
            </span>
          {:else if row.kind === 'library'}
            <img
              class="px ticon16"
              src={row.expanded ? '/img/tree-open.png' : '/img/tree-closed.png'}
              alt=""
              width={16 * s}
              height={16 * s}
              draggable="false"
            />
          {:else}
            <span class="ticonbox" style:width={`${20 * s}px`} style:height={`${rowH}px`}>
              <img
                class="px ticon16 toolicon"
                src={`/icons/${row.icon}`}
                alt=""
                width={16 * s}
                height={16 * s}
                style:top={`${-2 * s}px`}
                draggable="false"
              />
            </span>
          {/if}
          <span class="tlabel" style:font-size={`${11 * s}px`}>{row.label}</span>
        </div>
        {#if row.kind === 'circuit' && row.name !== app.currentCircuitName}
          <button
            type="button"
            class="place-btn {app.pendingSubcircuit === row.name ? 'pending' : ''}"
            title={`Place "${row.label}" as a subcircuit`}
            aria-label={`Place ${row.label} as subcircuit`}
            style:top={`${2 * s}px`}
            style:height={`${12 * s}px`}
            style:width={`${18 * s}px`}
            style:font-size={`${11 * s}px`}
            onclick={(e) => {
              e.stopPropagation();
              app.pendingSubcircuit = row.name;
              app.selectTool('edit');
              app.notify(`Click in the canvas to place "${row.label}"`);
            }}
          >＋</button>
        {/if}
      </div>
    {/each}
  </div>
</div>

<style>
  .tree-scroll {
    position: absolute;
    inset: 0;
    overflow: auto;
    background: #ffffff;
  }

  .tree-canvas {
    position: relative;
    min-width: 100%;
    background: #ffffff;
  }

  .vline,
  .hline {
    position: absolute;
    display: block;
    pointer-events: none;
  }

  .vline {
    width: 1px;
  }

  .trow {
    position: absolute;
    left: 0;
    right: 0;
    min-width: max-content;
    cursor: default;
    outline: none;
  }

  .place-btn {
    position: absolute;
    right: 4px;
    padding: 0;
    border: 1px solid #a0a0a0;
    background: #f0f0f0;
    color: #000000;
    line-height: 1;
    cursor: default;
    z-index: 2;
  }

  .place-btn:hover {
    background: #91c9f7;
  }

  .place-btn.pending {
    background: #0078d7;
    color: #ffffff;
    border-color: #000000;
  }

  .trow:focus-visible .tcell {
    outline: 1px dotted #000;
    outline-offset: -1px;
  }

  .thandle {
    position: absolute;
    z-index: 2;
    display: block;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: default;
  }

  .thandle img {
    display: block;
    width: 100%;
    height: 100%;
  }

  .tcell {
    position: absolute;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    white-space: nowrap;
    padding-right: 3px;
  }

  .trow.selected .tcell {
    background: #0078d7;
    color: #ffffff;
  }

  .ticon16 {
    flex: none;
    display: block;
  }

  .ticonbox {
    flex: none;
    position: relative;
    display: block;
  }

  .ticon20 {
    position: absolute;
    left: 0;
    display: block;
  }

  .toolicon {
    position: absolute;
    left: 0;
  }

  .tlabel {
    flex: none;
    position: relative;
    top: -1px;
    margin-left: 3px;
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-weight: 400;
    line-height: normal;
    letter-spacing: 0;
  }
</style>

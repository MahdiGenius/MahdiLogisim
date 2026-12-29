<script lang="ts">
  import { app } from '../state.svelte';
  import { attrsOf, getCompDefOf, validateFontInput, type AttrDef } from '../sim/library';
  import { maskForWidth, type ComponentData } from '../sim/model';

  let { embedded = false }: { embedded?: boolean } = $props();

  const DIR_OPTIONS = [
    { value: 'east', label: 'East' },
    { value: 'west', label: 'West' },
    { value: 'north', label: 'North' },
    { value: 'south', label: 'South' },
  ];
  const IO_LOC_OPTIONS = [
    { value: 'center', label: 'Center' },
    { value: 'north', label: 'North' },
    { value: 'south', label: 'South' },
    { value: 'east', label: 'East' },
    { value: 'west', label: 'West' },
  ];

  const selComp = $derived.by((): ComponentData | null => {
    if (app.selComponents.length !== 1 || app.selWires.length !== 0) return null;
    const id = app.selComponents[0];
    return app.currentCircuit.comps.find((c) => c.id === id) ?? null;
  });

  const selWire = $derived.by(() => {
    if (app.selWires.length !== 1 || app.selComponents.length !== 0) return null;
    const id = app.selWires[0];
    return app.currentCircuit.wires.find((w) => w.id === id) ?? null;
  });

  const multiSelection = $derived(
    app.selComponents.length > 1 ||
      app.selWires.length > 1 ||
      (app.selComponents.length > 0 && app.selWires.length > 0),
  );

  const attrDefs = $derived(selComp ? attrsOf(selComp) : []);

  const header = $derived.by(() => {
    if (multiSelection) return 'Multiple Selection';
    if (selComp) return selComp.name;
    if (selWire) return 'Wire';
    const sel = app.selection;
    if (sel?.kind === 'project') return 'Project';
    if (sel?.kind === 'library') return 'Library';
    if (sel?.kind === 'tool') return sel.name;
    if (sel?.kind === 'circuit') return `Circuit: ${sel.name}`;
    return `Circuit: ${app.currentCircuitName}`;
  });

  const showCircuitAttrs = $derived(
    !multiSelection && !selComp && !selWire && app.selection?.kind !== 'project' && app.selection?.kind !== 'library' && app.selection?.kind !== 'tool',
  );
  const showProjectAttrs = $derived(!multiSelection && !selComp && !selWire && app.selection?.kind === 'project');

  const clabel = $derived(app.circuitAttr('clabel', ''));
  const clabelup = $derived(app.circuitAttr('clabelup', 'east') || 'east');
  const clabelfont = $derived(app.circuitAttr('clabelfont', 'SansSerif plain 12') || 'SansSerif plain 12');

  function currentValue(comp: ComponentData, def: AttrDef): string {
    const v = comp.attrs[def.name];
    if (v === undefined || v === null) {
      return def.kind === 'option' || def.kind === 'direction' || def.kind === 'iolabelloc'
        ? String(def.default)
        : def.kind === 'hexint'
          ? hexValue(Number(def.default) || 0, Number(comp.attrs.width ?? 32))
          : def.kind === 'bitout'
            ? bitOutSelectValue(
                typeof def.default === 'number' ? def.default : 0,
              )
            : String(def.default);
    }
    if (def.kind === 'hexint') return hexValue(Number(v) || 0, Number(comp.attrs.width ?? 32));
    if (def.kind === 'bitout') return bitOutSelectValue(typeof v === 'number' ? v : Number(v) || 0);
    return String(v);
  }

  /** Splitter bit routing: stored 0 = none, k>=1 = end k (displayed k-1). */
  function bitOutSelectValue(stored: number): string {
    return stored <= 0 ? 'none' : String(stored - 1);
  }

  function hexValue(value: number, width: number): string {
    const bits = Math.max(1, Math.min(32, Math.round(width) || 1));
    const unsigned = (value & maskForWidth(bits)) >>> 0;
    const digits = Math.max(1, Math.ceil(bits / 4));
    return '0x' + unsigned.toString(16).toUpperCase().padStart(digits, '0').replace(/^0+(?=.)/, '');
  }

  function boolValue(comp: ComponentData, def: AttrDef): boolean {
    const v = comp.attrs[def.name];
    if (typeof v === 'boolean') return v;
    if (typeof v === 'string') return v === 'true';
    if (typeof v === 'number') return v !== 0;
    return Boolean(def.default);
  }

  function optionsFor(comp: ComponentData, def: AttrDef): { value: string; label: string }[] {
    if (def.kind === 'direction') {
      const cd = getCompDefOf(comp);
      if (cd && (cd.kind === 'led' || cd.kind === 'button') && def.name === 'labelloc') return IO_LOC_OPTIONS;
      return DIR_OPTIONS;
    }
    if (def.kind === 'iolabelloc') return IO_LOC_OPTIONS;
    return def.options ?? [];
  }

  function onSelectChange(comp: ComponentData, def: AttrDef, e: Event) {
    const value = (e.currentTarget as HTMLSelectElement).value;
    if (def.kind === 'bitout') {
      app.changeAttr(comp.id, def.name, value === 'none' ? 0 : Number(value) + 1);
      return;
    }
    app.changeAttr(comp.id, def.name, value);
  }

  function onCheckChange(comp: ComponentData, def: AttrDef, e: Event) {
    const checked = (e.currentTarget as HTMLInputElement).checked;
    app.changeAttr(comp.id, def.name, checked);
  }

  /** Bounded integer attributes render as a dropdown (like Logisim), when the range is small. */
  function boundedRange(def: AttrDef): number[] | null {
    if (def.min === undefined || def.max === undefined) return null;
    if (def.max - def.min + 1 > 32) return null;
    const out: number[] = [];
    for (let n = def.min; n <= def.max; n++) out.push(n);
    return out;
  }

  function onTextChange(comp: ComponentData, def: AttrDef, e: Event) {
    const el = e.currentTarget as HTMLInputElement & HTMLTextAreaElement;
    const raw = el.value;
    if (def.kind === 'font') {
      const ok = validateFontInput(raw);
      if (!ok) {
        app.notify(`Invalid font "${raw}" — expected e.g. "SansSerif plain 12"`);
        el.value = currentValue(comp, def);
        return;
      }
      app.changeAttr(comp.id, def.name, ok);
      return;
    }
    if (def.kind === 'hexint') {
      if (!app.changeAttr(comp.id, def.name, raw)) {
        el.value = currentValue(comp, def);
      } else {
        // Width may change on constant edits; re-sync display.
        const latest = app.currentCircuit.comps.find((c) => c.id === comp.id) ?? comp;
        el.value = currentValue(latest, def);
      }
      return;
    }
    if (def.kind === 'int' || def.kind === 'bitwidth') {
      const n = Number(raw);
      if (!Number.isFinite(n) || raw.trim() === '') {
        el.value = currentValue(comp, def);
        return;
      }
      app.changeAttr(comp.id, def.name, n);
      const latest = app.currentCircuit.comps.find((c) => c.id === comp.id) ?? comp;
      el.value = currentValue(latest, def);
      return;
    }
    app.changeAttr(comp.id, def.name, raw);
  }

  function onColorChange(comp: ComponentData, def: AttrDef, e: Event) {
    const value = (e.currentTarget as HTMLInputElement).value;
    app.changeAttr(comp.id, def.name, value);
  }

  function onCircuitLabelChange(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    app.changeCircuitAttr('clabel', el.value);
  }

  function onCircuitFacingChange(e: Event) {
    const value = (e.currentTarget as HTMLSelectElement).value;
    app.changeCircuitAttr('clabelup', value);
  }

  function onCircuitFontChange(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const ok = validateFontInput(el.value);
    if (!ok) {
      app.notify(`Invalid font "${el.value}" — expected e.g. "SansSerif plain 12"`);
      el.value = clabelfont;
      return;
    }
    app.changeCircuitAttr('clabelfont', ok);
  }

  function colorValue(comp: ComponentData, def: AttrDef): string {
    const v = comp.attrs[def.name];
    const s = typeof v === 'string' ? v : String(def.default);
    return /^#[0-9a-fA-F]{6}/.test(s) ? s.slice(0, 7).toLowerCase() : '#000000';
  }
</script>

<div class="attr-pane {embedded ? 'embedded' : ''}" role="region" aria-label="Attributes">
  <div class="attr-header">{header}</div>

  {#if selComp}
    <table class="attr-table">
      <tbody>
        {#each attrDefs as def (def.name)}
          <tr>
            <th scope="row" title={def.label}>{def.label}</th>
            <td>
              {#if def.kind === 'bool'}
                <input
                  class="cell-check"
                  type="checkbox"
                  aria-label={def.label}
                  checked={boolValue(selComp, def)}
                  onchange={(e) => onCheckChange(selComp, def, e)}
                />
              {:else if def.kind === 'direction' || def.kind === 'iolabelloc' || def.kind === 'option' || def.kind === 'bitout'}
                <select
                  class="cell-select"
                  aria-label={def.label}
                  value={def.kind === 'bitout' ? currentValue(selComp, def) : String(selComp.attrs[def.name] ?? def.default)}
                  onchange={(e) => onSelectChange(selComp, def, e)}
                >
                  {#each optionsFor(selComp, def) as opt (opt.value)}
                    <option value={opt.value}>{opt.label}</option>
                  {/each}
                </select>
              {:else if def.kind === 'color'}
                <input
                  class="cell-color"
                  type="color"
                  aria-label={def.label}
                  value={colorValue(selComp, def)}
                  onchange={(e) => onColorChange(selComp, def, e)}
                />
              {:else if def.kind === 'int' || def.kind === 'bitwidth'}
                {#if boundedRange(def)}
                  <select
                    class="cell-select"
                    aria-label={def.label}
                    value={String(selComp.attrs[def.name] ?? def.default)}
                    onchange={(e) => onSelectChange(selComp, def, e)}
                  >
                    {#each boundedRange(def) ?? [] as n (n)}
                      <option value={String(n)}>{n}</option>
                    {/each}
                  </select>
                {:else}
                  <input
                    class="cell-text cell-num"
                    type="text"
                    inputmode="numeric"
                    aria-label={def.label}
                    spellcheck="false"
                    value={String(selComp.attrs[def.name] ?? def.default)}
                    onchange={(e) => onTextChange(selComp, def, e)}
                  />
                {/if}
              {:else if def.kind === 'multiline'}
                <textarea
                  class="cell-text cell-multiline"
                  rows="6"
                  aria-label={def.label}
                  spellcheck="false"
                  value={currentValue(selComp, def)}
                  onchange={(e) => onTextChange(selComp, def, e)}
                ></textarea>
              {:else}
                <input
                  class="cell-text"
                  type="text"
                  aria-label={def.label}
                  spellcheck="false"
                  value={currentValue(selComp, def)}
                  onchange={(e) => onTextChange(selComp, def, e)}
                />
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  {:else if selWire}
    <table class="attr-table">
      <tbody>
        <tr>
          <th scope="row">Location</th>
          <td>({selWire.x1}, {selWire.y1})</td>
        </tr>
        <tr>
          <th scope="row">End</th>
          <td>({selWire.x2}, {selWire.y2})</td>
        </tr>
      </tbody>
    </table>
  {:else if multiSelection}
    <table class="attr-table">
      <tbody>
        <tr>
          <th scope="row">Components</th>
          <td>{app.selComponents.length}</td>
        </tr>
        <tr>
          <th scope="row">Wires</th>
          <td>{app.selWires.length}</td>
        </tr>
        <tr>
          <th scope="row">Location</th>
          <td>Multiple objects</td>
        </tr>
      </tbody>
    </table>
  {:else if showProjectAttrs}
    <table class="attr-table">
      <tbody>
        <tr>
          <th scope="row">Project Name</th>
          <td>{app.projectName}</td>
        </tr>
        <tr>
          <th scope="row">Main Circuit</th>
          <td>{app.project.main}</td>
        </tr>
        <tr>
          <th scope="row">Circuits</th>
          <td>{app.project.circuits.length}</td>
        </tr>
      </tbody>
    </table>
  {:else if showCircuitAttrs}
    <table class="attr-table">
      <tbody>
        <tr>
          <th scope="row">Circuit Name</th>
          <td class="plain-cell">{app.currentCircuitName}</td>
        </tr>
        <tr>
          <th scope="row">Shared Label</th>
          <td>
            <input
              class="cell-text"
              type="text"
              aria-label="Shared Label"
              spellcheck="false"
              value={clabel}
              onchange={onCircuitLabelChange}
            />
          </td>
        </tr>
        <tr>
          <th scope="row">Shared Label Facing</th>
          <td>
            <select
              class="cell-select"
              aria-label="Shared Label Facing"
              value={clabelup}
              onchange={onCircuitFacingChange}
            >
              {#each DIR_OPTIONS as opt (opt.value)}
                <option value={opt.value}>{opt.label}</option>
              {/each}
            </select>
          </td>
        </tr>
        <tr>
          <th scope="row">Shared Label Font</th>
          <td>
            <input
              class="cell-text"
              type="text"
              aria-label="Shared Label Font"
              spellcheck="false"
              value={clabelfont}
              onchange={onCircuitFontChange}
            />
          </td>
        </tr>
      </tbody>
    </table>
  {/if}
</div>

<style>
  .attr-pane {
    flex: 1;
    min-height: 0;
    position: relative;
    background: #f0f0f0;
    border-left: 1px solid #828790;
    border-bottom: 1px solid #828790;
    overflow: auto;
  }

  .attr-pane.embedded {
    border-left: 0;
    border-bottom: 0;
  }

  .attr-header {
    height: 16px;
    line-height: 15px;
    text-align: center;
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-size: 12.5px;
    font-weight: 700;
    color: #000000;
    background: #f0f0f0;
    border-bottom: 1px solid #828790;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .attr-table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    table-layout: fixed;
    background: #ffffff;
    border-right: 1px solid #808080;
  }

  .attr-table th,
  .attr-table td {
    height: 20px;
    padding: 0 2px 2px 0;
    margin: 0;
    border-bottom: 1px solid #808080;
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-size: 11px;
    font-weight: 400;
    line-height: 15px;
    color: #000000;
    text-align: left;
    vertical-align: middle;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .attr-table th {
    width: 122px;
    border-right: 1px solid #808080;
  }

  .attr-table td {
    width: auto;
    padding: 0;
    background: #ffffff;
  }

  .plain-cell {
    padding-left: 3px !important;
  }

  .cell-text,
  .cell-select,
  .cell-num {
    display: block;
    width: 100%;
    height: 19px;
    padding: 0 3px;
    margin: 0;
    border: 0;
    outline: none;
    background: #ffffff;
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-size: 11px;
    line-height: normal;
    color: #000000;
    box-sizing: border-box;
  }

  .cell-text:focus,
  .cell-select:focus,
  .cell-num:focus {
    background: #e8f2fe;
  }

  .cell-num {
    text-align: left;
  }

  .cell-multiline {
    height: auto;
    min-height: 72px;
    padding: 3px;
    font-family: 'Courier New', Consolas, monospace;
    font-size: 10.5px;
    line-height: 1.35;
    resize: vertical;
    white-space: pre;
  }

  .cell-check {
    display: block;
    width: 14px;
    height: 14px;
    margin: 2px 0 0 3px;
    accent-color: #0078d7;
  }

  .cell-color {
    display: block;
    width: 100%;
    height: 18px;
    padding: 0;
    border: 0;
    background: #ffffff;
    cursor: default;
  }
</style>

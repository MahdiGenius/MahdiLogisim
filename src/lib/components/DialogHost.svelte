<script lang="ts">
  import { tick } from 'svelte';
  import { app } from '../state.svelte';
  import { analyzeCircuit } from '../sim/engine';
  import { attrStr } from '../sim/library';

  let showGrid = $state(true);
  let tickFreq = $state(1);
  let saveName = $state('');
  let saveInput: HTMLInputElement | undefined = $state();

  const dialogTitle = $derived(
    app.dialog === 'about'
      ? 'About MahdiLogisim'
      : app.dialog === 'saveAs'
        ? 'Save As'
        : app.dialog === 'analyze'
          ? 'Analyze Circuit'
          : app.dialog === 'logging'
            ? 'Logging'
            : app.dialog === 'help'
              ? "User's Guide"
              : 'Preferences',
  );

  const labeledComps = $derived(
    app.currentCircuit.comps.filter((c) => attrStr(c.attrs, 'label', '').trim().length > 0),
  );

  function toggleLog(compId: string, e: Event) {
    const on = (e.currentTarget as HTMLInputElement).checked;
    app.setLogSelected(
      on ? [...app.logSelected, compId] : app.logSelected.filter((id) => id !== compId),
    );
  }

  const analyzeResult = $derived.by(() =>
    app.dialog === 'analyze'
      ? analyzeCircuit(app.project, app.currentCircuitName, app.project.options ?? {})
      : null,
  );

  function bitsText(value: number | null, width: number): string {
    if (value === null) return 'x'.repeat(Math.max(1, width));
    return value.toString(2).padStart(width, '0');
  }

  $effect(() => {
    if (app.dialog === 'preferences') {
      showGrid = app.showGrid;
      tickFreq = app.tickFrequency;
    }
  });

  $effect(() => {
    if (app.dialog === 'saveAs') {
      saveName = app.projectName;
      void tick().then(() => {
        saveInput?.focus();
        saveInput?.select();
      });
    }
  });

  function close() {
    app.dialog = null;
  }

  function ok() {
    if (app.dialog === 'saveAs') {
      if (!app.saveProjectAs(saveName)) return;
      close();
      return;
    }
    if (app.dialog === 'preferences') {
      app.showGrid = showGrid;
      if (Number.isFinite(tickFreq) && tickFreq >= 0.25 && tickFreq <= 4096) {
        app.setTickFrequency(tickFreq);
      }
      app.persist();
    }
    close();
  }

  function reset() {
    showGrid = true;
    app.setZoom(100);
  }
</script>

{#if app.dialog}
  <div
    class="dlg-backdrop"
    role="presentation"
    onpointerdown={(e) => {
      if (e.target === e.currentTarget) close();
    }}
  >
    <div class="dlg {app.dialog === 'analyze' || app.dialog === 'help' ? 'dlg-wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
      <div class="dlg-titlebar">
        <span id="dlg-title">{dialogTitle}</span>
        <button type="button" class="dlg-x" aria-label="Close" title="Close" onclick={close}>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor" stroke-width="1" />
          </svg>
        </button>
      </div>

      {#if app.dialog === 'about'}
        <div class="dlg-body about-body">
          <img class="about-icon px" src="/img/logisim-icon-48.png" width="48" height="48" alt="" />
          <div class="about-text">
            <h2>MahdiLogisim <span>1.1.0</span></h2>
            <p>
              A browser rebuild of Logisim 2.7.2 for Al-Safwa University — Computer Techniques
              Engineering. Design and simulate logic circuits on desktop, Android and iPhone.
            </p>
            <p class="muted">
              v1.0 includes the full Logisim 2.7.2 libraries, subcircuits with an
              appearance editor, Analyze Circuit, signal logging, complete .circ files
              and touch support for desktop, Android and iPhone.
            </p>
            <p class="muted">
              Based on Logisim by Carl Burch and contributors. Free software under the GNU GPL v2.
              MahdiLogisim is an independent project and is not affiliated with the original Logisim
              project.
            </p>
          </div>
        </div>
      {:else if app.dialog === 'saveAs'}
        <div class="dlg-body save-body">
          <label class="save-label" for="save-name-input">Project name:</label>
          <input
            id="save-name-input"
            class="save-input"
            type="text"
            spellcheck="false"
            bind:this={saveInput}
            bind:value={saveName}
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                ok();
              }
            }}
          />
          <p class="muted">
            Downloads <code>{saveName.trim().replace(/\.circ$/i, '') || 'Untitled'}.circ</code> — a
            Logisim 2.7.2 compatible project file.
          </p>
        </div>
      {:else if app.dialog === 'analyze'}
        <div class="dlg-body analyze-body">
          {#if analyzeResult?.error}
            <p>{analyzeResult.error}</p>
          {:else if analyzeResult}
            <div class="analyze-scroll">
              <table class="analyze-table">
                <thead>
                  <tr>
                    {#each analyzeResult.inputs as pin (pin.compId)}
                      <th>{pin.label}</th>
                    {/each}
                    <th class="sep-col"></th>
                    {#each analyzeResult.outputs as pin (pin.compId)}
                      <th>{pin.label}</th>
                    {/each}
                  </tr>
                </thead>
                <tbody>
                  {#each analyzeResult.rows as row, ri (ri)}
                    <tr>
                      {#each row.inputs as v, i (i)}
                        <td>{bitsText(v, analyzeResult.inputs[i].width)}</td>
                      {/each}
                      <td class="sep-col"></td>
                      {#each row.outputs as v, i (i)}
                        <td>{bitsText(v, analyzeResult.outputs[i].width)}</td>
                      {/each}
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
            <h3>Expressions (unminimized)</h3>
            {#each analyzeResult.expressions as e (e.label)}
              <p class="expr"><code>{e.label}</code> = {e.expr}</p>
            {/each}
            <p class="muted">Sequential state is reset for every row (combinational analysis).</p>
          {/if}
        </div>
      {:else if app.dialog === 'logging'}
        <div class="dlg-body logging-body">
          <p class="muted">
            Select labeled components to record on every tick or simulation change, then
            download the CSV log.
          </p>
          {#if labeledComps.length === 0}
            <p>No labeled components in this circuit. Add a Label to a Pin, Probe, LED or gate first.</p>
          {/if}
          {#each labeledComps as comp (comp.id)}
            <label class="check">
              <input
                type="checkbox"
                checked={app.logSelected.includes(comp.id)}
                onchange={(e) => toggleLog(comp.id, e)}
              />
              <span>{attrStr(comp.attrs, 'label', '')} <span class="muted">({comp.name})</span></span>
            </label>
          {/each}
          <p>Rows recorded: {app.logRows.length}{app.loggingOn ? ' — logging…' : ''}</p>
          <div class="log-buttons">
            <button type="button" class="win-btn" onclick={() => app.toggleLogging(!app.loggingOn)}>
              {app.loggingOn ? 'Stop Logging' : 'Start Logging'}
            </button>
            <button type="button" class="win-btn" disabled={app.logRows.length === 0} onclick={() => app.downloadLogCsv()}>
              Download CSV
            </button>
            <button type="button" class="win-btn" disabled={app.logRows.length === 0} onclick={() => app.clearLog()}>
              Clear
            </button>
          </div>
        </div>
      {:else if app.dialog === 'help'}
        <div class="dlg-body help-body">
          <h3>Getting started</h3>
          <p>
            Pick a tool in the Explorer (or the toolbar), click the sheet to place a
            component, then click a port and click again to draw wires. After placing a
            component the Edit tool becomes active automatically. Drag to move, Shift-click
            to multi-select, and right-click (or long-press) for the context menu.
          </p>
          <h3>Tutorial — your first circuit</h3>
          <ol>
            <li>Place an input Pin, a NOT Gate, and an output Pin (facing west).</li>
            <li>Wire Pin → NOT input, and NOT output → output Pin.</li>
            <li>Switch to the Poke tool and click the input Pin: the output toggles between 0 and 1.</li>
            <li>Give the pins labels in the Attributes pane, then try Simulate &gt; Analyze Circuit to see the truth table.</li>
          </ol>
          <h3>Simulation</h3>
          <p>
            Wire colors follow Logisim: dark green 0, bright green 1, blue floating,
            red error, orange width problems. The Poke tool toggles pins, buttons and
            clocks, drags the Joystick, and types into Registers, Counters, RAM/ROM cells
            and the Keyboard (click them, then type hex digits). Simulate &gt; Ticks runs
            Clocks; Tick Once advances one step. Simulate &gt; Logging records labeled
            signals to CSV.
          </p>
          <h3>Subcircuits &amp; appearances</h3>
          <p>
            Project &gt; Add Circuit creates a circuit. Add Pins inside it to define its
            interface, then press the ＋ button next to its name in the Explorer and click
            the canvas to place an instance. Project &gt; Edit Circuit Appearance lets you
            draw the instance shape (rectangles, ovals, lines, text, ports). Right-click
            an instance &gt; View Subcircuit opens its circuit.
          </p>
          <h3>Files</h3>
          <p>
            Save / Save As download a Logisim 2.7.2 compatible <code>.circ</code> file and
            Open loads one — including subcircuits and custom appearances. Work is autosaved
            locally in your browser and restored on reload; nothing leaves your device.
            File &gt; Export Image saves a PNG, and File &gt; Print prints the circuit.
          </p>
          <h3>Keyboard shortcuts</h3>
          <p>
            Ctrl+1…8 tools · Ctrl+Z/Y undo/redo · Ctrl+S save · Ctrl+O open · Ctrl+C/X/V/A/D
            copy/cut/paste/select-all/duplicate · Delete selection · Ctrl+E/R/I simulation
            · Ctrl+K/T ticks · Ctrl+arrows raise/lower · Esc cancel.
          </p>
          <h3>Touch</h3>
          <p>
            Tap to place or poke, drag to pan or move, pinch to zoom. A magnifier follows
            your finger while dragging on touch devices. Long-press opens the context menu.
          </p>
        </div>
      {:else}
        <div class="dlg-body prefs-body">
          <label class="check">
            <input type="checkbox" bind:checked={showGrid} />
            <span>Show grid (canvas dots)</span>
          </label>
          <label class="check">
            <span>Tick frequency (Hz)</span>
            <input class="freq-input" type="number" min="0.25" max="4096" step="0.25" bind:value={tickFreq} />
          </label>
          <p class="muted">
            Simulation options (gate-undefined behavior, limits) live in the Simulate menu
            and in each component's Attributes pane.
          </p>
        </div>
      {/if}

      <div class="dlg-buttons">
        {#if app.dialog === 'preferences'}
          <button type="button" class="win-btn" onclick={reset}>Reset</button>
        {/if}
        <span class="spacer"></span>
        <button type="button" class="win-btn default" onclick={ok}>
          {app.dialog === 'saveAs' ? 'Save' : 'OK'}
        </button>
        <button type="button" class="win-btn" onclick={close}>Cancel</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .dlg-backdrop {
    position: fixed;
    inset: 0;
    z-index: 900;
    background: rgba(0, 0, 0, 0.28);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .dlg-wide {
    width: min(760px, 100%) !important;
  }

  .analyze-body {
    max-height: 62vh;
    overflow: auto;
  }

  .analyze-body h3 {
    margin: 12px 0 4px;
    font-size: 12px;
  }

  .analyze-scroll {
    overflow: auto;
    border: 1px solid #808080;
    background: #ffffff;
    max-height: 320px;
  }

  .analyze-table {
    border-collapse: collapse;
    font-family: Consolas, 'Courier New', monospace;
    font-size: 11px;
    margin: 0 auto;
  }

  .analyze-table th,
  .analyze-table td {
    border: 1px solid #c8c8c8;
    padding: 1px 8px;
    text-align: center;
    white-space: nowrap;
  }

  .analyze-table th {
    background: #f0f0f0;
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-weight: 700;
  }

  .analyze-table .sep-col {
    border-left: 2px solid #808080;
    border-right: 2px solid #808080;
    padding: 0 1px;
  }

  .expr {
    margin: 0 0 3px;
    word-break: break-all;
  }

  .dlg {
    width: min(420px, 100%);
    background: #f0f0f0;
    border: 1px solid #707070;
    box-shadow: 0 6px 22px rgba(0, 0, 0, 0.35);
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-size: 11px;
    color: #000000;
  }

  .dlg-titlebar {
    height: 30px;
    background: #ffffff;
    display: flex;
    align-items: center;
    padding-left: 10px;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 12px;
    color: #333333;
    border-bottom: 1px solid #d9d9d9;
    user-select: none;
  }

  .dlg-titlebar span {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .dlg-x {
    width: 44px;
    height: 30px;
    padding: 0;
    border: 0;
    background: transparent;
    color: #555555;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: default;
  }

  .dlg-x:hover {
    background: #e81123;
    color: #ffffff;
  }

  .dlg-body {
    padding: 14px;
    line-height: 1.5;
  }

  .about-body {
    display: flex;
    gap: 14px;
    align-items: flex-start;
  }

  .about-icon {
    flex: none;
    display: block;
    width: 48px;
    height: 48px;
  }

  .about-text {
    min-width: 0;
  }

  .about-text h2 {
    margin: 0 0 6px;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 15px;
    font-weight: 600;
    color: #000000;
  }

  .about-text h2 span {
    font-size: 11px;
    font-weight: 400;
    color: #666666;
  }

  .about-text p {
    margin: 0 0 6px;
  }

  .muted {
    color: #555555;
  }

  code {
    font-family: Consolas, 'Courier New', monospace;
    font-size: 11px;
  }

  .save-body {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .save-label {
    font-size: 12px;
  }

  .save-input {
    height: 26px;
    padding: 0 6px;
    border: 1px solid #7a7a7a;
    background: #ffffff;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 12px;
    color: #000000;
    outline: none;
  }

  .save-input:focus {
    border-color: #0078d7;
    box-shadow: 0 0 0 1px #0078d7;
  }

  .save-body p {
    margin: 4px 0 0;
  }

  .prefs-body .check {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 10px;
    font-size: 12px;
    cursor: default;
  }

  .prefs-body .check input {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: #0078d7;
  }

  .prefs-body .freq-input {
    width: 96px;
    height: 22px;
    border: 1px solid #7a7a7a;
    padding: 0 4px;
    font-family: inherit;
    font-size: 12px;
  }

  .logging-body .check {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
    font-size: 12px;
    cursor: default;
  }

  .logging-body .check input {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: #0078d7;
  }

  .log-buttons {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    margin-top: 10px;
  }

  .help-body {
    max-height: 62vh;
    overflow: auto;
  }

  .help-body h3 {
    margin: 12px 0 4px;
    font-size: 12px;
  }

  .help-body h3:first-child {
    margin-top: 0;
  }

  .help-body p,
  .help-body ol {
    margin: 0 0 6px;
  }

  .help-body ol {
    padding-left: 20px;
  }

  .dlg-buttons {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 12px 12px;
  }

  .dlg-buttons .spacer {
    flex: 1;
  }

  .win-btn {
    min-width: 76px;
    height: 24px;
    padding: 0 12px;
    background: linear-gradient(#f2f2f2, #e1e1e1);
    border: 1px solid #adadad;
    border-radius: 2px;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 12px;
    color: #000000;
    cursor: default;
  }

  .win-btn:hover {
    background: linear-gradient(#e5f1fb, #cce4f7);
    border-color: #0078d7;
  }

  .win-btn.default {
    border-color: #0078d7;
    box-shadow: inset 0 0 0 1px #0078d7;
  }

  .win-btn:active {
    background: #cce4f7;
  }
</style>

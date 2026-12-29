// Global application state (Svelte 5 runes) for MahdiLogisim.
// Milestone 1: project editing model, undo/redo, selection, simulation
// controls, .circ file operations, local autosave and recent files.

import { Value } from './sim/value';
import {
  cloneProject,
  createEmptyProject,
  DEFAULT_FONT,
  locKey,
  makeWire,
  newId,
  type AttrValue,
  type CircuitData,
  type ComponentData,
  type Loc,
  type ProjectData,
  type WireData,
} from './sim/model';
import {
  LIB_BASE,
  LIB_SUBCIRCUIT,
  TOOL_PLACEMENTS,
  applyAttrEdit,
  attrDefOf,
  attrNum,
  attrStr,
  getCompDefOf,
  makeComponent,
  memAddrBits,
  memDataBits,
  memDisplayColumns,
  refreshSubcircuitComp,
  subcircuitInstanceAttrs,
  toolForLibraryTool,
  widthOf,
  type AppearanceSpec,
  type ToolId,
} from './sim/library';
import {
  advanceTick,
  buildTopology,
  compMemory,
  isPokeableKind,
  newMemory,
  normalizeWires,
  pokeKeyInput,
  pokePress,
  releasePoke,
  runSimulation,
  updateJoystickDrag,
  type PokeToken,
  type SimMemory,
  type SimState,
} from './sim/engine';
import { formatMemContents, memGet, memSet, parseMemContents } from './sim/mem';
import { parseCirc, serializeCirc, validateProject } from './sim/circ';
import { downloadBlob, downloadCirc } from './sim/fileOps';
import {
  loadAutosave,
  loadRecentList,
  saveAutosave,
  saveRecentList,
  type RecentFile,
} from './sim/storage';

export type { ToolId };
export type ExplorerView = 'toolbox' | 'simulation';
export type EditorView = 'layout' | 'appearance';
export type DialogId = 'about' | 'preferences' | 'saveAs' | 'analyze' | 'logging' | 'help' | null;

export type TreeSelection =
  | { kind: 'project' }
  | { kind: 'circuit'; name: string }
  | { kind: 'library'; id: string }
  | { kind: 'tool'; library: string; name: string };

/** Zoom steps offered by the spinner in Logisim's zoom control (Frame.ZOOM_OPTIONS). */
export const ZOOM_OPTIONS = [20, 50, 75, 100, 133, 150, 200, 250, 300, 400] as const;

export const MIN_ZOOM = 20;
export const MAX_ZOOM = 400;

export const UNDO_LIMIT = 100;

const STORE_KEY = 'mahdilogisim.prefs';

interface PersistedPrefs {
  showGrid?: boolean;
  zoom?: number;
  leftWidth?: number;
  treeFlex?: number;
  attrFlex?: number;
  expanded?: Record<string, boolean>;
  tickFrequency?: number;
}

interface UndoEntry {
  label: string;
  project: ProjectData;
  circuitName: string;
  selComps: string[];
  selWires: string[];
}

export interface SimClipboard {
  comps: ComponentData[];
  wires: WireData[];
}

function cloneComp(c: ComponentData): ComponentData {
  return { id: c.id, lib: c.lib, name: c.name, x: c.x, y: c.y, attrs: { ...c.attrs } };
}

export class AppState {
  // ----- Project (immutable snapshots; always replaced, never deep-mutated) -----
  project = $state.raw<ProjectData>(createEmptyProject('main'));
  projectName = $state('Untitled');
  /** true once the project has been downloaded/opened as a real file */
  hasFile = $state(false);
  dirty = $state(false);
  currentCircuitName = $state('main');

  // ----- Editing state -----
  selectedTool = $state<ToolId>('poke');
  explorerView = $state<ExplorerView>('toolbox');
  editorView = $state<EditorView>('layout');

  // ----- Explorer tree -----
  expanded = $state<Record<string, boolean>>({ project: true });
  selection = $state<TreeSelection | null>({ kind: 'circuit', name: 'main' });

  // ----- Menus / dialogs -----
  openMenu = $state<string | null>(null);
  dialog = $state<DialogId>(null);

  // ----- Undo / redo -----
  undoStack = $state.raw<UndoEntry[]>([]);
  redoStack = $state.raw<UndoEntry[]>([]);

  // ----- Selection / clipboard -----
  selComponents = $state.raw<string[]>([]);
  selWires = $state.raw<string[]>([]);
  clipboard = $state.raw<SimClipboard | null>(null);

  // ----- Simulation -----
  simEnabled = $state(true);
  ticksEnabled = $state(false);
  tickFrequency = $state(1);
  /** Component retaining poke-keyboard focus (keyboard/register/RAM pokers). */
  pokeFocusId = $state<string | null>(null);
  /** Circuit name pending placement as a subcircuit instance (Edit tool click). */
  pendingSubcircuit = $state<string | null>(null);

  // ----- Signal logging (Simulate > Logging) -----
  loggingOn = $state(false);
  logSelected = $state.raw<string[]>([]);
  logRows = $state.raw<{ tick: number; vals: Record<string, string> }[]>([]);
  simMemory = $state.raw<SimMemory>(newMemory());
  simResult = $state.raw<SimState | null>(null);
  private memoryByCircuit = new Map<string, SimMemory>();
  private ticker: ReturnType<typeof setInterval> | undefined;

  // ----- Files -----
  recent = $state.raw<RecentFile[]>([]);

  // ----- Canvas view -----
  zoom = $state(100);
  showGrid = $state(true);
  panX = $state(0);
  panY = $state(0);

  // ----- Desktop split geometry (px) -----
  leftWidth = $state(244);
  treeFlex = $state(310);
  attrFlex = $state(333);

  // ----- Mobile shell -----
  mobileDrawerOpen = $state(false);
  mobileDrawerTab = $state<'explorer' | 'attributes'>('explorer');
  mobileMenuOpen = $state(false);

  // ----- PWA install prompt + multi-tab autosave warning -----
  installAvailable = $state(false);
  tabConflict = $state(false);
  private deferredInstallPrompt: { prompt: () => Promise<void> } | null = null;
  private tabChannel: BroadcastChannel | null = null;
  private ownTabId = `tab_${Math.random().toString(36).slice(2, 10)}`;

  // ----- Toast message -----
  toast = $state<string | null>(null);
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private autosaveTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const s = JSON.parse(raw) as PersistedPrefs;
        if (typeof s.showGrid === 'boolean') this.showGrid = s.showGrid;
        if (typeof s.zoom === 'number' && s.zoom >= MIN_ZOOM && s.zoom <= MAX_ZOOM) this.zoom = s.zoom;
        if (typeof s.leftWidth === 'number' && s.leftWidth >= 150 && s.leftWidth <= 560) this.leftWidth = s.leftWidth;
        if (typeof s.treeFlex === 'number' && s.treeFlex >= 80) this.treeFlex = s.treeFlex;
        if (typeof s.attrFlex === 'number' && s.attrFlex >= 80) this.attrFlex = s.attrFlex;
        if (s.expanded && typeof s.expanded === 'object') this.expanded = s.expanded;
        if (typeof s.tickFrequency === 'number' && s.tickFrequency >= 0.25 && s.tickFrequency <= 4096) {
          this.tickFrequency = s.tickFrequency;
        }
      }
    } catch {
      /* storage unavailable (private mode) — keep defaults */
    }
    this.recent = loadRecentList();
    this.recomputeSim();
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => {
        this.persist();
        void this.flushAutosave();
      });
      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        this.deferredInstallPrompt = e as unknown as { prompt: () => Promise<void> };
        this.installAvailable = true;
      });
      window.addEventListener('appinstalled', () => {
        this.deferredInstallPrompt = null;
        this.installAvailable = false;
      });
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          this.tabChannel = new BroadcastChannel('mahdilogisim-tabs');
          this.tabChannel.onmessage = (ev) => {
            const d = ev.data as { from?: string } | null;
            if (d && d.from && d.from !== this.ownTabId && !this.tabConflict) {
              this.tabConflict = true;
              this.notify('Another MahdiLogisim tab is open — autosaves may conflict between tabs');
            }
          };
        }
      } catch {
        this.tabChannel = null;
      }
    }
    void this.hydrateAutosave();
  }

  // -------------------------------------------------------------------------
  // Derived project data
  // -------------------------------------------------------------------------

  get circuits(): CircuitData[] {
    return this.project.circuits;
  }

  get currentCircuit(): CircuitData {
    const list = this.project.circuits;
    return list.find((c) => c.name === this.currentCircuitName) ?? list[0] ?? { name: 'main', wires: [], comps: [] };
  }

  get projectLabel(): string {
    return this.projectName + (this.dirty ? '*' : '');
  }

  get windowTitle(): string {
    return `MahdiLogisim: ${this.currentCircuitName} of ${this.projectLabel}`;
  }

  get zoomLabel(): string {
    if (this.zoom > 10) return `${Math.round(this.zoom)}%`;
    return `${Math.round(this.zoom * 100) / 100}%`;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoLabel(): string {
    return this.undoStack[this.undoStack.length - 1]?.label ?? '';
  }

  get redoLabel(): string {
    return this.redoStack[this.redoStack.length - 1]?.label ?? '';
  }

  get hasSelection(): boolean {
    return this.selComponents.length > 0 || this.selWires.length > 0;
  }

  get selCompSet(): Set<string> {
    return new Set(this.selComponents);
  }

  get selWireSet(): Set<string> {
    return new Set(this.selWires);
  }

  get canPaste(): boolean {
    const c = this.clipboard;
    return !!c && (c.comps.length > 0 || c.wires.length > 0);
  }

  get canAddVertex(): boolean {
    if (this.selComponents.length > 0 || this.selWires.length !== 1) return false;
    const w = this.currentCircuit.wires.find((x) => x.id === this.selWires[0]);
    if (!w) return false;
    return Math.abs(w.x2 - w.x1) >= 20 || Math.abs(w.y2 - w.y1) >= 20;
  }

  get canRemoveVertex(): boolean {
    if (this.selComponents.length > 0 || this.selWires.length !== 1) return false;
    const w = this.currentCircuit.wires.find((x) => x.id === this.selWires[0]);
    if (!w) return false;
    return this.findVertexMerge(this.currentCircuit, w) !== null;
  }

  isExpanded(id: string): boolean {
    return !!this.expanded[id];
  }

  toggleExpanded(id: string): void {
    this.expanded = { ...this.expanded, [id]: !this.expanded[id] };
    this.persist();
  }

  // -------------------------------------------------------------------------
  // Explorer tree / tools
  // -------------------------------------------------------------------------

  selectTool(id: ToolId): void {
    this.selectedTool = id;
    this.openMenu = null;
    this.mobileMenuOpen = false;
  }

  selectNode(sel: TreeSelection | null): void {
    this.selection = sel;
    if (!sel) return;
    if (sel.kind === 'circuit') {
      this.switchCircuit(sel.name);
    } else if (sel.kind === 'tool') {
      const tool = toolForLibraryTool(sel.library, sel.name);
      if (tool) this.selectTool(tool);
      else this.notify(`${sel.name} arrives in a later milestone`);
    }
  }

  switchCircuit(name: string): void {
    if (!this.project.circuits.some((c) => c.name === name)) return;
    if (name === this.currentCircuitName) {
      this.selComponents = [];
      this.selWires = [];
      this.selection = { kind: 'circuit', name };
      return;
    }
    this.memoryByCircuit.set(this.currentCircuitName, this.simMemory);
    this.currentCircuitName = name;
    this.simMemory = this.memoryByCircuit.get(name) ?? newMemory();
    this.selComponents = [];
    this.selWires = [];
    this.selection = { kind: 'circuit', name };
    this.recomputeSim();
  }

  // -------------------------------------------------------------------------
  // Simulation
  // -------------------------------------------------------------------------

  /** Rebuild the topology and run the simulator on the current circuit. */
  recomputeSim(): void {
    const circuit = this.currentCircuit;
    const topo = buildTopology(circuit);
    if (this.simEnabled) {
      this.simResult = runSimulation(topo, this.simMemory, this.project.options ?? {}, this.project);
    } else {
      this.simResult = {
        topo,
        values: topo.nets.map(() => Value.NIL),
        memory: this.simMemory,
        drive: [],
        oscillating: false,
        iterations: 0,
      };
    }
    if (this.simEnabled) this.captureLogRow();
  }

  /** Append a logging row for the selected components (deduplicated). */
  captureLogRow(): void {
    if (!this.loggingOn || this.logSelected.length === 0) return;
    const res = this.simResult;
    if (!res) return;
    const vals: Record<string, string> = {};
    for (const id of this.logSelected) {
      const comp = this.currentCircuit.comps.find((c) => c.id === id);
      if (!comp) continue;
      const ct = res.topo.compById.get(id);
      const drv = ct ? (res.drive[ct.compIndex]?.[0] ?? null) : null;
      vals[id] = drv ? drv.toDisplayString() : (this.simDisplayFor(comp) ?? '');
    }
    const tick = this.simMemory.ticks ?? 0;
    const last = this.logRows[this.logRows.length - 1];
    if (last && last.tick === tick && JSON.stringify(last.vals) === JSON.stringify(vals)) return;
    this.logRows = [...this.logRows.slice(-9999), { tick, vals }];
  }

  toggleLogging(on: boolean): void {
    this.loggingOn = on;
    if (on) {
      this.logRows = [];
      this.captureLogRow();
    }
  }

  setLogSelected(ids: string[]): void {
    this.logSelected = ids;
    if (this.loggingOn) this.captureLogRow();
  }

  clearLog(): void {
    this.logRows = [];
  }

  downloadLogCsv(): void {
    const ids = this.logSelected.filter((id) =>
      this.currentCircuit.comps.some((c) => c.id === id),
    );
    if (ids.length === 0 || this.logRows.length === 0) {
      this.notify('No log data to download');
      return;
    }
    const labelOf = (id: string): string => {
      const c = this.currentCircuit.comps.find((x) => x.id === id);
      if (!c) return id;
      const l = attrStr(c.attrs, 'label', '').trim();
      return l || c.name;
    };
    const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const lines: string[] = [];
    lines.push(['Tick', ...ids.map(labelOf)].map(esc).join(','));
    for (const row of this.logRows) {
      lines.push([String(row.tick), ...ids.map((id) => row.vals[id] ?? '')].map(esc).join(','));
    }
    downloadBlob(new Blob([lines.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' }), 'mahdilogisim-log.csv');
  }

  private stopTicker(): void {
    if (this.ticker !== undefined) {
      clearInterval(this.ticker);
      this.ticker = undefined;
    }
  }

  private startTicker(): void {
    this.stopTicker();
    const ms = Math.max(4, Math.round(1000 / Math.max(0.25, this.tickFrequency)));
    this.ticker = setInterval(() => this.runTickerTick(), ms);
  }

  private runTickerTick(): void {
    if (!this.simEnabled || !this.simResult) return;
    const changed = advanceTick(this.simResult.topo, this.simMemory, this.project);
    if (changed) this.recomputeSim();
  }

  setSimEnabled(on: boolean): void {
    if (this.simEnabled === on) return;
    this.simEnabled = on;
    if (!on) {
      this.stopTicker();
      this.ticksEnabled = false;
    } else if (this.ticksEnabled) {
      this.startTicker();
    }
    this.recomputeSim();
  }

  setTicksEnabled(on: boolean): void {
    if (on) {
      if (!this.simEnabled) {
        this.simEnabled = true;
        this.recomputeSim();
      }
      this.ticksEnabled = true;
      this.startTicker();
    } else {
      this.ticksEnabled = false;
      this.stopTicker();
    }
  }

  setTickFrequency(f: number): void {
    if (!Number.isFinite(f) || f <= 0) return;
    this.tickFrequency = f;
    if (this.ticksEnabled) this.startTicker();
    this.persist();
  }

  resetSimulation(): void {
    const ticking = this.ticksEnabled && this.simEnabled;
    if (ticking) this.stopTicker();
    this.simMemory = newMemory();
    this.memoryByCircuit.clear();
    this.recomputeSim();
    if (ticking) this.startTicker();
  }

  tickOnce(): void {
    if (!this.simEnabled) {
      this.simEnabled = true;
    }
    const res = this.simResult;
    if (!res) {
      this.recomputeSim();
      return;
    }
    advanceTick(res.topo, this.simMemory, this.project);
    this.recomputeSim();
  }

  /** Step Simulation menu item (enabled while simulation is disabled). */
  stepSimulation(): void {
    this.simEnabled = true;
    this.recomputeSim();
    this.notify('Simulation step: circuit propagated');
  }

  /** Poke press: find the poking target under the world point and press it. */
  pokeAt(worldX: number, worldY: number): { token: PokeToken; compId: string; lx: number; ly: number } | null {
    const res = this.simResult;
    if (!res) return null;
    const topo = res.topo;
    for (let i = topo.comps.length - 1; i >= 0; i--) {
      const ct = topo.comps[i];
      if (!isPokeableKind(ct)) continue;
      if (ct.def.kind === 'pin' && attrStr(ct.comp.attrs, 'output', 'false') === 'true') continue;
      const lx = worldX - ct.comp.x;
      const ly = worldY - ct.comp.y;
      const bds = ct.def.bounds(ct.comp.attrs);
      if (!(lx >= bds.x && lx < bds.x + bds.w && ly >= bds.y && ly < bds.y + bds.h)) continue;
      const token = pokePress(ct, lx, ly, this.simMemory);
      if (token) {
        if (token.kind === 'kbd' || token.kind === 'mem' || token.kind === 'shiftreg' || token.kind === 'focus') {
          this.pokeFocusId = ct.comp.id;
        }
        this.recomputeSim();
        return { token, compId: ct.comp.id, lx, ly };
      }
    }
    return null;
  }

  /** Poke release at world point; returns true if state changed. */
  releasePokeAt(press: { token: PokeToken; compId: string }, worldX: number, worldY: number): boolean {
    const res = this.simResult;
    if (!res) return false;
    const ct = res.topo.compById.get(press.compId);
    if (!ct) return false;
    const changed = releasePoke(ct, press.token, worldX - ct.comp.x, worldY - ct.comp.y, this.simMemory);
    if (changed) this.recomputeSim();
    return changed;
  }

  /** Cancel a poke press without toggling clocks/pins (releases buttons). */
  cancelPokePress(press: { token: PokeToken; compId: string }): void {
    const res = this.simResult;
    if (!res) return;
    const ct = res.topo.compById.get(press.compId);
    if (!ct) return;
    const changed = releasePoke(ct, press.token, 1e6, 1e6, this.simMemory);
    if (changed) this.recomputeSim();
  }

  /** Drag update for an active joystick poke. */
  pokeDragAt(press: { token: PokeToken; compId: string }, worldX: number, worldY: number): void {
    if (press.token.kind !== 'joystick') return;
    const res = this.simResult;
    if (!res) return;
    const ct = res.topo.compById.get(press.compId);
    if (!ct) return;
    if (updateJoystickDrag(ct, worldX - ct.comp.x, worldY - ct.comp.y, this.simMemory)) {
      this.recomputeSim();
    }
  }

  /** Route a keyboard press to the focused poke target. Returns true if handled. */
  pokeKeyDown(key: string): boolean {
    const id = this.pokeFocusId;
    if (!id) return false;
    const res = this.simResult;
    if (!res) return false;
    const ct = res.topo.compById.get(id);
    if (!ct) {
      this.pokeFocusId = null;
      return false;
    }
    if (ct.def.kind === 'rom') return this.romPokeKey(ct.comp.id, key);
    const changed = pokeKeyInput(ct, key, this.simMemory);
    if (changed) this.recomputeSim();
    return changed;
  }

  /** ROM contents poker (MemPoker): edits live in the contents attribute. */
  private romPokeKey(compId: string, key: string): boolean {
    const res = this.simResult;
    if (!res) return false;
    const ct = res.topo.compById.get(compId);
    if (!ct) return false;
    const attrs = ct.comp.attrs;
    const aw = memAddrBits(attrs);
    const dw = memDataBits(attrs);
    const cols = memDisplayColumns(aw, dw);
    const last = 2 ** aw - 1;
    let m = compMemory(this.simMemory, compId);
    if (!m) {
      m = { memCursor: -1, memScroll: 0, memPokeVal: 0, memCurrent: -1 };
      this.simMemory.comps[compId] = m;
    }
    if (m.memScroll === undefined) m.memScroll = 0;
    const hexDigit = key.length === 1 && /^[0-9a-fA-F]$/.test(key) ? parseInt(key, 16) : NaN;
    const isHex = Number.isFinite(hexDigit);
    if (m.memCursor === undefined || m.memCursor < 0) {
      if (isHex) {
        m.memScroll = ((m.memScroll * 16 + hexDigit) & last) | 0;
        this.recomputeSim();
        return true;
      }
      if (key === ' ') { m.memScroll += 3 * cols; this.recomputeSim(); return true; }
      if (key === 'Enter') { m.memScroll += cols; this.recomputeSim(); return true; }
      if (key === 'Backspace' || key === 'Delete') {
        m.memScroll = Math.max(0, m.memScroll - cols);
        this.recomputeSim();
        return true;
      }
      return false;
    }
    const cursor = m.memCursor;
    const parsed = parseMemContents(attrStr(attrs, 'contents', ''));
    const map = parsed ? new Map(parsed.map) : new Map<number, number>();
    if (isHex) {
      if (m.memPokeVal === undefined) m.memPokeVal = memGet(map, cursor);
      m.memPokeVal = m.memPokeVal * 16 + hexDigit;
      memSet(map, cursor, m.memPokeVal, dw);
      const text = formatMemContents(aw, dw, map);
      this.mutate('Edit ROM Contents', (_p, c) => {
        const t = c.comps.find((x) => x.id === compId);
        if (t) t.attrs = { ...t.attrs, contents: text };
      });
      return true;
    }
    let next: number | null = null;
    if (key === ' ' || key === 'Tab') next = cursor + 1;
    else if (key === 'Enter') next = cursor + cols;
    else if (key === 'Backspace' || key === 'Delete') next = cursor - 1;
    if (next === null || next < 0 || next > last) return false;
    m.memCursor = next;
    m.memPokeVal = memGet(map, next);
    // scrollToShow
    const aligned = Math.floor(next / cols) * cols;
    const curTop = Math.floor(m.memScroll / cols) * cols;
    if (aligned < curTop) m.memScroll = aligned;
    else if (aligned >= curTop + 4 * cols) m.memScroll = Math.max(0, aligned - 3 * cols);
    this.recomputeSim();
    return true;
  }

  /** Is the world point over a component the Poke tool can press? */
  canPokeAt(worldX: number, worldY: number): boolean {
    const res = this.simResult;
    if (!res) return false;
    for (let i = res.topo.comps.length - 1; i >= 0; i--) {
      const ct = res.topo.comps[i];
      if (!isPokeableKind(ct)) continue;
      if (ct.def.kind === 'pin' && attrStr(ct.comp.attrs, 'output', 'false') === 'true') continue;
      const lx = worldX - ct.comp.x;
      const ly = worldY - ct.comp.y;
      const bds = ct.def.bounds(ct.comp.attrs);
      if (lx >= bds.x && lx < bds.x + bds.w && ly >= bds.y && ly < bds.y + bds.h) return true;
    }
    return false;
  }

  /** Short display string of a component's simulated state (for the simulation tree). */
  simDisplayFor(comp: ComponentData): string | null {
    const def = getCompDefOf(comp);
    if (!def) return null;
    const m = compMemory(this.simMemory, comp.id);
    if (!m) return null;
    switch (def.kind) {
      case 'pin':
        return (m.found ?? m.intended)?.toDisplayString() ?? null;
      case 'probe':
        return m.curValue?.toDisplayString() ?? null;
      case 'led':
        return m.ledValue?.toDisplayString() ?? null;
      case 'clock':
        return m.sending?.toDisplayString() ?? null;
      case 'button':
        return m.pressed ? '1' : '0';
      case 'flipflop':
        return m.seqValue?.toDisplayString() ?? null;
      case 'register':
        return Value.createKnown(widthOf(comp.attrs), m.regInt ?? 0).toDisplayString();
      case 'counter':
        return Value.createKnown(widthOf(comp.attrs), m.regInt ?? 0).toDisplayString();
      case 'shift-register': {
        if (!m.shiftVals) return null;
        return m.shiftVals.map((v) => v.toHexString()).join(' ');
      }
      case 'random':
        return m.rand ? Value.createKnown(widthOf(comp.attrs), m.rand.value).toDisplayString() : null;
      case 'ram': {
        const cur = m.memCurrent ?? -1;
        if (cur < 0 || !m.memMap) return null;
        return `0x${cur.toString(16)}: 0x${memGet(m.memMap, cur).toString(16)}`;
      }
      case 'rom': {
        const cur = m.memCurrent ?? -1;
        if (cur < 0) return null;
        const parsed = parseMemContents(attrStr(comp.attrs, 'contents', ''));
        if (!parsed) return null;
        return `0x${cur.toString(16)}: 0x${memGet(parsed.map, cur).toString(16)}`;
      }
      case 'keyboard':
        return m.kbdBuf !== undefined ? m.kbdBuf : null;
      case 'tty':
        return m.ttyLastRow ?? null;
      case 'joystick':
        return `${m.joyX ?? 0},${m.joyY ?? 0}`;
      case 'seven-segment':
      case 'hex-digit':
        return m.segSummary !== undefined ? `0x${m.segSummary.toString(16)}` : null;
      default:
        return null;
    }
  }

  // -------------------------------------------------------------------------
  // Immutable editing + undo / redo
  // -------------------------------------------------------------------------

  /**
   * Apply a change to the current circuit on a fresh clone.  Wires are
   * normalized (split at ports / deduplicated) before the project snapshot is
   * stored, previous snapshot pushed to undo and simulation refreshed.
   */
  mutate(
    label: string,
    fn: (project: ProjectData, circuit: CircuitData) => void,
  ): boolean {
    const prevProject = this.project;
    const prevCircuit = this.currentCircuitName;
    const prevSelComps = [...this.selComponents];
    const prevSelWires = [...this.selWires];

    const next = cloneProject(prevProject);
    let circuit = next.circuits.find((c) => c.name === prevCircuit);
    if (!circuit) {
      circuit = next.circuits[0];
      if (!circuit) return false;
    }
    fn(next, circuit);
    // Keep cached subcircuit interfaces in sync with circuit pins/appearances,
    // then normalize wires everywhere (instance ports may have moved).
    for (const c of next.circuits) {
      for (const comp of c.comps) refreshSubcircuitComp(comp, next);
    }
    for (const c of next.circuits) {
      try {
        c.wires = normalizeWires(c);
      } catch {
        /* keep wires as edited */
      }
    }

    this.project = next;
    const entry: UndoEntry = {
      label,
      project: prevProject,
      circuitName: prevCircuit,
      selComps: prevSelComps,
      selWires: prevSelWires,
    };
    const stack = [...this.undoStack, entry];
    if (stack.length > UNDO_LIMIT) stack.splice(0, stack.length - UNDO_LIMIT);
    this.undoStack = stack;
    this.redoStack = [];
    this.dirty = true;
    this.pruneSelection();
    this.recomputeSim();
    this.scheduleAutosave();
    return true;
  }

  private pruneSelection(): void {
    const c = this.currentCircuit;
    const compIds = new Set(c.comps.map((x) => x.id));
    const wireIds = new Set(c.wires.map((w) => w.id));
    const sc = this.selComponents.filter((id) => compIds.has(id));
    const sw = this.selWires.filter((id) => wireIds.has(id));
    if (sc.length !== this.selComponents.length) this.selComponents = sc;
    if (sw.length !== this.selWires.length) this.selWires = sw;
    if (sc.length === 0 && sw.length === 0 && this.selection === null) {
      this.selection = { kind: 'circuit', name: this.currentCircuitName };
    }
  }

  private restoreEntry(entry: UndoEntry): void {
    const exists = entry.project.circuits.some((c) => c.name === entry.circuitName);
    const circuitName = exists ? entry.circuitName : entry.project.circuits[0]?.name ?? 'main';
    this.project = entry.project;
    this.currentCircuitName = circuitName;
    this.dirty = true;
    const c = this.currentCircuit;
    const compIds = new Set(c.comps.map((x) => x.id));
    const wireIds = new Set(c.wires.map((w) => w.id));
    this.selComponents = entry.selComps.filter((id) => compIds.has(id));
    this.selWires = entry.selWires.filter((id) => wireIds.has(id));
    if (this.selComponents.length === 0 && this.selWires.length === 0) {
      this.selection = { kind: 'circuit', name: circuitName };
    }
    this.recomputeSim();
    this.scheduleAutosave();
  }

  undo(): void {
    const entry = this.undoStack[this.undoStack.length - 1];
    if (!entry) return;
    const entry2: UndoEntry = {
      label: entry.label,
      project: this.project,
      circuitName: this.currentCircuitName,
      selComps: [...this.selComponents],
      selWires: [...this.selWires],
    };
    this.undoStack = this.undoStack.slice(0, -1);
    this.redoStack = [...this.redoStack, entry2];
    this.restoreEntry(entry);
  }

  redo(): void {
    const entry = this.redoStack[this.redoStack.length - 1];
    if (!entry) return;
    const entry2: UndoEntry = {
      label: entry.label,
      project: this.project,
      circuitName: this.currentCircuitName,
      selComps: [...this.selComponents],
      selWires: [...this.selWires],
    };
    this.redoStack = this.redoStack.slice(0, -1);
    this.undoStack = [...this.undoStack, entry2];
    this.restoreEntry(entry);
  }

  // -------------------------------------------------------------------------
  // Selection & clipboard
  // -------------------------------------------------------------------------

  setSelection(comps: string[], wires: string[]): void {
    this.selComponents = comps;
    this.selWires = wires;
    if (comps.length === 0 && wires.length === 0) {
      if (this.selection === null) this.selection = { kind: 'circuit', name: this.currentCircuitName };
    } else {
      this.selection = null;
    }
  }

  clearSelection(): void {
    this.setSelection([], []);
  }

  selectAll(): void {
    const c = this.currentCircuit;
    if (c.comps.length === 0 && c.wires.length === 0) return;
    this.setSelection(
      c.comps.map((x) => x.id),
      c.wires.map((w) => w.id),
    );
  }

  copySelection(): boolean {
    const c = this.currentCircuit;
    const cs = new Set(this.selComponents);
    const ws = new Set(this.selWires);
    const comps = c.comps.filter((x) => cs.has(x.id)).map(cloneComp);
    const wires = c.wires.filter((w) => ws.has(w.id)).map((w) => ({ ...w }));
    if (comps.length === 0 && wires.length === 0) return false;
    this.clipboard = { comps, wires };
    return true;
  }

  cutSelection(): void {
    if (!this.copySelection()) return;
    this.deleteSelection();
  }

  deleteSelection(): void {
    const comps = new Set(this.selComponents);
    const wires = new Set(this.selWires);
    if (comps.size === 0 && wires.size === 0) return;
    const label = comps.size + wires.size > 1 ? 'Delete Selection' : comps.size === 1 ? 'Delete Component' : 'Delete Wire';
    const ok = this.mutate(label, (_p, c) => {
      c.comps = c.comps.filter((x) => !comps.has(x.id));
      c.wires = c.wires.filter((w) => !wires.has(w.id));
    });
    if (ok) this.setSelection([], []);
  }

  private pasteData(data: SimClipboard, dx: number, dy: number, label: string): void {
    if (data.comps.length === 0 && data.wires.length === 0) return;
    const newCompIds: string[] = [];
    const newWireIds: string[] = [];
    this.mutate(label, (_p, c) => {
      for (const comp of data.comps) {
        const copy: ComponentData = {
          id: newId('c'),
          lib: comp.lib,
          name: comp.name,
          x: comp.x + dx,
          y: comp.y + dy,
          attrs: { ...comp.attrs },
        };
        c.comps.push(copy);
        newCompIds.push(copy.id);
      }
      for (const w of data.wires) {
        const copy = makeWire(newId('w'), w.x1 + dx, w.y1 + dy, w.x2 + dx, w.y2 + dy);
        if (copy) {
          c.wires.push(copy);
          newWireIds.push(copy.id);
        }
      }
    });
    this.setSelection(newCompIds, newWireIds);
  }

  pasteClipboard(): void {
    const data = this.clipboard;
    if (!data) return;
    this.pasteData(data, 20, 20, 'Paste');
  }

  duplicateSelection(): void {
    const c = this.currentCircuit;
    const cs = new Set(this.selComponents);
    const ws = new Set(this.selWires);
    const comps = c.comps.filter((x) => cs.has(x.id)).map(cloneComp);
    const wires = c.wires.filter((w) => ws.has(w.id)).map((w) => ({ ...w }));
    this.pasteData({ comps, wires }, 20, 20, 'Duplicate');
  }

  moveSelection(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    const comps = new Set(this.selComponents);
    const wires = new Set(this.selWires);
    if (comps.size === 0 && wires.size === 0) return;
    this.mutate('Move Selection', (_p, c) => {
      for (const comp of c.comps) {
        if (comps.has(comp.id)) {
          comp.x += dx;
          comp.y += dy;
        }
      }
      for (const w of c.wires) {
        if (wires.has(w.id)) {
          w.x1 += dx;
          w.y1 += dy;
          w.x2 += dx;
          w.y2 += dy;
        }
      }
    });
  }

  reorderSelection(mode: 'up' | 'down' | 'top' | 'bottom'): void {
    const sel = new Set(this.selComponents);
    if (sel.size === 0) return;
    const labels: Record<typeof mode, string> = {
      up: 'Raise Selection',
      down: 'Lower Selection',
      top: 'Raise To Top',
      bottom: 'Lower To Bottom',
    };
    this.mutate(labels[mode], (_p, c) => {
      const comps = c.comps;
      if (mode === 'top') {
        c.comps = [...comps.filter((x) => !sel.has(x.id)), ...comps.filter((x) => sel.has(x.id))];
      } else if (mode === 'bottom') {
        c.comps = [...comps.filter((x) => sel.has(x.id)), ...comps.filter((x) => !sel.has(x.id))];
      } else if (mode === 'up') {
        for (let i = comps.length - 2; i >= 0; i--) {
          if (sel.has(comps[i].id) && !sel.has(comps[i + 1].id)) {
            const t = comps[i];
            comps[i] = comps[i + 1];
            comps[i + 1] = t;
          }
        }
      } else {
        for (let i = 1; i < comps.length; i++) {
          if (sel.has(comps[i].id) && !sel.has(comps[i - 1].id)) {
            const t = comps[i];
            comps[i] = comps[i - 1];
            comps[i - 1] = t;
          }
        }
      }
    });
  }

  // -------------------------------------------------------------------------
  // Components / attributes
  // -------------------------------------------------------------------------

  placeComponent(tool: ToolId, x: number, y: number): string | null {
    const pl = TOOL_PLACEMENTS[tool];
    if (!pl) return null;
    const comp = makeComponent(pl.lib, pl.name, x, y, pl.overrides ?? {});
    if (!comp) return null;
    const ok = this.mutate(`Add ${pl.name}`, (_p, c) => {
      c.comps.push(comp);
    });
    if (!ok) return null;
    this.selectedTool = 'edit';
    this.setSelection([comp.id], []);
    return comp.id;
  }

  changeAttr(compId: string, name: string, raw: AttrValue): boolean {
    const comp = this.currentCircuit.comps.find((x) => x.id === compId);
    if (!comp) return false;
    const nextAttrs = applyAttrEdit(comp, name, raw);
    if (!nextAttrs) return false;
    let same = true;
    const keys = new Set([...Object.keys(comp.attrs), ...Object.keys(nextAttrs)]);
    for (const k of keys) {
      if (comp.attrs[k] !== nextAttrs[k]) {
        same = false;
        break;
      }
    }
    if (same) return true;
    const label = attrDefOf(comp, name)?.label ?? name;
    this.mutate(`Change ${label}`, (_p, c) => {
      const target = c.comps.find((x) => x.id === compId);
      if (target) target.attrs = nextAttrs;
    });
    return true;
  }

  circuitAttr(name: string, fallback = ''): string {
    const v = this.currentCircuit.attrs?.[name];
    if (v === undefined || v === null) return fallback;
    return String(v);
  }

  changeCircuitAttr(name: 'clabel' | 'clabelup' | 'clabelfont', value: string): boolean {
    const cur = this.currentCircuit;
    const old = cur.attrs?.[name];
    if (old === value || (old === undefined && value === '')) return false;
    this.mutate('Change Circuit Attribute', (_p, c) => {
      c.attrs = { ...(c.attrs ?? {}), [name]: value };
    });
    return true;
  }

  // -------------------------------------------------------------------------
  // Subcircuits, text labels and circuit management (Milestone 3)
  // -------------------------------------------------------------------------

  /** Whether any circuit instantiates the named circuit as a subcircuit. */
  circuitIsReferenced(name: string): boolean {
    return this.project.circuits.some((c) => c.comps.some((x) => x.lib === LIB_SUBCIRCUIT && x.name === name));
  }

  /** Place a subcircuit instance of `targetName` in the current circuit. */
  placeSubcircuit(targetName: string, x: number, y: number): string | null {
    const target = this.project.circuits.find((c) => c.name === targetName);
    if (!target) return null;
    if (targetName === this.currentCircuitName) {
      this.notify('A circuit cannot contain itself as a subcircuit');
      return null;
    }
    const comp: ComponentData = {
      id: newId('c'),
      lib: LIB_SUBCIRCUIT,
      name: targetName,
      x,
      y,
      attrs: {
        facing: 'east',
        label: '',
        labelloc: 'north',
        labelfont: DEFAULT_FONT,
        ...subcircuitInstanceAttrs(target),
      },
    };
    const ok = this.mutate(`Add ${targetName}`, (_p, c) => {
      c.comps.push(comp);
    });
    if (!ok) return null;
    this.pendingSubcircuit = null;
    this.selectedTool = 'edit';
    this.setSelection([comp.id], []);
    return comp.id;
  }

  /** Place a Text label component at a point (Text tool); text starts empty for inline editing. */
  placeText(x: number, y: number): string | null {
    const comp = makeComponent(LIB_BASE, 'Text', x, y, { text: '' });
    if (!comp) return null;
    const ok = this.mutate('Add Text', (_p, c) => {
      c.comps.push(comp);
    });
    if (!ok) return null;
    this.selectedTool = 'edit';
    this.setSelection([comp.id], []);
    return comp.id;
  }

  /** Project > Add Circuit... */
  addCircuit(): string | null {
    let n = 1;
    let name = `circuit${n}`;
    while (this.project.circuits.some((c) => c.name === name)) {
      n++;
      name = `circuit${n}`;
    }
    const ok = this.mutate('Add Circuit', (p) => {
      p.circuits.push({ name, wires: [], comps: [] });
    });
    if (!ok) return null;
    this.switchCircuit(name);
    this.notify(`Circuit "${name}" added — add Pins to define its interface`);
    return name;
  }

  /** Rename a circuit, updating subcircuit instances and the main pointer. */
  renameCircuit(oldName: string, rawNewName: string): boolean {
    const newName = rawNewName.trim();
    if (!newName) {
      this.notify('Circuit name cannot be empty');
      return false;
    }
    if (newName === oldName) return true;
    if (this.project.circuits.some((c) => c.name === newName)) {
      this.notify(`A circuit named "${newName}" already exists`);
      return false;
    }
    const wasCurrent = this.currentCircuitName === oldName;
    const ok = this.mutate('Rename Circuit', (p) => {
      const c = p.circuits.find((x) => x.name === oldName);
      if (c) c.name = newName;
      if (p.main === oldName) p.main = newName;
      for (const circ of p.circuits) {
        for (const comp of circ.comps) {
          if (comp.lib === LIB_SUBCIRCUIT && comp.name === oldName) comp.name = newName;
        }
      }
    });
    if (!ok) return false;
    if (this.memoryByCircuit.has(oldName)) {
      this.memoryByCircuit.set(newName, this.memoryByCircuit.get(oldName)!);
      this.memoryByCircuit.delete(oldName);
    }
    if (wasCurrent) {
      this.currentCircuitName = newName;
      this.selection = { kind: 'circuit', name: newName };
    }
    this.recomputeSim();
    return true;
  }

  /** Remove a circuit (blocked while referenced by subcircuit instances). */
  deleteCircuit(name: string): boolean {
    if (this.project.circuits.length <= 1) {
      this.notify('A project needs at least one circuit');
      return false;
    }
    if (this.circuitIsReferenced(name)) {
      this.notify(`"${name}" is used as a subcircuit — remove its instances first`);
      return false;
    }
    const wasCurrent = this.currentCircuitName === name;
    const ok = this.mutate('Remove Circuit', (p) => {
      p.circuits = p.circuits.filter((c) => c.name !== name);
      if (p.main === name) p.main = p.circuits[0]?.name ?? 'main';
    });
    if (!ok) return false;
    this.memoryByCircuit.delete(name);
    if (wasCurrent) {
      const fallback = this.project.main;
      this.memoryByCircuit.set(name, this.simMemory);
      this.currentCircuitName = fallback;
      this.simMemory = this.memoryByCircuit.get(fallback) ?? newMemory();
      this.selection = { kind: 'circuit', name: fallback };
      this.lvResetSelectionAfterDelete(fallback);
    }
    this.recomputeSim();
    return true;
  }

  private lvResetSelectionAfterDelete(name: string): void {
    this.selComponents = [];
    this.selWires = [];
    this.selection = { kind: 'circuit', name };
  }

  setMainCircuit(name: string): boolean {
    if (!this.project.circuits.some((c) => c.name === name)) return false;
    if (this.project.main === name) return true;
    return this.mutate('Set Main Circuit', (p) => {
      p.main = name;
    });
  }

  moveCircuit(name: string, dir: -1 | 1): boolean {
    const idx = this.project.circuits.findIndex((c) => c.name === name);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= this.project.circuits.length) return false;
    return this.mutate(dir < 0 ? 'Move Circuit Up' : 'Move Circuit Down', (p) => {
      const [item] = p.circuits.splice(idx, 1);
      p.circuits.splice(target, 0, item);
    });
  }

  /** Store (or clear, with null) the current circuit's custom appearance. */
  setAppearanceSpec(spec: AppearanceSpec | null, label = 'Edit Appearance'): boolean {
    const cur = this.currentCircuit;
    const nextText = spec ? JSON.stringify(spec) : '';
    if ((cur.attrs?.__appearance ?? '') === nextText) return false;
    return this.mutate(label, (_p, c) => {
      c.attrs = { ...(c.attrs ?? {}), __appearance: nextText };
    });
  }

  /** Project > Revert To Default Appearance for the current circuit. */
  revertAppearance(): boolean {
    const cur = this.currentCircuit;
    if (!cur.attrs?.__appearance && !cur.attrs?.__appearRaw) {
      this.notify('This circuit already uses the default appearance');
      return false;
    }
    return this.mutate('Revert To Default Appearance', (_p, c) => {
      const attrs = { ...(c.attrs ?? {}) };
      delete attrs.__appearance;
      delete attrs.__appearRaw;
      c.attrs = attrs;
    });
  }

  // -------------------------------------------------------------------------
  // Wires
  // -------------------------------------------------------------------------

  addWires(segments: { x1: number; y1: number; x2: number; y2: number }[], select = true): boolean {
    const cur = this.currentCircuit;
    const sameSeg = (a: { x1: number; y1: number; x2: number; y2: number }, b: { x1: number; y1: number; x2: number; y2: number }) =>
      (a.x1 === b.x1 && a.y1 === b.y1 && a.x2 === b.x2 && a.y2 === b.y2) ||
      (a.x1 === b.x2 && a.y1 === b.y2 && a.x2 === b.x1 && a.y2 === b.y1);
    const unique: { x1: number; y1: number; x2: number; y2: number }[] = [];
    for (const s of segments) {
      // Only orthogonal, non-empty segments are valid Logisim wires.
      if (s.x1 !== s.x2 && s.y1 !== s.y2) continue;
      if (s.x1 === s.x2 && s.y1 === s.y2) continue;
      if (cur.wires.some((w) => sameSeg(w, s))) continue;
      if (unique.some((u) => sameSeg(u, s))) continue;
      unique.push(s);
    }
    if (unique.length === 0) return false;
    const ids: string[] = [];
    const ok = this.mutate('Add Wire', (_p, c) => {
      for (const s of unique) {
        const w = makeWire(newId('w'), s.x1, s.y1, s.x2, s.y2);
        if (!w) continue;
        c.wires.push(w);
        ids.push(w.id);
      }
    });
    if (!ok) return false;
    if (select) this.setSelection([], ids);
    return true;
  }

  moveWireEndpoint(wireId: string, end: 'start' | 'end', nx: number, ny: number): void {
    let newIds: string[] = [];
    this.mutate('Move Wire', (_p, c) => {
      const idx = c.wires.findIndex((o) => o.id === wireId);
      if (idx < 0) return;
      const w = c.wires[idx];
      const fixed = end === 'start' ? { x: w.x2, y: w.y2 } : { x: w.x1, y: w.y1 };
      const horiz = w.y1 === w.y2;
      const segs: [number, number, number, number][] = [];
      if (fixed.x === nx && fixed.y === ny) {
        // dragged onto the fixed end: wire collapses away
      } else if (fixed.x === nx || fixed.y === ny) {
        segs.push([fixed.x, fixed.y, nx, ny]);
      } else if (horiz) {
        segs.push([fixed.x, fixed.y, nx, fixed.y], [nx, fixed.y, nx, ny]);
      } else {
        segs.push([fixed.x, fixed.y, fixed.x, ny], [fixed.x, ny, nx, ny]);
      }
      c.wires.splice(idx, 1);
      let first = true;
      for (const s of segs) {
        const seg = makeWire(first ? w.id : newId('w'), s[0], s[1], s[2], s[3]);
        first = false;
        if (seg) {
          c.wires.push(seg);
          newIds.push(seg.id);
        }
      }
    });
    this.setSelection([], newIds);
  }

  addVertexAt(wireId: string, x: number, y: number): boolean {
    const orig = this.currentCircuit.wires.find((o) => o.id === wireId);
    if (!orig) return false;
    const horiz = orig.y1 === orig.y2;
    if (horiz) {
      if (y !== orig.y1) return false;
      if (!(x > Math.min(orig.x1, orig.x2) && x < Math.max(orig.x1, orig.x2))) return false;
    } else {
      if (x !== orig.x1) return false;
      if (!(y > Math.min(orig.y1, orig.y2) && y < Math.max(orig.y1, orig.y2))) return false;
    }
    const ids: string[] = [];
    const ok = this.mutate('Add Vertex', (_p, c) => {
      const idx = c.wires.findIndex((o) => o.id === wireId);
      if (idx < 0) return;
      const w = c.wires[idx];
      const w1 = makeWire(w.id, w.x1, w.y1, x, y);
      const w2 = makeWire(newId('w'), x, y, w.x2, w.y2);
      if (!w1 || !w2) return;
      c.wires.splice(idx, 1, w1, w2);
      ids.push(w1.id, w2.id);
    });
    if (ok && ids.length === 2) this.setSelection([], ids);
    return ok && ids.length === 2;
  }

  private findVertexMerge(
    circuit: CircuitData,
    w: WireData,
  ): { end: 'start' | 'end'; otherId: string } | null {
    const wHoriz = w.y1 === w.y2;
    const ends: { end: 'start' | 'end'; vx: number; vy: number }[] = [
      { end: 'start', vx: w.x1, vy: w.y1 },
      { end: 'end', vx: w.x2, vy: w.y2 },
    ];
    for (const e of ends) {
      for (const o of circuit.wires) {
        if (o.id === w.id) continue;
        const oHoriz = o.y1 === o.y2;
        if (wHoriz !== oHoriz) continue;
        const touches = (o.x1 === e.vx && o.y1 === e.vy) || (o.x2 === e.vx && o.y2 === e.vy);
        if (touches) return { end: e.end, otherId: o.id };
      }
    }
    return null;
  }

  removeVertexAt(wireId: string, end: 'start' | 'end'): boolean {
    let mergedIds: string[] = [];
    let ok = false;
    this.mutate('Remove Vertex', (_p, c) => {
      const w = c.wires.find((o) => o.id === wireId);
      if (!w) return;
      const vx = end === 'start' ? w.x1 : w.x2;
      const vy = end === 'start' ? w.y1 : w.y2;
      const ax = end === 'start' ? w.x2 : w.x1;
      const ay = end === 'start' ? w.y2 : w.y1;
      let other: WireData | undefined;
      for (const o of c.wires) {
        if (o.id === w.id) continue;
        if ((o.y1 === o.y2) !== (w.y1 === w.y2)) continue;
        if ((o.x1 === vx && o.y1 === vy) || (o.x2 === vx && o.y2 === vy)) {
          other = o;
          break;
        }
      }
      if (!other) return;
      const bx = other.x1 === vx && other.y1 === vy ? other.x2 : other.x1;
      const by = other.x1 === vx && other.y1 === vy ? other.y2 : other.y1;
      c.wires = c.wires.filter((o) => o.id !== w.id && o.id !== other!.id);
      if (!(ax === bx && ay === by)) {
        const merged = makeWire(w.id, ax, ay, bx, by);
        if (merged) {
          c.wires.push(merged);
          mergedIds = [merged.id];
        }
      }
      ok = true;
    });
    if (ok) this.setSelection([], mergedIds);
    return ok;
  }

  /** Wire selected wire's interior vertex (used by Edit > Add Vertex). */
  primaryAddVertex(): void {
    const w = this.currentCircuit.wires.find((x) => x.id === this.selWires[0]);
    if (!w) return;
    const horiz = w.y1 === w.y2;
    const lo = horiz ? Math.min(w.x1, w.x2) : Math.min(w.y1, w.y2);
    const hi = horiz ? Math.max(w.x1, w.x2) : Math.max(w.y1, w.y2);
    const len = hi - lo;
    if (len < 20) return;
    let off = Math.floor(len / 20) * 10;
    if (off >= len) off = Math.floor((len - 10) / 10) * 10;
    if (off <= 0 || off >= len) return;
    if (horiz) this.addVertexAt(w.id, lo + off, w.y1);
    else this.addVertexAt(w.id, w.x1, lo + off);
  }

  /** Merge the selected wire at its first removable vertex. */
  primaryRemoveVertex(): void {
    const w = this.currentCircuit.wires.find((x) => x.id === this.selWires[0]);
    if (!w) return;
    const m = this.findVertexMerge(this.currentCircuit, w);
    if (m) this.removeVertexAt(w.id, m.end);
  }

  // -------------------------------------------------------------------------
  // Files: new / open / save / recent / autosave
  // -------------------------------------------------------------------------

  private resetProject(project: ProjectData, name: string, hasFile: boolean): void {
    this.stopTicker();
    this.ticksEnabled = false;
    this.project = project;
    this.projectName = name;
    this.hasFile = hasFile;
    this.dirty = false;
    const main = project.circuits.find((c) => c.name === project.main);
    this.currentCircuitName = main?.name ?? project.circuits[0]?.name ?? 'main';
    this.undoStack = [];
    this.redoStack = [];
    this.selComponents = [];
    this.selWires = [];
    this.clipboard = null;
    this.selection = { kind: 'circuit', name: this.currentCircuitName };
    this.simMemory = newMemory();
    this.memoryByCircuit = new Map();
    this.simEnabled = true;
    this.openMenu = null;
    this.mobileMenuOpen = false;
    this.mobileDrawerOpen = false;
    this.recomputeSim();
    this.persist();
  }

  private confirmDiscard(message: string): boolean {
    if (!this.dirty) return true;
    if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true;
    return window.confirm(message);
  }

  newProject(): boolean {
    if (!this.confirmDiscard('Discard unsaved changes and create a new project?')) return false;
    this.resetProject(createEmptyProject('main'), 'Untitled', false);
    this.scheduleAutosave();
    return true;
  }

  closeProject(): boolean {
    if (!this.confirmDiscard('Close this project and discard unsaved changes?')) return false;
    this.resetProject(createEmptyProject('main'), 'Untitled', false);
    this.scheduleAutosave();
    this.notify('Project closed');
    return true;
  }

  openCircText(text: string, fileName: string): boolean {
    let parsed;
    try {
      parsed = parseCirc(text);
    } catch (err) {
      this.notify(`Could not open ${fileName}: ${err instanceof Error ? err.message : 'invalid file'}`);
      return false;
    }
    const problems = validateProject(parsed.project);
    if (problems.length > 0) {
      this.notify(`Could not open ${fileName}: ${problems[0]}`);
      return false;
    }
    const base = fileName.replace(/^.*[\\/]/, '').replace(/\.(circ|xml)$/i, '').trim() || 'Untitled';
    this.resetProject(parsed.project, base, true);
    // Mark lossy imports dirty so saving never silently discards skips.
    if (parsed.skipped > 0) this.dirty = true;
    this.rememberRecent(base, text);
    this.scheduleAutosave();
    if (parsed.skipped > 0) {
      this.notify(`Opened ${fileName} — skipped ${parsed.warnings.join(', ')}`);
    } else {
      this.notify(`Opened ${fileName}`);
    }
    return true;
  }

  saveProject(): void {
    if (!this.hasFile) {
      this.openDialog('saveAs');
      return;
    }
    const xml = serializeCirc(this.project);
    downloadCirc(this.projectName, xml);
    this.dirty = false;
    this.rememberRecent(this.projectName, xml);
    this.scheduleAutosave();
    this.notify(`Saved ${this.projectName}.circ`);
  }

  saveProjectAs(rawName: string): boolean {
    const cleaned = rawName
      .trim()
      .replace(/\.circ$/i, '')
      .replace(/[\\/:*?"<>|]/g, '-')
      .trim();
    if (!cleaned) {
      this.notify('Please enter a project name');
      return false;
    }
    this.projectName = cleaned;
    this.hasFile = true;
    this.saveProject();
    return true;
  }

  private rememberRecent(name: string, xml: string): void {
    const next: RecentFile[] = [
      { name, savedAt: Date.now(), xml },
      ...this.recent.filter((r) => r.name !== name),
    ].slice(0, 6);
    this.recent = next;
    saveRecentList(next);
  }

  openRecent(name: string): void {
    const r = this.recent.find((x) => x.name === name);
    if (!r) {
      this.notify('That recent file is no longer available');
      return;
    }
    this.openCircText(r.xml, `${r.name}.circ`);
  }

  private scheduleAutosave(): void {
    if (this.autosaveTimer !== undefined) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = setTimeout(() => {
      this.autosaveTimer = undefined;
      void this.persistAutosaveNow();
    }, 450);
  }

  /** Prompt the PWA install flow when the browser offered it. */
  async installApp(): Promise<boolean> {
    if (!this.deferredInstallPrompt) return false;
    try {
      await this.deferredInstallPrompt.prompt();
    } catch {
      /* dismissed */
    }
    this.deferredInstallPrompt = null;
    this.installAvailable = false;
    return true;
  }

  private async persistAutosaveNow(): Promise<void> {
    const snapshot = cloneProject(this.project);
    await saveAutosave({ name: this.projectName, project: snapshot, savedAt: Date.now() });
    try {
      this.tabChannel?.postMessage({ type: 'autosave', from: this.ownTabId, at: Date.now() });
    } catch {
      /* channel unavailable */
    }
  }

  private async flushAutosave(): Promise<void> {
    if (this.autosaveTimer !== undefined) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = undefined;
    }
    await this.persistAutosaveNow();
  }

  private async hydrateAutosave(): Promise<void> {
    let rec;
    try {
      rec = await loadAutosave();
    } catch {
      return;
    }
    if (!rec || !rec.project || !Array.isArray(rec.project.circuits) || rec.project.circuits.length === 0) return;
    if (this.dirty || this.undoStack.length > 0) return;
    const pristine =
      this.projectName === 'Untitled' &&
      this.project.circuits.every((c) => c.comps.length === 0 && c.wires.length === 0);
    if (!pristine) return;
    const problems = validateProject(rec.project);
    if (problems.length > 0) return;
    const hasContent = rec.project.circuits.some((c) => c.comps.length > 0 || c.wires.length > 0);
    this.resetProject(rec.project, rec.name || 'Untitled', false);
    this.dirty = false;
    if (hasContent) this.notify('Restored your last session');
  }

  // -------------------------------------------------------------------------
  // View / preferences
  // -------------------------------------------------------------------------

  setZoom(z: number): void {
    this.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
    this.persist();
  }

  zoomIn(): void {
    const next = ZOOM_OPTIONS.find((z) => z > this.zoom + 0.5);
    if (next !== undefined) this.setZoom(next);
  }

  zoomOut(): void {
    const prev = [...ZOOM_OPTIONS].reverse().find((z) => z < this.zoom - 0.5);
    if (prev !== undefined) this.setZoom(prev);
  }

  resetView(): void {
    this.zoom = 100;
    this.panX = 0;
    this.panY = 0;
    this.persist();
  }

  toggleGrid(): void {
    this.showGrid = !this.showGrid;
    this.persist();
  }

  openDialog(id: Exclude<DialogId, null>): void {
    this.openMenu = null;
    this.mobileMenuOpen = false;
    this.dialog = id;
  }

  notify(message: string): void {
    this.toast = message;
    if (this.toastTimer !== undefined) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toast = null;
      this.toastTimer = undefined;
    }, 3200);
  }

  persist(): void {
    try {
      const prefs: PersistedPrefs = {
        showGrid: this.showGrid,
        zoom: this.zoom,
        leftWidth: this.leftWidth,
        treeFlex: this.treeFlex,
        attrFlex: this.attrFlex,
        expanded: this.expanded,
        tickFrequency: this.tickFrequency,
      };
      localStorage.setItem(STORE_KEY, JSON.stringify(prefs));
    } catch {
      /* ignore */
    }
  }
}

export const app = new AppState();

// Re-export a few helpers used by menus/actions without deep imports.
export { DEFAULT_FONT, attrNum, locKey, type Loc };

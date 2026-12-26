// Global application state (Svelte 5 runes).
// Mirrors the shape of a classic Logisim 2.7.2 project window.

export type ToolId = 'poke' | 'edit' | 'text' | 'pin-in' | 'pin-out' | 'not' | 'and' | 'or';
export type ExplorerView = 'toolbox' | 'simulation';
export type EditorView = 'layout' | 'appearance';
export type DialogId = 'about' | 'preferences' | null;

export type TreeSelection =
  | { kind: 'project' }
  | { kind: 'circuit'; name: string }
  | { kind: 'library'; id: string }
  | { kind: 'tool'; library: string; name: string };

/** Zoom steps offered by the spinner in Logisim's zoom control (Frame.ZOOM_OPTIONS). */
export const ZOOM_OPTIONS = [20, 50, 75, 100, 133, 150, 200, 250, 300, 400] as const;

export const MIN_ZOOM = 20;
export const MAX_ZOOM = 400;

const STORE_KEY = 'mahdilogisim.prefs';

interface PersistedPrefs {
  showGrid?: boolean;
  zoom?: number;
  leftWidth?: number;
  treeFlex?: number;
  attrFlex?: number;
  expanded?: Record<string, boolean>;
}

export class AppState {
  // Project identity
  projectName = $state('Untitled');
  dirty = $state(false);
  currentCircuit = $state('main');
  circuits = $state<{ name: string }[]>([{ name: 'main' }]);

  // Editing state
  selectedTool = $state<ToolId>('poke');
  explorerView = $state<ExplorerView>('toolbox');
  editorView = $state<EditorView>('layout');

  // Explorer tree
  expanded = $state<Record<string, boolean>>({ project: true });
  selection = $state<TreeSelection | null>(null);

  // Menus / dialogs
  openMenu = $state<string | null>(null);
  dialog = $state<DialogId>(null);

  // Simulation (menu state for M0 — the engine arrives in M1)
  simEnabled = $state(true);
  ticksEnabled = $state(false);
  tickFrequency = $state(1);

  // Canvas view
  zoom = $state(100);
  showGrid = $state(true);
  panX = $state(0);
  panY = $state(0);

  // Desktop split geometry (px)
  leftWidth = $state(244);
  treeFlex = $state(310);
  attrFlex = $state(333);

  // Mobile shell
  mobileDrawerOpen = $state(false);
  mobileDrawerTab = $state<'explorer' | 'attributes'>('explorer');
  mobileMenuOpen = $state(false);

  // Toast message
  toast = $state<string | null>(null);
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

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
      }
    } catch {
      /* storage unavailable (private mode) — keep defaults */
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => this.persist());
    }
  }

  get projectLabel(): string {
    return this.projectName + (this.dirty ? '*' : '');
  }

  get windowTitle(): string {
    return `MahdiLogisim: ${this.currentCircuit} of ${this.projectLabel}`;
  }

  get zoomLabel(): string {
    if (this.zoom > 10) return `${Math.round(this.zoom)}%`;
    return `${Math.round(this.zoom * 100) / 100}%`;
  }

  isExpanded(id: string): boolean {
    return !!this.expanded[id];
  }

  toggleExpanded(id: string): void {
    this.expanded = { ...this.expanded, [id]: !this.expanded[id] };
    this.persist();
  }

  selectTool(id: ToolId): void {
    this.selectedTool = id;
    this.openMenu = null;
  }

  selectNode(sel: TreeSelection | null): void {
    this.selection = sel;
    if (sel?.kind === 'tool') {
      // Toolbox rows describe tools; actual tool activation lands with M1.
    }
  }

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
    }, 2800);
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
      };
      localStorage.setItem(STORE_KEY, JSON.stringify(prefs));
    } catch {
      /* ignore */
    }
  }
}

export const app = new AppState();

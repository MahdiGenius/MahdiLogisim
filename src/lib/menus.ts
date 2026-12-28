// Menu structure of classic Logisim 2.7.2 (English).
// Labels, ordering and accelerators mirror resources/logisim/en/menu.properties
// and the Menu{File,Edit,Project,Simulate,Window,Help} classes.

import type { AppState } from './state.svelte';
import { formatHz } from './actions';

export interface MenuItemDef {
  kind?: 'item' | 'separator' | 'submenu';
  label?: string;
  accel?: string;
  disabled?: boolean;
  checked?: boolean;
  radio?: boolean;
  items?: MenuItemDef[];
  action?: string;
}

export interface MenuDef {
  id: string;
  label: string;
  items: MenuItemDef[];
}

const SEP: MenuItemDef = { kind: 'separator' };

/** Simulator.TICK_FREQUENCIES from MenuSimulate.java (highest → lowest). */
export const TICK_FREQUENCIES = [
  4096, 2048, 1024, 512, 256, 128, 64, 32, 16, 8, 4, 2, 1, 0.5, 0.25,
] as const;

export const tickFrequencyLabel = formatHz;

export function buildMenus(app: AppState): MenuDef[] {
  const cur = app.currentCircuit;
  const hasItems = cur.comps.length > 0 || cur.wires.length > 0;
  const hasSel = app.hasSelection;
  const hasCompSel = app.selComponents.length > 0;

  const recentItems: MenuItemDef[] =
    app.recent.length === 0
      ? [{ label: '(None)', disabled: true }]
      : app.recent.map((r) => ({
          label: `${r.name}.circ`,
          action: `file.openRecent:${encodeURIComponent(r.name)}`,
        }));

  return [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'New', accel: 'Ctrl+N', action: 'file.new' },
        { label: 'Open...', accel: 'Ctrl+O', action: 'file.open' },
        {
          label: 'Open Recent',
          kind: 'submenu',
          items: recentItems,
        },
        SEP,
        { label: 'Close', accel: 'Ctrl+Shift+W', action: 'file.close' },
        { label: 'Save', accel: 'Ctrl+S', action: 'file.save' },
        { label: 'Save As...', accel: 'Ctrl+Shift+S', action: 'file.saveAs' },
        SEP,
        { label: 'Export Image...', action: 'file.exportImage' },
        { label: 'Share Project...', action: 'file.share' },
        { label: 'Share Image...', action: 'file.shareImage' },
        { label: 'Print...', accel: 'Ctrl+P', action: 'file.print' },
        SEP,
        { label: 'Preferences...', action: 'file.preferences' },
        { label: 'Install App', disabled: !app.installAvailable, action: 'file.install' },
        SEP,
        { label: 'Exit', accel: 'Ctrl+Q', action: 'file.exit' },
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: [
        {
          label: app.canUndo ? `Undo ${app.undoLabel}` : "Can't Undo",
          accel: 'Ctrl+Z',
          disabled: !app.canUndo,
          action: 'edit.undo',
        },
        {
          label: app.canRedo ? `Redo ${app.redoLabel}` : "Can't Redo",
          accel: 'Ctrl+Y',
          disabled: !app.canRedo,
          action: 'edit.redo',
        },
        SEP,
        { label: 'Cut', accel: 'Ctrl+X', disabled: !hasSel, action: 'edit.cut' },
        { label: 'Copy', accel: 'Ctrl+C', disabled: !hasSel, action: 'edit.copy' },
        { label: 'Paste', accel: 'Ctrl+V', disabled: !app.canPaste, action: 'edit.paste' },
        SEP,
        { label: 'Delete', accel: 'Delete', disabled: !hasSel, action: 'edit.delete' },
        { label: 'Duplicate', accel: 'Ctrl+D', disabled: !hasSel, action: 'edit.duplicate' },
        { label: 'Select All', accel: 'Ctrl+A', disabled: !hasItems, action: 'edit.selectAll' },
        SEP,
        {
          label: 'Raise Selection',
          accel: 'Ctrl+Up',
          disabled: !hasCompSel,
          action: 'edit.raise',
        },
        {
          label: 'Lower Selection',
          accel: 'Ctrl+Down',
          disabled: !hasCompSel,
          action: 'edit.lower',
        },
        {
          label: 'Raise To Top',
          accel: 'Ctrl+Shift+Up',
          disabled: !hasCompSel,
          action: 'edit.raiseTop',
        },
        {
          label: 'Lower To Bottom',
          accel: 'Ctrl+Shift+Down',
          disabled: !hasCompSel,
          action: 'edit.lowerBottom',
        },
        SEP,
        { label: 'Add Vertex', disabled: !app.canAddVertex, action: 'edit.addVertex' },
        { label: 'Remove Vertex', disabled: !app.canRemoveVertex, action: 'edit.removeVertex' },
      ],
    },
    {
      id: 'project',
      label: 'Project',
      items: [
        { label: 'Add Circuit...', action: 'project.addCircuit' },
        {
          label: 'Load Library',
          kind: 'submenu',
          items: [
            { label: 'Built-in Library...', action: 'project.loadBuiltin' },
            { label: 'Logisim Library...', action: 'project.loadLogisim' },
            { label: 'JAR Library...', action: 'project.loadJar' },
          ],
        },
        { label: 'Unload Libraries...', action: 'project.unloadLibraries' },
        SEP,
        {
          label: 'Move Circuit Up',
          disabled: app.circuits.findIndex((c) => c.name === app.currentCircuitName) <= 0,
          action: 'project.moveCircuitUp',
        },
        {
          label: 'Move Circuit Down',
          disabled:
            app.circuits.findIndex((c) => c.name === app.currentCircuitName) >= app.circuits.length - 1,
          action: 'project.moveCircuitDown',
        },
        {
          label: 'Set As Main Circuit',
          disabled: app.project.main === app.currentCircuitName,
          action: 'project.setMain',
        },
        {
          label: 'Remove Circuit',
          disabled:
            app.circuits.length <= 1 || app.circuitIsReferenced(app.currentCircuitName),
          action: 'project.removeCircuit',
        },
        {
          label: 'Revert To Default Appearance',
          disabled: !app.currentCircuit.attrs?.__appearance && !app.currentCircuit.attrs?.__appearRaw,
          action: 'project.revertAppearance',
        },
        SEP,
        {
          label: 'View Toolbox',
          checked: app.explorerView === 'toolbox',
          action: 'project.viewToolbox',
        },
        {
          label: 'View Simulation Tree',
          checked: app.explorerView === 'simulation',
          action: 'project.viewSimulation',
        },
        {
          label: 'Edit Circuit Layout',
          checked: app.editorView === 'layout',
          action: 'project.editLayout',
        },
        {
          label: 'Edit Circuit Appearance',
          checked: app.editorView === 'appearance',
          action: 'project.editAppearance',
        },
        SEP,
        { label: 'Analyze Circuit', action: 'project.analyze' },
        { label: 'Get Circuit Statistics', action: 'project.stats' },
        SEP,
        { label: 'Options...', action: 'project.options' },
      ],
    },
    {
      id: 'simulate',
      label: 'Simulate',
      items: [
        {
          label: 'Simulation Enabled',
          accel: 'Ctrl+E',
          checked: app.simEnabled,
          action: 'sim.toggleRun',
        },
        { label: 'Reset Simulation', accel: 'Ctrl+R', action: 'sim.reset' },
        {
          label: 'Step Simulation',
          accel: 'Ctrl+I',
          disabled: app.simEnabled,
          action: 'sim.step',
        },
        SEP,
        { label: 'Go Out To State', kind: 'submenu', disabled: true, items: [] },
        { label: 'Go In To State', kind: 'submenu', disabled: true, items: [] },
        SEP,
        { label: 'Tick Once', accel: 'Ctrl+T', action: 'sim.tickOnce' },
        {
          label: 'Ticks Enabled',
          accel: 'Ctrl+K',
          checked: app.ticksEnabled,
          action: 'sim.toggleTicks',
        },
        {
          label: 'Tick Frequency',
          kind: 'submenu',
          items: TICK_FREQUENCIES.map((f) => ({
            label: tickFrequencyLabel(f),
            checked: Math.abs(app.tickFrequency - f) < 1e-9,
            radio: true,
            action: `sim.freq:${f}`,
          })),
        },
        SEP,
        { label: 'Logging...', action: 'sim.logging' },
      ],
    },
    {
      id: 'window',
      label: 'Window',
      items: [{ label: app.windowTitle, action: 'window.focus' }],
    },
    {
      id: 'help',
      label: 'Help',
      items: [
        { label: 'Tutorial', action: 'help.tutorial' },
        { label: "User's Guide", action: 'help.guide' },
        { label: 'Library Reference', action: 'help.library' },
        SEP,
        { label: 'About...', action: 'help.about' },
      ],
    },
  ];
}

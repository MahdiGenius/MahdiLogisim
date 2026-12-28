// Central dispatcher for menu actions (Milestone 1).

import type { AppState } from './state.svelte';
import { exportImage, pickCircFile, printCircuit, shareCirc, shareImage } from './sim/fileOps';

function projectStats(app: AppState): string {
  const cur = app.currentCircuit;
  let comps = 0;
  let wires = 0;
  for (const c of app.project.circuits) {
    comps += c.comps.length;
    wires += c.wires.length;
  }
  const n = app.project.circuits.length;
  const head = `${app.currentCircuitName}: ${cur.comps.length} component${cur.comps.length === 1 ? '' : 's'}, ${cur.wires.length} wire${cur.wires.length === 1 ? '' : 's'}`;
  if (n === 1) return head;
  return `${head} — project: ${n} circuits, ${comps} components, ${wires} wires`;
}

export function runAction(app: AppState, action: string): void {
  if (action.startsWith('sim.freq:')) {
    const value = Number(action.slice('sim.freq:'.length));
    if (Number.isFinite(value)) {
      app.setTickFrequency(value);
      app.notify(`Tick frequency set to ${formatHz(value)}`);
    }
    return;
  }
  if (action.startsWith('file.openRecent:')) {
    const name = decodeURIComponent(action.slice('file.openRecent:'.length));
    app.openRecent(name);
    return;
  }

  switch (action) {
    // ----- File -----
    case 'file.new':
      app.newProject();
      break;
    case 'file.open':
      pickCircFile(app);
      break;
    case 'file.close':
      app.closeProject();
      break;
    case 'file.save':
      app.saveProject();
      break;
    case 'file.saveAs':
      app.openDialog('saveAs');
      break;
    case 'file.exportImage':
      exportImage(app);
      break;
    case 'file.share':
      void shareCirc(app);
      break;
    case 'file.shareImage':
      void shareImage(app);
      break;
    case 'file.install':
      void app.installApp().then((ok) => {
        if (!ok) app.notify('Install is not available here — use your browser menu (Add to Home Screen)');
      });
      break;
    case 'file.print':
      printCircuit(app);
      break;
    case 'file.preferences':
      app.openDialog('preferences');
      break;
    case 'file.exit':
      app.notify('MahdiLogisim runs in your browser — just close this tab to exit');
      break;

    // ----- Edit -----
    case 'edit.undo':
      app.undo();
      break;
    case 'edit.redo':
      app.redo();
      break;
    case 'edit.cut':
      app.cutSelection();
      break;
    case 'edit.copy':
      if (app.copySelection()) app.notify('Copied to clipboard');
      break;
    case 'edit.paste':
      app.pasteClipboard();
      break;
    case 'edit.delete':
      app.deleteSelection();
      break;
    case 'edit.duplicate':
      app.duplicateSelection();
      break;
    case 'edit.selectAll':
      app.selectAll();
      break;
    case 'edit.raise':
      app.reorderSelection('up');
      break;
    case 'edit.lower':
      app.reorderSelection('down');
      break;
    case 'edit.raiseTop':
      app.reorderSelection('top');
      break;
    case 'edit.lowerBottom':
      app.reorderSelection('bottom');
      break;
    case 'edit.addVertex':
      app.primaryAddVertex();
      break;
    case 'edit.removeVertex':
      app.primaryRemoveVertex();
      break;

    // ----- Project -----
    case 'project.addCircuit':
      app.addCircuit();
      break;
    case 'project.moveCircuitUp':
      app.moveCircuit(app.currentCircuitName, -1);
      break;
    case 'project.moveCircuitDown':
      app.moveCircuit(app.currentCircuitName, 1);
      break;
    case 'project.setMain':
      app.setMainCircuit(app.currentCircuitName);
      break;
    case 'project.removeCircuit':
      app.deleteCircuit(app.currentCircuitName);
      break;
    case 'project.revertAppearance':
      app.revertAppearance();
      break;
    case 'project.loadBuiltin':
    case 'project.loadLogisim':
    case 'project.loadJar':
      app.notify('Loading extra libraries arrives in Milestone 2');
      break;
    case 'project.unloadLibraries':
      app.notify('Library management arrives in Milestone 2');
      break;
    case 'project.viewToolbox':
      app.explorerView = 'toolbox';
      app.mobileDrawerTab = 'explorer';
      break;
    case 'project.viewSimulation':
      app.explorerView = 'simulation';
      app.mobileDrawerTab = 'explorer';
      break;
    case 'project.editLayout':
      app.editorView = 'layout';
      break;
    case 'project.editAppearance':
      app.editorView = 'appearance';
      break;
    case 'project.analyze':
      app.openDialog('analyze');
      break;
    case 'project.stats':
      app.notify(projectStats(app));
      break;
    case 'project.options':
      app.openDialog('preferences');
      break;

    // ----- Simulate -----
    case 'sim.toggleRun':
      app.setSimEnabled(!app.simEnabled);
      app.notify(app.simEnabled ? 'Simulation enabled' : 'Simulation paused');
      break;
    case 'sim.reset':
      app.resetSimulation();
      app.notify('Simulation reset');
      break;
    case 'sim.step':
      if (app.simEnabled) app.notify('Pause simulation to step through propagation');
      else app.stepSimulation();
      break;
    case 'sim.tickOnce':
      app.tickOnce();
      break;
    case 'sim.toggleTicks':
      app.setTicksEnabled(!app.ticksEnabled);
      app.notify(app.ticksEnabled ? 'Ticks enabled' : 'Ticks paused');
      break;
    case 'sim.logging':
      app.openDialog('logging');
      break;

    // ----- Window -----
    case 'window.focus':
      app.notify('MahdiLogisim — single window');
      break;

    // ----- Help -----
    case 'help.tutorial':
    case 'help.guide':
    case 'help.library':
      app.openDialog('help');
      break;
    case 'help.about':
      app.openDialog('about');
      break;
    default:
      break;
  }
}

export function formatHz(f: number): string {
  if (f < 1000) {
    const hz = Math.abs(f - Math.round(f)) < 0.0001 ? String(Math.round(f)) : String(f);
    return `${hz} Hz`;
  }
  const kf = Math.round(f / 100) / 10;
  const kHz = kf === Math.round(kf) ? String(Math.round(kf)) : String(kf);
  return `${kHz} KHz`;
}

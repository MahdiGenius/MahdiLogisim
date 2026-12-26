// Central dispatcher for menu actions.
// In Milestone 0 most project/file operations explain what is coming next;
// view, zoom, grid, menu toggles and the About/Preferences dialogs already work.

import type { AppState } from './state.svelte';

export function runAction(app: AppState, action: string): void {
  if (action.startsWith('sim.freq:')) {
    const value = Number(action.slice('sim.freq:'.length));
    if (Number.isFinite(value)) {
      app.tickFrequency = value;
      app.notify(`Tick frequency set to ${formatHz(value)}`);
    }
    return;
  }

  switch (action) {
    // ----- File -----
    case 'file.new':
      app.notify('New projects arrive in Milestone 1 (.circ files and editing)');
      break;
    case 'file.open':
      app.notify('Opening .circ files arrives in Milestone 1');
      break;
    case 'file.close':
      app.notify('Closing projects arrives in Milestone 1');
      break;
    case 'file.save':
    case 'file.saveAs':
      app.notify('Saving .circ files arrives in Milestone 1');
      break;
    case 'file.exportImage':
      app.notify('PNG export arrives with the full Logisim feature set');
      break;
    case 'file.print':
      app.notify('Printing arrives with the full Logisim feature set');
      break;
    case 'file.preferences':
      app.openDialog('preferences');
      break;
    case 'file.exit':
      app.notify('MahdiLogisim runs in your browser — just close this tab to exit');
      break;

    // ----- Project -----
    case 'project.addCircuit':
      app.notify('Adding circuits arrives with subcircuits in Milestone 3');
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
      app.notify('Simulation hierarchy — the simulator engine arrives in Milestone 1');
      break;
    case 'project.editLayout':
      app.editorView = 'layout';
      break;
    case 'project.editAppearance':
      app.editorView = 'appearance';
      app.notify('The appearance editor arrives in Milestone 3');
      break;
    case 'project.analyze':
      app.notify('Analyze Circuit arrives in Milestone 3');
      break;
    case 'project.stats':
      app.notify('Circuit statistics arrive with real circuits in Milestone 1');
      break;
    case 'project.options':
      app.openDialog('preferences');
      break;

    // ----- Simulate -----
    case 'sim.toggleRun':
      app.simEnabled = !app.simEnabled;
      if (!app.simEnabled) app.ticksEnabled = false;
      app.notify(app.simEnabled ? 'Simulation enabled' : 'Simulation paused');
      break;
    case 'sim.reset':
      app.notify('Simulation reset — add components in Milestone 1');
      break;
    case 'sim.step':
      app.notify('Step Simulation needs a circuit — build one in Milestone 1');
      break;
    case 'sim.tickOnce':
      app.notify('Tick Once needs a circuit with a clock — build one in Milestone 1');
      break;
    case 'sim.toggleTicks':
      app.ticksEnabled = !app.ticksEnabled;
      if (app.ticksEnabled) app.simEnabled = true;
      app.notify(app.ticksEnabled ? 'Ticks enabled' : 'Ticks paused');
      break;
    case 'sim.logging':
      app.notify('Signal logging arrives in Milestone 2');
      break;

    // ----- Window -----
    case 'window.focus':
      app.notify('MahdiLogisim — single window');
      break;

    // ----- Help -----
    case 'help.tutorial':
      app.notify('The interactive tutorial arrives before v1.0');
      break;
    case 'help.guide':
      app.notify("The User's Guide arrives before v1.0");
      break;
    case 'help.library':
      app.notify('The Library Reference arrives before v1.0');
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

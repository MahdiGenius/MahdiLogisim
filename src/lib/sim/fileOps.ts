// Browser file I/O helpers for .circ projects (download / file picker).

import type { AppState } from '../state.svelte';

/** Trigger a browser download of `xml` as `<name>.circ`. */
export function downloadCirc(name: string, xml: string): void {
  const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name || 'circuit'}.circ`;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Open the browser file picker and load the chosen .circ file into the app. */
export function pickCircFile(app: AppState): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.circ,.xml,text/xml,application/xml';
  input.style.position = 'fixed';
  input.style.left = '-9999px';
  input.style.top = '0';
  document.body.appendChild(input);

  const cleanup = () => {
    try {
      input.remove();
    } catch {
      /* ignore */
    }
  };

  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    if (!file) {
      cleanup();
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      cleanup();
      app.openCircText(String(reader.result ?? ''), file.name);
    };
    reader.onerror = () => {
      cleanup();
      app.notify(`Could not read ${file.name}`);
    };
    reader.readAsText(file);
  });
  input.addEventListener('cancel', cleanup);
  input.click();
}

/** Suggest a safe project name from a file name (drops .circ extension). */
export function baseNameOf(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.(circ|xml)$/i, '').trim();
  return base || 'Untitled';
}

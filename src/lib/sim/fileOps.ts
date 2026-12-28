// Browser file I/O helpers for .circ projects (download / file picker),
// plus PNG image export and printing of the current circuit.

import type { AppState } from '../state.svelte';
import { serializeCirc } from './circ';
import { buildTopology } from './engine';
import { componentBounds, paintCircuit, type PaintEnv } from './paint';
import { Value } from './value';
import { boundsUnion, wireBounds, type Bounds } from './model';

/** Trigger a browser download of a blob under `filename`. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Trigger a browser download of `xml` as `<name>.circ`. */
export function downloadCirc(name: string, xml: string): void {
  downloadBlob(new Blob([xml], { type: 'application/xml;charset=utf-8' }), `${name || 'circuit'}.circ`);
}

/** Render the current circuit to an offscreen canvas sized to its content. */
function renderCircuitCanvas(app: AppState): HTMLCanvasElement | null {
  const circuit = app.currentCircuit;
  const res = app.simResult;
  const topo = res?.topo ?? buildTopology(circuit);
  let bds: Bounds | null = null;
  for (const comp of circuit.comps) {
    const b = componentBounds(comp, app.simMemory);
    if (b) bds = boundsUnion(bds, b);
  }
  for (const w of circuit.wires) bds = boundsUnion(bds, wireBounds(w));
  if (!bds) bds = { x: -50, y: -50, w: 100, h: 100 };
  const pad = 30;
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil((bds.w + pad * 2) * scale));
  canvas.height = Math.max(1, Math.ceil((bds.h + pad * 2) * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, (pad - bds.x) * scale, (pad - bds.y) * scale);
  const env: PaintEnv = {
    topo,
    values: res?.values ?? topo.nets.map(() => Value.NIL),
    memory: app.simMemory,
    showState: app.simEnabled,
  };
  paintCircuit(ctx, circuit, env);
  return canvas;
}

/** File > Export Image... — download the circuit as a PNG. */
export function exportImage(app: AppState): void {
  const canvas = renderCircuitCanvas(app);
  if (!canvas) {
    app.notify('Nothing to export');
    return;
  }
  canvas.toBlob((blob) => {
    if (!blob) {
      app.notify('Image export failed');
      return;
    }
    downloadBlob(blob, `${app.projectName || 'circuit'}.png`);
  }, 'image/png');
}

async function shareFile(file: File, fallback: () => void): Promise<void> {
  const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
  if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file] });
      return;
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
    }
  }
  fallback();
}

/** File > Share Project... — share the .circ via Web Share, else download it. */
export async function shareCirc(app: AppState): Promise<void> {
  const xml = serializeCirc(app.project);
  const name = `${app.projectName || 'circuit'}.circ`;
  const file = new File([xml], name, { type: 'application/xml' });
  await shareFile(file, () => downloadCirc(app.projectName || 'circuit', xml));
}

/** File > Share Image... — share a PNG of the circuit, else download it. */
export async function shareImage(app: AppState): Promise<void> {
  const canvas = renderCircuitCanvas(app);
  if (!canvas) {
    app.notify('Nothing to share');
    return;
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) {
    app.notify('Image export failed');
    return;
  }
  const file = new File([blob], `${app.projectName || 'circuit'}.png`, { type: 'image/png' });
  await shareFile(file, () => downloadBlob(blob, file.name));
}

/** File > Print... — print the rendered circuit image. */
export function printCircuit(app: AppState): void {
  const canvas = renderCircuitCanvas(app);
  if (!canvas) {
    app.notify('Nothing to print');
    return;
  }
  const url = canvas.toDataURL('image/png');
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.title = 'Print';
  iframe.srcdoc =
    `<!doctype html><html><head><title>${app.projectName || 'Circuit'} — MahdiLogisim</title>` +
    `<style>@page{size:landscape;margin:10mm}body{margin:0}img{width:100%;height:auto}</style></head>` +
    `<body><img src="${url}" alt="circuit"></body></html>`;
  document.body.appendChild(iframe);
  iframe.onload = () => {
    const win = iframe.contentWindow;
    if (!win) return;
    win.focus();
    win.print();
    setTimeout(() => iframe.remove(), 30000);
  };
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

// Core project model and geometry helpers shared by the simulator, painter,
// .circ reader/writer and UI.  Mirrors Logisim 2.7.2's data classes.

export type Direction = 'east' | 'west' | 'north' | 'south';
export type AttrValue = string | number | boolean;

export interface Loc {
  x: number;
  y: number;
}

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WireData {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ComponentData {
  id: string;
  /** index of the component's library (0=Wiring, 1=Gates, 5=I/O) */
  lib: number;
  /** factory name, e.g. "AND Gate" */
  name: string;
  x: number;
  y: number;
  attrs: Record<string, AttrValue>;
}

export interface CircuitData {
  name: string;
  wires: WireData[];
  comps: ComponentData[];
  /** circuit appearance / shared-label attributes (preserved from .circ) */
  attrs?: Record<string, AttrValue>;
}

export interface ProjectData {
  circuits: CircuitData[];
  main: string;
  /** project options as saved in .circ (<options>) */
  options: Record<string, string>;
}

export const DEFAULT_OPTIONS: Record<string, string> = {
  gateUndefined: 'ignore',
  simlimit: '1000',
  simrand: '0',
};

export const DEFAULT_FONT = 'SansSerif plain 12';

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export function loc(x: number, y: number): Loc {
  return { x, y };
}

export function locKey(x: number, y: number): string {
  return `${x},${y}`;
}

export function keyLoc(k: string): Loc {
  const i = k.indexOf(',');
  return { x: Number(k.slice(0, i)), y: Number(k.slice(i + 1)) };
}

export function bounds(x: number, y: number, w: number, h: number): Bounds {
  return { x, y, w, h };
}

export function boundsContains(b: Bounds, x: number, y: number): boolean {
  return x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
}

export function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function boundsExpand(b: Bounds, d: number): Bounds {
  return { x: b.x - d, y: b.y - d, w: b.w + 2 * d, h: b.h + 2 * d };
}

export function boundsUnion(a: Bounds | null, b: Bounds): Bounds {
  if (!a || a.w <= 0 || a.h <= 0) return { ...b };
  if (b.w <= 0 || b.h <= 0) return { ...a };
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function dirDegrees(d: Direction): number {
  switch (d) {
    case 'east':
      return 0;
    case 'north':
      return 90;
    case 'west':
      return 180;
    default:
      return 270;
  }
}

export function dirRadians(d: Direction): number {
  switch (d) {
    case 'east':
      return 0;
    case 'north':
      return Math.PI / 2;
    case 'west':
      return Math.PI;
    default:
      return -Math.PI / 2;
  }
}

/**
 * Direction.translate(dir, dist, right): move `dist` while facing `dir`,
 * shifted `right` units to the right of the facing direction.
 * (east: +x,+right; west: -x,-right; south: -right,+y; north: +right,-y)
 */
export function translateDir(x: number, y: number, dir: Direction, d: number, right = 0): Loc {
  switch (dir) {
    case 'east':
      return { x: x + d, y: y + right };
    case 'west':
      return { x: x - d, y: y - right };
    case 'north':
      return { x: x + right, y: y - d };
    default:
      return { x: x - right, y: y + d };
  }
}

/** Direction.reverse() */
export function reverseDir(d: Direction): Direction {
  return oppositeDir(d);
}

/** Bounds.rotate(from, to, xc, yc) for multiples of 90 degrees, y-down. */
export function rotateBounds(b: Bounds, from: Direction, to: Direction, xc = 0, yc = 0): Bounds {
  const degrees = (dirDegrees(to) - dirDegrees(from) + 360) % 360;
  if (degrees === 0) return { ...b };
  const dx = b.x - xc;
  const dy = b.y - yc;
  if (degrees === 90) return { x: xc + dy, y: yc - dx - b.w, w: b.h, h: b.w };
  if (degrees === 180) return { x: xc - dx - b.w, y: yc - dy - b.h, w: b.w, h: b.h };
  if (degrees === 270) return { x: xc - dy - b.h, y: yc + dx, w: b.h, h: b.w };
  return { ...b };
}

/** Point rotation mirroring Bounds.rotate formulas (w=h=0 case). */
export function rotatePoint(x: number, y: number, from: Direction, to: Direction, xc = 0, yc = 0): Loc {
  const degrees = (dirDegrees(to) - dirDegrees(from) + 360) % 360;
  const dx = x - xc;
  const dy = y - yc;
  if (degrees === 90) return { x: xc + dy, y: yc - dx };
  if (degrees === 180) return { x: xc - dx, y: yc - dy };
  if (degrees === 270) return { x: xc - dy, y: yc + dx };
  return { x, y };
}

export const DIRS: Direction[] = ['east', 'north', 'west', 'south'];

export function dirFromString(s: string | undefined | null, fallback: Direction = 'east'): Direction {
  if (s === 'east' || s === 'west' || s === 'north' || s === 'south') return s;
  return fallback;
}

export function oppositeDir(d: Direction): Direction {
  return d === 'east' ? 'west' : d === 'west' ? 'east' : d === 'north' ? 'south' : 'north';
}

// ---------------------------------------------------------------------------
// Locations in XML / user strings
// ---------------------------------------------------------------------------

export function parseLoc(text: string): Loc | null {
  const m = /^\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)\s*$/.exec(text);
  if (!m) return null;
  return { x: parseInt(m[1], 10), y: parseInt(m[2], 10) };
}

export function formatLoc(x: number, y: number): string {
  return `(${x},${y})`;
}

// ---------------------------------------------------------------------------
// Lines / wires
// ---------------------------------------------------------------------------

export function makeWire(id: string, x1: number, y1: number, x2: number, y2: number): WireData | null {
  if (x1 === x2 && y1 === y2) return null;
  if (x1 === x2) {
    if (y1 > y2) [y1, y2] = [y2, y1];
    return { id, x1, y1, x2, y2 };
  }
  if (y1 === y2) {
    if (x1 > x2) [x1, x2] = [x2, x1];
    return { id, x1, y1, x2, y2 };
  }
  return null;
}

export function wireHorizontal(w: WireData): boolean {
  return w.y1 === w.y2;
}

export function wireContainsPoint(w: WireData, x: number, y: number): boolean {
  if (w.x1 === w.x2) {
    return x === w.x1 && y >= Math.min(w.y1, w.y2) && y <= Math.max(w.y1, w.y2);
  }
  if (w.y1 === w.y2) {
    return y === w.y1 && x >= Math.min(w.x1, w.x2) && x <= Math.max(w.x1, w.x2);
  }
  return false;
}

/** Whether point is in the interior of a wire (not an endpoint). */
export function wireContainsInterior(w: WireData, x: number, y: number): boolean {
  if (!wireContainsPoint(w, x, y)) return false;
  const isEnd = (x === w.x1 && y === w.y1) || (x === w.x2 && y === w.y2);
  return !isEnd;
}

/** Distance test similar to Wire.contains(Location): within 2 pixels. */
export function wireNear(w: WireData, x: number, y: number, tol = 2): boolean {
  if (w.x1 === w.x2) {
    return (
      Math.abs(x - w.x1) <= tol &&
      y >= Math.min(w.y1, w.y2) - tol &&
      y <= Math.max(w.y1, w.y2) + tol
    );
  }
  if (w.y1 === w.y2) {
    return (
      Math.abs(y - w.y1) <= tol &&
      x >= Math.min(w.x1, w.x2) - tol &&
      x <= Math.max(w.x1, w.x2) + tol
    );
  }
  return false;
}

export function wireBounds(w: WireData): Bounds {
  return {
    x: Math.min(w.x1, w.x2),
    y: Math.min(w.y1, w.y2),
    w: Math.abs(w.x2 - w.x1),
    h: Math.abs(w.y2 - w.y1),
  };
}

// ---------------------------------------------------------------------------
// Cloning / ids
// ---------------------------------------------------------------------------

let idCounter = 0;

export function newId(prefix: string): string {
  idCounter++;
  return `${prefix}${idCounter.toString(36)}_${Math.floor(Math.random() * 0x7fffffff).toString(36)}`;
}

export function cloneCircuit(c: CircuitData): CircuitData {
  return {
    name: c.name,
    wires: c.wires.map((w) => ({ ...w })),
    comps: c.comps.map((comp) => ({
      id: comp.id,
      lib: comp.lib,
      name: comp.name,
      x: comp.x,
      y: comp.y,
      attrs: { ...comp.attrs },
    })),
    attrs: c.attrs ? { ...c.attrs } : undefined,
  };
}

export function cloneProject(p: ProjectData): ProjectData {
  return {
    circuits: p.circuits.map(cloneCircuit),
    main: p.main,
    options: { ...p.options },
  };
}

export function createEmptyProject(main = 'main'): ProjectData {
  return {
    circuits: [{ name: main, wires: [], comps: [] }],
    main,
    options: { ...DEFAULT_OPTIONS },
  };
}

// ---------------------------------------------------------------------------
// Fonts (StdAttr.LABEL_FONT standard string: "Family style size")
// ---------------------------------------------------------------------------

export interface FontInfo {
  family: string;
  style: 'plain' | 'italic' | 'bold' | 'bolditalic';
  size: number;
  /** original standard string */
  text: string;
}

export function parseFont(text: string | null | undefined): FontInfo {
  const fallback: FontInfo = { family: 'SansSerif', style: 'plain', size: 12, text: DEFAULT_FONT };
  if (!text || typeof text !== 'string') return fallback;
  const parts = text.trim().split(/\s+/);
  if (parts.length < 3) return { ...fallback, text };
  const sizeStr = parts[parts.length - 1];
  const styleStr = parts[parts.length - 2].toLowerCase();
  const family = parts.slice(0, parts.length - 2).join(' ');
  const size = parseFloat(sizeStr);
  if (!Number.isFinite(size) || size <= 0) return { ...fallback, text };
  const style: FontInfo['style'] =
    styleStr === 'bold' || styleStr === 'italic' || styleStr === 'bolditalic' ? styleStr : 'plain';
  return { family: family || 'SansSerif', style, size, text };
}

export function formatFont(family: string, style: string, size: number): string {
  return `${family} ${style} ${Math.round(size)}`;
}

const FONT_STACKS: Record<string, string> = {
  SansSerif: "Arial, 'Segoe UI', Helvetica, sans-serif",
  Serif: "'Times New Roman', Times, Georgia, serif",
  Monospaced: "'Courier New', Consolas, monospace",
  Dialog: "'Segoe UI', Tahoma, Arial, sans-serif",
  DialogInput: "'Courier New', Consolas, monospace",
};

export function fontCss(font: FontInfo | string): string {
  const f = typeof font === 'string' ? parseFont(font) : font;
  const stack = FONT_STACKS[f.family] ?? `"${f.family.replace(/"/g, '')}", sans-serif`;
  const italic = f.style === 'italic' || f.style === 'bolditalic' ? 'italic ' : '';
  const bold = f.style === 'bold' || f.style === 'bolditalic' ? 'bold ' : '';
  return `${italic}${bold}${Math.max(1, f.size)}px ${stack}`;
}

// ---------------------------------------------------------------------------
// Colors (Java Color: #rrggbb, #rrggbbaa when alpha != 255)
// ---------------------------------------------------------------------------

export interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

export function parseColor(text: unknown, fallback: string): RGBA {
  let s = typeof text === 'string' ? text.trim() : fallback;
  if (!/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(s)) s = fallback;
  const r = parseInt(s.slice(1, 3), 16);
  const g = parseInt(s.slice(3, 5), 16);
  const b = parseInt(s.slice(5, 7), 16);
  const a = s.length >= 9 ? parseInt(s.slice(7, 9), 16) / 255 : 1;
  return { r, g, b, a };
}

export function formatColor(c: RGBA): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  const alpha = Math.round(c.a * 255);
  return alpha >= 255 ? `#${h(c.r)}${h(c.g)}${h(c.b)}` : `#${h(c.r)}${h(c.g)}${h(c.b)}${h(alpha)}`;
}

export function normalizeColor(text: unknown, fallback: string): string {
  return formatColor(parseColor(text, fallback));
}

export function rgbaCss(c: RGBA): string {
  return c.a >= 1 ? `rgb(${c.r},${c.g},${c.b})` : `rgba(${c.r},${c.g},${c.b},${c.a.toFixed(3)})`;
}

export function colorCssOf(text: unknown, fallback: string): string {
  return rgbaCss(parseColor(text, fallback));
}

export function averageGray(c: RGBA): RGBA {
  const v = Math.round((c.r + c.g + c.b) / 3);
  return { r: v, g: v, b: v, a: c.a };
}

export function darken(c: RGBA, factor = 0.7): RGBA {
  return { r: Math.round(c.r * factor), g: Math.round(c.g * factor), b: Math.round(c.b * factor), a: c.a };
}

// ---------------------------------------------------------------------------
// Numbers (Logisim hex-integer attributes etc.)
// ---------------------------------------------------------------------------

/** Parse a Logisim standard integer: 0x hex, 0b binary, leading 0 octal, decimal. */
export function parseLogisimInt(text: string): number | null {
  const s = text.trim();
  if (!s) return null;
  let neg = false;
  let t = s;
  if (t.startsWith('-')) {
    neg = true;
    t = t.slice(1);
  } else if (t.startsWith('+')) {
    t = t.slice(1);
  }
  let radix = 10;
  if (/^0[xX]/.test(t)) {
    radix = 16;
    t = t.slice(2);
  } else if (/^0[bB]/.test(t)) {
    radix = 2;
    t = t.slice(2);
  } else if (/^0[0-7]+$/.test(t)) {
    radix = 8;
    t = t.slice(1);
  }
  if (!t) return neg ? 0 : 0;
  const valid =
    radix === 16
      ? /^[0-9a-fA-F]+$/
      : radix === 8
        ? /^[0-7]+$/
        : radix === 2
          ? /^[01]+$/
          : /^\d+$/;
  if (!valid.test(t)) return null;
  const n = parseInt(t, radix);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

/** Format like Integer.toHexString(value) (two's complement for negatives). */
export function hexString32(value: number): string {
  return (value >>> 0).toString(16);
}

/** Format like Integer.toOctalString(value). */
export function octalString32(value: number): string {
  return (value >>> 0).toString(8);
}

export function maskForWidth(width: number): number {
  return width >= 32 ? 0xffffffff : ((1 << width) - 1) >>> 0;
}

export function clampWidth(w: number): number {
  if (!Number.isFinite(w)) return 1;
  return Math.max(1, Math.min(32, Math.round(w)));
}

/** Sign-extend or mask integer to a given width as unsigned 32-bit bits. */
export function convertInt(value: number, fromWidth: number, toWidth: number): number {
  // mirrors Constant's width-change behaviour: extend with sign bit of old width
  const oldBits = value >>> 0;
  const sign = (oldBits >>> (fromWidth - 1)) & 1;
  let bits = oldBits & maskForWidth(fromWidth);
  if (toWidth > fromWidth && sign) {
    const hiMask = maskForWidth(toWidth) & ~maskForWidth(fromWidth);
    bits = (bits | hiMask) >>> 0;
  } else {
    bits = bits & maskForWidth(toWidth);
  }
  return bits | 0;
}

export function intToBits(value: number, width: number): number {
  return (value >>> 0) & maskForWidth(width);
}

export function bitsToSigned(value: number, width: number): number {
  const v = value & maskForWidth(width);
  if (width >= 32) return v | 0;
  const sign = 1 << (width - 1);
  return (v & sign) !== 0 ? v - 2 ** width : v;
}

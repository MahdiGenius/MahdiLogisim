// Component library for Milestone 1: every supported Logisim 2.7.2 factory,
// its attributes (in XML order), geometry, ports, label layout and simple
// simulation helpers.  Names and labels mirror Logisim's English resources.

import {
  Value,
  pullValue,
  radixMaxLength,
  radixOf,
  type RadixId,
} from './value';
import {
  DEFAULT_FONT,
  DIRS,
  boundsContains,
  clampWidth,
  convertInt,
  dirFromString,
  intToBits,
  maskForWidth,
  rotateBounds,
  rotatePoint,
  translateDir,
  type AttrValue,
  type Bounds,
  type CircuitData,
  type ComponentData,
  type Direction,
  type Loc,
  type ProjectData,
} from './model';
import { bounds as mkBounds, newId, oppositeDir, parseFont } from './model';
import { defaultMemContents, formatMemContents, parseMemContents } from './mem';

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

export type ToolId =
  | 'poke'
  | 'edit'
  | 'text'
  | 'wiring'
  | 'pin-in'
  | 'pin-out'
  | 'pin'
  | 'not'
  | 'buffer'
  | 'and'
  | 'or'
  | 'nand'
  | 'nor'
  | 'xor'
  | 'xnor'
  | 'odd'
  | 'even'
  | 'probe'
  | 'clock'
  | 'constant'
  | 'power'
  | 'ground'
  | 'pull'
  | 'button'
  | 'led'
  | 'splitter'
  | 'tunnel'
  | 'transistor'
  | 'transmission'
  | 'bitextender'
  | 'controlled-buffer'
  | 'controlled-inverter'
  | 'multiplexer'
  | 'demultiplexer'
  | 'decoder'
  | 'priority-encoder'
  | 'bit-selector'
  | 'adder'
  | 'subtractor'
  | 'multiplier'
  | 'divider'
  | 'negator'
  | 'comparator'
  | 'shifter'
  | 'bit-adder'
  | 'bit-finder'
  | 'd-flipflop'
  | 't-flipflop'
  | 'jk-flipflop'
  | 'sr-flipflop'
  | 'register'
  | 'counter'
  | 'shift-register'
  | 'random'
  | 'ram'
  | 'rom'
  | 'joystick'
  | 'keyboard'
  | 'seven-segment'
  | 'hex-digit'
  | 'dot-matrix'
  | 'tty'
  | 'subcircuit';

export const TOOL_TIPS: Record<ToolId, string> = {
  poke: 'Poke Tool — change values within circuit',
  edit: 'Edit Tool — edit selection and add wires',
  text: 'Text Tool — edit text in circuit',
  wiring: 'Wiring Tool — add wires',
  'pin-in': 'Pin — input pin',
  'pin-out': 'Pin — output pin',
  pin: 'Pin',
  not: 'NOT Gate',
  buffer: 'Buffer',
  and: 'AND Gate',
  or: 'OR Gate',
  nand: 'NAND Gate',
  nor: 'NOR Gate',
  xor: 'XOR Gate',
  xnor: 'XNOR Gate',
  odd: 'Odd Parity',
  even: 'Even Parity',
  probe: 'Probe',
  clock: 'Clock',
  constant: 'Constant',
  power: 'Power',
  ground: 'Ground',
  pull: 'Pull Resistor',
  button: 'Button',
  led: 'LED',
  splitter: 'Splitter',
  tunnel: 'Tunnel',
  transistor: 'Transistor',
  transmission: 'Transmission Gate',
  bitextender: 'Bit Extender',
  'controlled-buffer': 'Controlled Buffer',
  'controlled-inverter': 'Controlled Inverter',
  multiplexer: 'Multiplexer',
  demultiplexer: 'Demultiplexer',
  decoder: 'Decoder',
  'priority-encoder': 'Priority Encoder',
  'bit-selector': 'Bit Selector',
  adder: 'Adder',
  subtractor: 'Subtractor',
  multiplier: 'Multiplier',
  divider: 'Divider',
  negator: 'Negator',
  comparator: 'Comparator',
  shifter: 'Shifter',
  'bit-adder': 'Bit Adder',
  'bit-finder': 'Bit Finder',
  'd-flipflop': 'D Flip-Flop',
  't-flipflop': 'T Flip-Flop',
  'jk-flipflop': 'J-K Flip-Flop',
  'sr-flipflop': 'S-R Flip-Flop',
  register: 'Register',
  counter: 'Counter',
  'shift-register': 'Shift Register',
  random: 'Random Generator',
  ram: 'RAM',
  rom: 'ROM',
  joystick: 'Joystick',
  keyboard: 'Keyboard',
  'seven-segment': '7-Segment Display',
  'hex-digit': 'Hex Digit Display',
  'dot-matrix': 'LED Matrix',
  tty: 'TTY',
  subcircuit: 'Subcircuit',
};

/** Alignment constants from GraphicsUtil / TextField. */
export const H_LEFT = -1;
export const H_CENTER = 0;
export const H_RIGHT = 1;
export const V_TOP = -1;
export const V_CENTER = 0;
export const V_BASELINE = 1;
export const V_BOTTOM = 2;
export const V_CENTER_OVERALL = 3;

// Library indices / XML descriptions
export const LIB_DESCS = ['#Wiring', '#Gates', '#Plexers', '#Arithmetic', '#Memory', '#I/O', '#Base'] as const;
export const LIB_WIRING = 0;
export const LIB_GATES = 1;
export const LIB_PLEXERS = 2;
export const LIB_ARITH = 3;
export const LIB_MEMORY = 4;
export const LIB_IO = 5;
export const LIB_BASE = 6;
/** Internal sentinel library index for subcircuit instances (target circuit in `name`). */
export const LIB_SUBCIRCUIT = 7;

// ---------------------------------------------------------------------------
// Attribute / component definitions
// ---------------------------------------------------------------------------

export type AttrKind =
  | 'direction'
  | 'iolabelloc'
  | 'int'
  | 'bitwidth'
  | 'bool'
  | 'option'
  | 'string'
  | 'font'
  | 'color'
  | 'hexint'
  | 'multiline'
  | 'bitout';

export interface AttrOption {
  value: string;
  label: string;
}

export interface AttrDef {
  name: string;
  label: string;
  kind: AttrKind;
  default: AttrValue;
  options?: AttrOption[];
  min?: number;
  max?: number;
}

export interface PortDef {
  index: number;
  dx: number;
  dy: number;
  /** explicit bit width, or null for BitWidth.UNKNOWN (Probe / Pull Resistor) */
  width: number | null;
  kind: 'input' | 'output' | 'inout';
}

export interface LabelLayout {
  text: string;
  x: number;
  y: number;
  halign: number;
  valign: number;
  font: string;
  color: string;
}

export interface LayoutHint {
  /** dynamic observed width for Probe sizing */
  width?: number;
}

export type CompKind =
  | 'pin'
  | 'probe'
  | 'clock'
  | 'constant'
  | 'power'
  | 'ground'
  | 'pull'
  | 'led'
  | 'button'
  | 'gate'
  | 'not'
  | 'buffer'
  | 'splitter'
  | 'tunnel'
  | 'transistor'
  | 'transmission'
  | 'bitextender'
  | 'controlled'
  | 'multiplexer'
  | 'demultiplexer'
  | 'decoder'
  | 'priority-encoder'
  | 'bit-selector'
  | 'adder'
  | 'subtractor'
  | 'multiplier'
  | 'divider'
  | 'negator'
  | 'comparator'
  | 'shifter'
  | 'bit-adder'
  | 'bit-finder'
  | 'flipflop'
  | 'register'
  | 'counter'
  | 'shift-register'
  | 'random'
  | 'ram'
  | 'rom'
  | 'joystick'
  | 'keyboard'
  | 'seven-segment'
  | 'hex-digit'
  | 'dot-matrix'
  | 'tty'
  | 'subcircuit'
  | 'textlabel';

export interface GateMeta {
  type: 'and' | 'or' | 'nand' | 'nor' | 'xor' | 'xnor' | 'odd' | 'even';
  bonusWidth: number;
  negateOutput: boolean;
  paintInputLines: boolean;
}

export interface CompDef {
  lib: number;
  name: string;
  kind: CompKind;
  /** tool used to place this component by default */
  tool: ToolId;
  /** static attributes in XML order; dynamic negate attributes are appended by getAttrs */
  baseAttrs: AttrDef[];
  /** default values (including defaults for dynamic attributes) */
  defaults: Record<string, AttrValue>;
  getAttrs(attrs: Record<string, AttrValue>): AttrDef[];
  bounds(attrs: Record<string, AttrValue>, hint?: LayoutHint): Bounds;
  ports(attrs: Record<string, AttrValue>, hint?: LayoutHint): PortDef[];
  label(attrs: Record<string, AttrValue>, hint?: LayoutHint): LabelLayout | null;
  gate?: GateMeta;
  /** whether this factory's attributes are generated from a gate-style list */
  gateAttrs?: boolean;
  isXor?: boolean;
  /** custom hit test in offset coordinates (Splitter / Plexers / transistor shapes) */
  contains?(attrs: Record<string, AttrValue>, lx: number, ly: number, hint?: LayoutHint): boolean;
}

const DIR_OPTIONS: AttrOption[] = [
  { value: 'east', label: 'East' },
  { value: 'west', label: 'West' },
  { value: 'north', label: 'North' },
  { value: 'south', label: 'South' },
];

const IO_LABEL_LOC_OPTIONS: AttrOption[] = [
  { value: 'center', label: 'Center' },
  { value: 'north', label: 'North' },
  { value: 'south', label: 'South' },
  { value: 'east', label: 'East' },
  { value: 'west', label: 'West' },
];

const A_FACING: AttrDef = { name: 'facing', label: 'Facing', kind: 'direction', default: 'east' };
const A_WIDTH: AttrDef = { name: 'width', label: 'Data Bits', kind: 'bitwidth', default: 1, min: 1, max: 32 };
const A_LABEL: AttrDef = { name: 'label', label: 'Label', kind: 'string', default: '' };
const A_LABEL_FONT: AttrDef = { name: 'labelfont', label: 'Label Font', kind: 'font', default: DEFAULT_FONT };
const A_LABEL_LOC: AttrDef = { name: 'labelloc', label: 'Label Location', kind: 'direction', default: 'west' };
const A_LABEL_COLOR: AttrDef = { name: 'labelcolor', label: 'Label Color', kind: 'color', default: '#000000' };
const A_GATE_SIZE: AttrDef = {
  name: 'size',
  label: 'Gate Size',
  kind: 'option',
  default: '50',
  options: [
    { value: '30', label: 'Narrow' },
    { value: '50', label: 'Medium' },
    { value: '70', label: 'Wide' },
  ],
};
const A_GATE_INPUTS: AttrDef = {
  name: 'inputs',
  label: 'Number Of Inputs',
  kind: 'int',
  default: 5,
  min: 2,
  max: 32,
};
const A_GATE_OUT: AttrDef = {
  name: 'out',
  label: 'Output Value',
  kind: 'option',
  default: '01',
  options: [
    { value: '01', label: '0/1' },
    { value: '0Z', label: '0/floating' },
    { value: 'Z1', label: 'floating/1' },
  ],
};
const A_GATE_XOR: AttrDef = {
  name: 'xor',
  label: 'Multiple-Input Behavior',
  kind: 'option',
  default: '1',
  options: [
    { value: '1', label: 'When one input is on' },
    { value: 'odd', label: 'When an odd number are on' },
  ],
};

// --- attribute accessors ---------------------------------------------------

export function attrStr(attrs: Record<string, AttrValue>, name: string, fallback = ''): string {
  const v = attrs[name];
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return fallback;
}

export function attrNum(attrs: Record<string, AttrValue>, name: string, fallback = 0): number {
  const v = attrs[name];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  if (typeof v === 'boolean') return v ? 1 : 0;
  return fallback;
}

export function attrBool(attrs: Record<string, AttrValue>, name: string, fallback = false): boolean {
  const v = attrs[name];
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return v === 'true';
  if (typeof v === 'number') return v !== 0;
  return fallback;
}

export function facingOf(attrs: Record<string, AttrValue>, fallback: Direction = 'east'): Direction {
  return dirFromString(attrStr(attrs, 'facing', fallback), fallback);
}

export function widthOf(attrs: Record<string, AttrValue>): number {
  return clampWidth(attrNum(attrs, 'width', 1));
}

export function gateInputs(attrs: Record<string, AttrValue>): number {
  return Math.max(2, Math.min(32, Math.round(attrNum(attrs, 'inputs', 5))));
}

export function gateSizeOf(attrs: Record<string, AttrValue>): number {
  const s = attrStr(attrs, 'size', '50');
  return s === '30' || s === '70' || s === '20' ? Number(s) : 50;
}

export function notGateSize(attrs: Record<string, AttrValue>): number {
  return attrStr(attrs, 'size', '30') === '20' ? 20 : 30;
}

export function probeRadix(attrs: Record<string, AttrValue>): RadixId {
  return radixOf(attrStr(attrs, 'radix', '2'));
}

// ---------------------------------------------------------------------------
// Geometry helpers ported from Logisim
// ---------------------------------------------------------------------------

/** Probe.getOffsetBounds(dir, width, radix) parameterised by display length. */
export function probeBoundsForLen(dir: Direction, len: number): Bounds {
  const l = Math.max(0, Math.min(32, Math.round(len)));
  if (dir === 'east') {
    if (l <= 2) return mkBounds(-20, -10, 20, 20);
    if (l <= 8) return mkBounds(-10 * l, -10, 10 * l, 20);
    if (l <= 16) return mkBounds(-80, -20, 80, 40);
    if (l <= 24) return mkBounds(-80, -30, 80, 60);
    return mkBounds(-80, -40, 80, 80);
  }
  if (dir === 'west') {
    if (l <= 2) return mkBounds(0, -10, 20, 20);
    if (l <= 8) return mkBounds(0, -10, 10 * l, 20);
    if (l <= 16) return mkBounds(0, -20, 80, 40);
    if (l <= 24) return mkBounds(0, -30, 80, 60);
    return mkBounds(0, -40, 80, 80);
  }
  const w = l <= 2 ? 20 : l <= 8 ? 10 * l : 80;
  const x = -Math.floor(w / 2);
  if (dir === 'south') {
    if (l <= 8) return mkBounds(x, -20, w, 20);
    if (l <= 16) return mkBounds(-40, -40, 80, 40);
    if (l <= 24) return mkBounds(-40, -60, 80, 60);
    return mkBounds(-40, -80, 80, 80);
  }
  if (l <= 8) return mkBounds(x, 0, w, 20);
  if (l <= 16) return mkBounds(-40, 0, 80, 40);
  if (l <= 24) return mkBounds(-40, 0, 80, 60);
  return mkBounds(-40, 0, 80, 80);
}

export function probeLen(radix: RadixId, width: number): number {
  if (radix === '2') return width;
  return radixMaxLength(radix, width);
}

export function probeBounds(dir: Direction, width: number, radix: RadixId): Bounds {
  return probeBoundsForLen(dir, probeLen(radix, width));
}

export function pinBounds(facing: Direction, width: number): Bounds {
  return probeBoundsForLen(facing, width);
}

export function gateBounds(attrs: Record<string, AttrValue>, meta: GateMeta): Bounds {
  const facing = facingOf(attrs);
  const size = gateSizeOf(attrs);
  let inputs = gateInputs(attrs);
  if (inputs % 2 === 0) inputs++;
  let negated = 0;
  for (let i = 0; i < gateInputs(attrs); i++) {
    if (attrBool(attrs, `negate${i}`, false)) negated++;
  }
  let width = size + meta.bonusWidth + (meta.negateOutput ? 10 : 0);
  if (negated > 0) width += 10;
  const height = Math.max(10 * inputs, size);
  if (facing === 'south') return mkBounds(-Math.floor(height / 2), -width, height, width);
  if (facing === 'north') return mkBounds(-Math.floor(height / 2), 0, height, width);
  if (facing === 'west') return mkBounds(0, -Math.floor(height / 2), width, height);
  return mkBounds(-width, -Math.floor(height / 2), width, height);
}

/** AbstractGate.getInputOffset(attrs, index) — index is 0-based. */
export function gateInputOffset(attrs: Record<string, AttrValue>, meta: GateMeta, index: number): Loc {
  const inputs = gateInputs(attrs);
  const facing = facingOf(attrs);
  const size = gateSizeOf(attrs);
  const axisLength = size + meta.bonusWidth + (meta.negateOutput ? 10 : 0);

  let skipStart: number;
  let skipDist: number;
  let skipLowerEven: number;
  if (inputs <= 3) {
    if (size < 40) {
      skipStart = -5;
      skipDist = 10;
      skipLowerEven = 10;
    } else if (size < 60 || inputs <= 2) {
      skipStart = -10;
      skipDist = 20;
      skipLowerEven = 20;
    } else {
      skipStart = -15;
      skipDist = 30;
      skipLowerEven = 30;
    }
  } else if (inputs === 4 && size >= 60) {
    skipStart = -5;
    skipDist = 20;
    skipLowerEven = 0;
  } else {
    skipStart = -5;
    skipDist = 10;
    skipLowerEven = 10;
  }

  let dy: number;
  if (inputs % 2 === 1) {
    dy = skipStart * (inputs - 1) + skipDist * index;
  } else {
    dy = skipStart * inputs + skipDist * index;
    if (index >= inputs / 2) dy += skipLowerEven;
  }

  let dx = axisLength;
  if (attrBool(attrs, `negate${index}`, false)) dx += 10;

  if (facing === 'north') return { x: dy, y: dx };
  if (facing === 'south') return { x: dy, y: -dx };
  if (facing === 'west') return { x: dx, y: dy };
  return { x: -dx, y: dy };
}

export function constantBounds(attrs: Record<string, AttrValue>): Bounds {
  const facing = facingOf(attrs);
  const width = widthOf(attrs);
  const chars = Math.floor((width + 3) / 4);
  const c = Math.max(1, Math.min(8, chars));
  if (facing === 'east') {
    const w = c <= 2 ? 16 : 10 * c - 4;
    return mkBounds(-w, -8, w, 16);
  }
  if (facing === 'west') {
    const w = c <= 2 ? 16 : 10 * c - 4;
    return mkBounds(0, -8, w, 16);
  }
  const w = c <= 2 ? 16 : 10 * c - 4;
  const x = -Math.floor(w / 2);
  if (facing === 'south') return mkBounds(x, -16, w, 16);
  return mkBounds(x, 0, w, 16);
}

export function pullResistorBounds(attrs: Record<string, AttrValue>): Bounds {
  const facing = facingOf(attrs, 'south');
  if (facing === 'east') return mkBounds(-42, -6, 42, 12);
  if (facing === 'west') return mkBounds(0, -6, 42, 12);
  if (facing === 'north') return mkBounds(-6, 0, 12, 42);
  return mkBounds(-6, -42, 12, 42);
}

export function powerBounds(attrs: Record<string, AttrValue>): Bounds {
  return rotateBounds(mkBounds(0, -8, 15, 16), 'east', facingOf(attrs, 'north'), 0, 0);
}

export function groundBounds(attrs: Record<string, AttrValue>): Bounds {
  return rotateBounds(mkBounds(0, -8, 14, 16), 'east', facingOf(attrs, 'south'), 0, 0);
}

export function ledBounds(attrs: Record<string, AttrValue>): Bounds {
  return rotateBounds(mkBounds(0, -10, 20, 20), 'west', facingOf(attrs, 'west'), 0, 0);
}

export function buttonBounds(attrs: Record<string, AttrValue>): Bounds {
  return rotateBounds(mkBounds(-20, -10, 20, 20), 'east', facingOf(attrs, 'east'), 0, 0);
}

export function notGateBounds(attrs: Record<string, AttrValue>): Bounds {
  const narrow = notGateSize(attrs) === 20;
  const d = facingOf(attrs);
  if (narrow) {
    if (d === 'south') return mkBounds(-9, -20, 18, 20);
    if (d === 'north') return mkBounds(-9, 0, 18, 20);
    if (d === 'west') return mkBounds(0, -9, 20, 18);
    return mkBounds(-20, -9, 20, 18);
  }
  if (d === 'south') return mkBounds(-9, -30, 18, 30);
  if (d === 'north') return mkBounds(-9, 0, 18, 30);
  if (d === 'west') return mkBounds(0, -9, 30, 18);
  return mkBounds(-30, -9, 30, 18);
}

// ---------------------------------------------------------------------------
// Label layouts (offset coordinates relative to the component location)
// ---------------------------------------------------------------------------

/** Probe.configureLabel */
export function probeLabelLayout(
  bds: Bounds,
  labelLoc: Direction,
  facing: Direction,
  text: string,
  font: string,
  color = '#000000',
): LabelLayout | null {
  if (!text) return null;
  let x: number;
  let y: number;
  let halign: number;
  let valign: number;
  if (labelLoc === 'north') {
    halign = H_CENTER;
    valign = V_BOTTOM;
    x = bds.x + Math.floor(bds.w / 2);
    y = bds.y - 2;
    if (facing === labelLoc) {
      halign = H_LEFT;
      x += 2;
    }
  } else if (labelLoc === 'south') {
    halign = H_CENTER;
    valign = V_TOP;
    x = bds.x + Math.floor(bds.w / 2);
    y = bds.y + bds.h + 2;
    if (facing === labelLoc) {
      halign = H_LEFT;
      x += 2;
    }
  } else if (labelLoc === 'east') {
    halign = H_LEFT;
    valign = V_CENTER;
    x = bds.x + bds.w + 2;
    y = bds.y + Math.floor(bds.h / 2);
    if (facing === labelLoc) {
      valign = V_BOTTOM;
      y -= 2;
    }
  } else {
    halign = H_RIGHT;
    valign = V_CENTER;
    x = bds.x - 2;
    y = bds.y + Math.floor(bds.h / 2);
    if (facing === labelLoc) {
      valign = V_BOTTOM;
      y -= 2;
    }
  }
  return { text, x, y, halign, valign, font, color };
}

function ioLabelLayout(
  bds: Bounds,
  facing: Direction,
  labelLoc: string,
  text: string,
  font: string,
  color: string,
  isButton: boolean,
): LabelLayout | null {
  if (!text) return null;
  let x = bds.x + Math.floor(bds.w / 2);
  let y = bds.y + Math.floor(bds.h / 2);
  let halign: number = H_CENTER;
  let valign: number = V_CENTER;
  if (isButton && labelLoc === 'center') {
    x = bds.x + Math.floor((bds.w - 3) / 2);
    y = bds.y + Math.floor((bds.h - 3) / 2);
  } else if (labelLoc === 'north') {
    y = bds.y - 2;
    valign = V_BOTTOM;
  } else if (labelLoc === 'south') {
    y = bds.y + bds.h + 2;
    valign = V_TOP;
  } else if (labelLoc === 'east') {
    x = bds.x + bds.w + 2;
    halign = H_LEFT;
  } else if (labelLoc === 'west') {
    x = bds.x - 2;
    halign = H_RIGHT;
  }
  if (labelLoc === facing) {
    if (labelLoc === 'north' || labelLoc === 'south') {
      x += 2;
      halign = H_LEFT;
    } else {
      y -= 2;
      valign = V_BOTTOM;
    }
  }
  return { text, x, y, halign, valign, font, color };
}

function genericGateLabel(attrs: Record<string, AttrValue>, meta: GateMeta): LabelLayout | null {
  const text = attrStr(attrs, 'label', '');
  if (!text) return null;
  const facing = facingOf(attrs);
  const baseWidth = gateSizeOf(attrs);
  const axis = Math.floor(baseWidth / 2) + (meta.negateOutput ? 10 : 0);
  let x: number;
  let y: number;
  if (facing === 'north') {
    x = 0;
    y = axis;
  } else if (facing === 'south') {
    x = 0;
    y = -axis;
  } else if (facing === 'west') {
    x = axis;
    y = 0;
  } else {
    x = -axis;
    y = 0;
  }
  return {
    text,
    x,
    y,
    halign: H_CENTER,
    valign: V_CENTER,
    font: attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT,
    color: '#000000',
  };
}

function notLikeLabel(attrs: Record<string, AttrValue>, bds: Bounds): LabelLayout | null {
  const text = attrStr(attrs, 'label', '');
  if (!text) return null;
  const facing = facingOf(attrs);
  let x: number;
  let y: number;
  let halign: number;
  if (facing === 'north' || facing === 'south') {
    x = bds.x + Math.floor(bds.w / 2) + 2;
    y = bds.y - 2;
    halign = H_LEFT;
  } else {
    y = bds.y;
    x = bds.x + Math.floor(bds.w / 2);
    halign = H_CENTER;
  }
  return {
    text,
    x,
    y,
    halign,
    valign: V_BASELINE,
    font: attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT,
    color: '#000000',
  };
}

// ---------------------------------------------------------------------------
// Component behaviour helpers
// ---------------------------------------------------------------------------

export function pullResistorValue(attrs: Record<string, AttrValue>): Value {
  const p = attrStr(attrs, 'pull', '0');
  if (p === '1') return Value.TRUE;
  if (p === 'X') return Value.ERROR;
  return Value.FALSE;
}

export function constantValue(attrs: Record<string, AttrValue>): Value {
  const width = widthOf(attrs);
  const raw = attrNum(attrs, 'value', 1);
  return Value.createKnown(width, intToBits(raw, width));
}

export function pinInitialValue(attrs: Record<string, AttrValue>): Value {
  const width = widthOf(attrs);
  const tristate = attrBool(attrs, 'tristate', true);
  return Value.repeat(tristate ? Value.UNKNOWN : Value.FALSE, width);
}

export function gateRectLabel(defName: string, attrs: Record<string, AttrValue>): string {
  switch (defName) {
    case 'AND Gate':
    case 'NAND Gate':
      return '&';
    case 'OR Gate':
    case 'NOR Gate':
      return '\u22651';
    case 'XOR Gate':
    case 'XNOR Gate': {
      const odd = attrStr(attrs, 'xor', '1') === 'odd' && gateInputs(attrs) !== 2;
      return odd ? '2k+1' : '=1';
    }
    case 'Odd Parity':
      return '2k+1';
    case 'Even Parity':
      return '2k';
    case 'NOT Gate':
      return '1';
    case 'Buffer':
      return '1';
    default:
      return '';
  }
}

/** AbstractGate.pullOutput */
export function pullGateOutput(value: Value, outType: string): Value {
  if (outType === '0Z') {
    const bits = value.getAll();
    for (let i = 0; i < bits.length; i++) if (bits[i] === Value.TRUE) bits[i] = Value.UNKNOWN;
    return Value.fromBits(bits);
  }
  if (outType === 'Z1') {
    const bits = value.getAll();
    for (let i = 0; i < bits.length; i++) if (bits[i] === Value.FALSE) bits[i] = Value.UNKNOWN;
    return Value.fromBits(bits);
  }
  return value;
}

/** Buffer.repair */
export function repairBuffer(
  value: Value,
  width: number,
  errorIfUndefined: boolean,
  outType: string,
): Value {
  let repaired = value;
  if (errorIfUndefined) {
    if (!(value.width === width && value.isFullyDefined())) {
      const bits: Value[] = [];
      for (let i = 0; i < width; i++) {
        const bit = i < value.width ? value.get(i) : Value.ERROR;
        bits.push(bit === Value.TRUE || bit === Value.FALSE ? bit : Value.ERROR);
      }
      repaired = Value.fromBits(bits);
    }
  }
  return pullGateOutput(repaired, outType);
}

function computeAnd(inputs: Value[]): Value {
  let ret = inputs[0];
  for (let i = 1; i < inputs.length; i++) ret = ret.and(inputs[i]);
  return ret;
}

function computeOr(inputs: Value[]): Value {
  let ret = inputs[0];
  for (let i = 1; i < inputs.length; i++) ret = ret.or(inputs[i]);
  return ret;
}

function computeOddParity(inputs: Value[]): Value {
  let ret = inputs[0];
  for (let i = 1; i < inputs.length; i++) ret = ret.xor(inputs[i]);
  return ret;
}

function computeExactlyOne(inputs: Value[]): Value {
  const width = inputs[0].width;
  const out: Value[] = new Array(width);
  for (let i = 0; i < width; i++) {
    let count = 0;
    for (let j = 0; j < inputs.length; j++) {
      const v = inputs[j].get(i);
      if (v === Value.TRUE) count++;
      else if (v === Value.FALSE) {
        // nothing
      } else {
        count = -1;
        break;
      }
    }
    out[i] = count < 0 ? Value.ERROR : count === 1 ? Value.TRUE : Value.FALSE;
  }
  return Value.fromBits(out);
}

export function gateComputeOutput(def: CompDef, attrs: Record<string, AttrValue>, inputs: Value[]): Value {
  const type = def.gate?.type;
  if (type === 'xor') {
    return attrStr(attrs, 'xor', '1') === 'odd' ? computeOddParity(inputs) : computeExactlyOne(inputs);
  }
  if (type === 'xnor') {
    return attrStr(attrs, 'xor', '1') === 'odd'
      ? computeOddParity(inputs).not()
      : computeExactlyOne(inputs).not();
  }
  switch (type) {
    case 'and':
      return computeAnd(inputs);
    case 'nand':
      return computeAnd(inputs).not();
    case 'or':
      return computeOr(inputs);
    case 'nor':
      return computeOr(inputs).not();
    case 'odd':
      return computeOddParity(inputs);
    case 'even':
      return computeOddParity(inputs).not();
    default:
      return Value.ERROR;
  }
}

/** Pin.pull2 */
export function applyPinPull(value: Value, width: number, pullTo: Value): Value {
  if (value.width === width) {
    const bits = value.getAll();
    for (let i = 0; i < bits.length; i++) if (bits[i] === Value.UNKNOWN) bits[i] = pullTo;
    return Value.fromBits(bits);
  }
  return Value.createKnown(width, 0);
}

export { pullValue };

// ---------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------

const GATE_DEFS_BASE: Record<string, AttrDef[]> = {};

function makeGateDef(
  name: string,
  gate: GateMeta,
  opts: { xor?: boolean; tool?: ToolId } = {},
): CompDef {
  const baseAttrs = [A_FACING, A_WIDTH, A_GATE_SIZE, A_GATE_INPUTS, A_GATE_OUT, A_LABEL, A_LABEL_FONT];
  if (opts.xor) baseAttrs.push(A_GATE_XOR);
  const defaults: Record<string, AttrValue> = {
    facing: 'east',
    width: 1,
    size: '50',
    inputs: 5,
    out: '01',
    label: '',
    labelfont: DEFAULT_FONT,
  };
  if (opts.xor) defaults.xor = '1';
  for (let i = 0; i < 5; i++) defaults[`negate${i}`] = false;
  const tool: ToolId =
    opts.tool ??
    (name === 'AND Gate'
      ? 'and'
      : name === 'OR Gate'
        ? 'or'
        : name === 'NAND Gate'
          ? 'nand'
          : name === 'NOR Gate'
            ? 'nor'
            : name === 'XOR Gate'
              ? 'xor'
              : name === 'XNOR Gate'
                ? 'xnor'
                : name === 'Odd Parity'
                  ? 'odd'
                  : 'even');
  const def: CompDef = {
    lib: LIB_GATES,
    name,
    kind: 'gate',
    tool,
    baseAttrs,
    defaults,
    gate,
    gateAttrs: true,
    isXor: !!opts.xor,
    getAttrs(attrs) {
      const list = baseAttrs.slice();
      const inputs = gateInputs(attrs);
      const facing = facingOf(attrs);
      for (let i = 0; i < inputs; i++) {
        let suffix = '';
        if (i === 0) {
          if (facing === 'east' || facing === 'west') suffix = ' (Top)';
          else suffix = ' (Left)';
        } else if (i === inputs - 1) {
          if (facing === 'east' || facing === 'west') suffix = ' (Bottom)';
          else suffix = ' (Right)';
        }
        list.push({
          name: `negate${i}`,
          label: `Negate ${i + 1}${suffix}`,
          kind: 'bool',
          default: false,
        });
      }
      return list;
    },
    bounds(attrs) {
      return gateBounds(attrs, gate);
    },
    ports(attrs) {
      const width = widthOf(attrs);
      const ports: PortDef[] = [{ index: 0, dx: 0, dy: 0, width, kind: 'output' }];
      const inputs = gateInputs(attrs);
      for (let i = 0; i < inputs; i++) {
        const off = gateInputOffset(attrs, gate, i);
        ports.push({ index: i + 1, dx: off.x, dy: off.y, width, kind: 'input' });
      }
      return ports;
    },
    label(attrs) {
      return genericGateLabel(attrs, gate);
    },
  };
  return def;
}

function makePinDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    A_FACING,
    { name: 'output', label: 'Output?', kind: 'bool', default: false },
    A_WIDTH,
    { name: 'tristate', label: 'Three-state?', kind: 'bool', default: true },
    {
      name: 'pull',
      label: 'Pull Behavior',
      kind: 'option',
      default: 'none',
      options: [
        { value: 'none', label: 'Unchanged' },
        { value: 'up', label: 'Pull Up' },
        { value: 'down', label: 'Pull Down' },
      ],
    },
    A_LABEL,
    A_LABEL_LOC,
    A_LABEL_FONT,
  ];
  return {
    lib: LIB_WIRING,
    name: 'Pin',
    kind: 'pin',
    tool: 'pin',
    baseAttrs,
    defaults: {
      facing: 'east',
      output: false,
      width: 1,
      tristate: true,
      pull: 'none',
      label: '',
      labelloc: 'west',
      labelfont: DEFAULT_FONT,
    },
    getAttrs: () => baseAttrs,
    bounds(attrs) {
      return pinBounds(facingOf(attrs), widthOf(attrs));
    },
    ports(attrs) {
      const output = attrBool(attrs, 'output', false);
      return [{ index: 0, dx: 0, dy: 0, width: widthOf(attrs), kind: output ? 'input' : 'output' }];
    },
    label(attrs) {
      const bds = pinBounds(facingOf(attrs), widthOf(attrs));
      return probeLabelLayout(
        bds,
        facingOf(attrs, 'west') && dirFromString(attrStr(attrs, 'labelloc', 'west'), 'west'),
        facingOf(attrs),
        attrStr(attrs, 'label', ''),
        attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT,
      );
    },
  };
}

function makeProbeDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    A_FACING,
    {
      name: 'radix',
      label: 'Radix',
      kind: 'option',
      default: '2',
      options: [
        { value: '2', label: 'Binary' },
        { value: '8', label: 'Octal' },
        { value: '10signed', label: 'Signed Decimal' },
        { value: '10unsigned', label: 'Unsigned Decimal' },
        { value: '16', label: 'Hexadecimal' },
      ],
    },
    A_LABEL,
    A_LABEL_LOC,
    A_LABEL_FONT,
  ];
  return {
    lib: LIB_WIRING,
    name: 'Probe',
    kind: 'probe',
    tool: 'probe',
    baseAttrs,
    defaults: {
      facing: 'east',
      radix: '2',
      label: '',
      labelloc: 'west',
      labelfont: DEFAULT_FONT,
    },
    getAttrs: () => baseAttrs,
    bounds(attrs, hint) {
      const w = Math.max(1, hint?.width ?? 1);
      return probeBounds(facingOf(attrs), w, probeRadix(attrs));
    },
    ports() {
      return [{ index: 0, dx: 0, dy: 0, width: null, kind: 'input' }];
    },
    label(attrs, hint) {
      const w = Math.max(1, hint?.width ?? 1);
      const bds = probeBounds(facingOf(attrs), w, probeRadix(attrs));
      return probeLabelLayout(
        bds,
        dirFromString(attrStr(attrs, 'labelloc', 'west'), 'west'),
        facingOf(attrs),
        attrStr(attrs, 'label', ''),
        attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT,
      );
    },
  };
}

function makeClockDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    A_FACING,
    { name: 'highDuration', label: 'High Duration', kind: 'int', default: 1, min: 1, max: 2147483647 },
    { name: 'lowDuration', label: 'Low Duration', kind: 'int', default: 1, min: 1, max: 2147483647 },
    A_LABEL,
    A_LABEL_LOC,
    A_LABEL_FONT,
  ];
  return {
    lib: LIB_WIRING,
    name: 'Clock',
    kind: 'clock',
    tool: 'clock',
    baseAttrs,
    defaults: {
      facing: 'east',
      highDuration: 1,
      lowDuration: 1,
      label: '',
      labelloc: 'west',
      labelfont: DEFAULT_FONT,
    },
    getAttrs: () => baseAttrs,
    bounds(attrs) {
      return pinBounds(facingOf(attrs), 1);
    },
    ports() {
      return [{ index: 0, dx: 0, dy: 0, width: 1, kind: 'output' }];
    },
    label(attrs) {
      const bds = pinBounds(facingOf(attrs), 1);
      return probeLabelLayout(
        bds,
        dirFromString(attrStr(attrs, 'labelloc', 'west'), 'west'),
        facingOf(attrs),
        attrStr(attrs, 'label', ''),
        attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT,
      );
    },
  };
}

function makeConstantDef(): CompDef {
  const baseAttrs: AttrDef[] = [A_FACING, A_WIDTH, { name: 'value', label: 'Value', kind: 'hexint', default: 1 }];
  return {
    lib: LIB_WIRING,
    name: 'Constant',
    kind: 'constant',
    tool: 'constant',
    baseAttrs,
    defaults: { facing: 'east', width: 1, value: 1 },
    getAttrs: () => baseAttrs,
    bounds: constantBounds,
    ports(attrs) {
      return [{ index: 0, dx: 0, dy: 0, width: widthOf(attrs), kind: 'output' }];
    },
    label: () => null,
  };
}

function makePowerDef(): CompDef {
  const baseAttrs: AttrDef[] = [A_FACING, A_WIDTH];
  return {
    lib: LIB_WIRING,
    name: 'Power',
    kind: 'power',
    tool: 'power',
    baseAttrs,
    defaults: { facing: 'north', width: 1 },
    getAttrs: () => baseAttrs,
    bounds: powerBounds,
    ports(attrs) {
      return [{ index: 0, dx: 0, dy: 0, width: widthOf(attrs), kind: 'output' }];
    },
    label: () => null,
  };
}

function makeGroundDef(): CompDef {
  const baseAttrs: AttrDef[] = [A_FACING, A_WIDTH];
  return {
    lib: LIB_WIRING,
    name: 'Ground',
    kind: 'ground',
    tool: 'ground',
    baseAttrs,
    defaults: { facing: 'south', width: 1 },
    getAttrs: () => baseAttrs,
    bounds: groundBounds,
    ports(attrs) {
      return [{ index: 0, dx: 0, dy: 0, width: widthOf(attrs), kind: 'output' }];
    },
    label: () => null,
  };
}

function makePullDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    A_FACING,
    {
      name: 'pull',
      label: 'Pull Direction',
      kind: 'option',
      default: '0',
      options: [
        { value: '0', label: 'Zero' },
        { value: '1', label: 'One' },
        { value: 'X', label: 'Error' },
      ],
    },
  ];
  return {
    lib: LIB_WIRING,
    name: 'Pull Resistor',
    kind: 'pull',
    tool: 'pull',
    baseAttrs,
    defaults: { facing: 'south', pull: '0' },
    getAttrs: () => baseAttrs,
    bounds: pullResistorBounds,
    ports() {
      return [{ index: 0, dx: 0, dy: 0, width: null, kind: 'inout' }];
    },
    label: () => null,
  };
}

function makeLedDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    A_FACING,
    { name: 'color', label: 'On Color', kind: 'color', default: '#f00000' },
    { name: 'offcolor', label: 'Off Color', kind: 'color', default: '#404040' },
    { name: 'active', label: 'Active On High?', kind: 'bool', default: true },
    A_LABEL,
    { name: 'labelloc', label: 'Label Location', kind: 'iolabelloc', default: 'center' },
    A_LABEL_FONT,
    A_LABEL_COLOR,
  ];
  return {
    lib: LIB_IO,
    name: 'LED',
    kind: 'led',
    tool: 'led',
    baseAttrs,
    defaults: {
      facing: 'west',
      color: '#f00000',
      offcolor: '#404040',
      active: true,
      label: '',
      labelloc: 'center',
      labelfont: DEFAULT_FONT,
      labelcolor: '#000000',
    },
    getAttrs: () => baseAttrs,
    bounds: ledBounds,
    ports() {
      return [{ index: 0, dx: 0, dy: 0, width: 1, kind: 'input' }];
    },
    label(attrs) {
      return ioLabelLayout(
        ledBounds(attrs),
        facingOf(attrs, 'west'),
        attrStr(attrs, 'labelloc', 'center'),
        attrStr(attrs, 'label', ''),
        attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT,
        attrStr(attrs, 'labelcolor', '#000000'),
        false,
      );
    },
  };
}

function makeButtonDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    A_FACING,
    { name: 'color', label: 'Color', kind: 'color', default: '#ffffff' },
    A_LABEL,
    { name: 'labelloc', label: 'Label Location', kind: 'iolabelloc', default: 'center' },
    A_LABEL_FONT,
    A_LABEL_COLOR,
  ];
  return {
    lib: LIB_IO,
    name: 'Button',
    kind: 'button',
    tool: 'button',
    baseAttrs,
    defaults: {
      facing: 'east',
      color: '#ffffff',
      label: '',
      labelloc: 'center',
      labelfont: DEFAULT_FONT,
      labelcolor: '#000000',
    },
    getAttrs: () => baseAttrs,
    bounds: buttonBounds,
    ports() {
      return [{ index: 0, dx: 0, dy: 0, width: 1, kind: 'output' }];
    },
    label(attrs) {
      return ioLabelLayout(
        buttonBounds(attrs),
        facingOf(attrs, 'east'),
        attrStr(attrs, 'labelloc', 'center'),
        attrStr(attrs, 'label', ''),
        attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT,
        attrStr(attrs, 'labelcolor', '#000000'),
        true,
      );
    },
  };
}

function makeNotDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    A_FACING,
    A_WIDTH,
    {
      name: 'size',
      label: 'Gate Size',
      kind: 'option',
      default: '30',
      options: [
        { value: '20', label: 'Narrow' },
        { value: '30', label: 'Wide' },
      ],
    },
    A_GATE_OUT,
    A_LABEL,
    A_LABEL_FONT,
  ];
  return {
    lib: LIB_GATES,
    name: 'NOT Gate',
    kind: 'not',
    tool: 'not',
    baseAttrs,
    defaults: {
      facing: 'east',
      width: 1,
      size: '30',
      out: '01',
      label: '',
      labelfont: DEFAULT_FONT,
    },
    getAttrs: () => baseAttrs,
    bounds: notGateBounds,
    ports(attrs) {
      const width = widthOf(attrs);
      const facing = facingOf(attrs);
      const dx = notGateSize(attrs) === 20 ? -20 : -30;
      const input = translateDir(0, 0, facing, dx);
      return [
        { index: 0, dx: 0, dy: 0, width, kind: 'output' },
        { index: 1, dx: input.x, dy: input.y, width, kind: 'input' },
      ];
    },
    label(attrs) {
      return notLikeLabel(attrs, notGateBounds(attrs));
    },
  };
}

function makeBufferDef(): CompDef {
  const baseAttrs: AttrDef[] = [A_FACING, A_WIDTH, A_GATE_OUT, A_LABEL, A_LABEL_FONT];
  return {
    lib: LIB_GATES,
    name: 'Buffer',
    kind: 'buffer',
    tool: 'buffer',
    baseAttrs,
    defaults: { facing: 'east', width: 1, out: '01', label: '', labelfont: DEFAULT_FONT },
    getAttrs: () => baseAttrs,
    bounds: notGateBounds,
    ports(attrs) {
      const width = widthOf(attrs);
      const input = translateDir(0, 0, facingOf(attrs), -20);
      return [
        { index: 0, dx: 0, dy: 0, width, kind: 'output' },
        { index: 1, dx: input.x, dy: input.y, width, kind: 'input' },
      ];
    },
    label(attrs) {
      return notLikeLabel(attrs, notGateBounds(attrs));
    },
  };
}

// ---------------------------------------------------------------------------
// Milestone 2 definitions (Wiring extras, Controlled gates, Plexers,
// Arithmetic, Memory, I/O) — ports to Logisim 2.7.2 std/* factories.
// ---------------------------------------------------------------------------

const opt = (value: string, label: string): AttrOption => ({ value, label });

const A_FACING_WEST: AttrDef = { name: 'facing', label: 'Facing', kind: 'direction', default: 'west' };
const A_TRIGGER: AttrDef = {
  name: 'trigger', label: 'Trigger', kind: 'option', default: 'rising',
  options: [opt('rising', 'Rising Edge'), opt('falling', 'Falling Edge'), opt('high', 'High Level'), opt('low', 'Low Level')],
};
const A_EDGE_TRIGGER: AttrDef = {
  name: 'trigger', label: 'Trigger', kind: 'option', default: 'rising',
  options: [opt('rising', 'Rising Edge'), opt('falling', 'Falling Edge')],
};
const A_SELECT_BITS: AttrDef = { name: 'select', label: 'Select Bits', kind: 'bitwidth', default: 1, min: 1, max: 5 };
const A_SELLOC: AttrDef = {
  name: 'selloc', label: 'Select Location', kind: 'option', default: 'bl',
  options: [opt('bl', 'Bottom/Left'), opt('tr', 'Top/Right')],
};
const A_TRISTATE_PLEX: AttrDef = { name: 'tristate', label: 'Three-state?', kind: 'bool', default: false };
const A_DISABLED_OUT: AttrDef = {
  name: 'disabled', label: 'Disabled Output', kind: 'option', default: 'Z',
  options: [opt('Z', 'Floating'), opt('0', 'Zero')],
};
const A_ENABLE_PLEX: AttrDef = { name: 'enable', label: 'Include Enable?', kind: 'bool', default: true };
const A_GATE_LOC: AttrDef = {
  name: 'gate', label: 'Gate Location', kind: 'option', default: 'tl',
  options: [opt('tl', 'Top/Left'), opt('br', 'Bottom/Right')],
};
const A_WIDTH8: AttrDef = { name: 'width', label: 'Data Bits', kind: 'bitwidth', default: 8, min: 1, max: 32 };

function widthAttr(defaultW: number): AttrDef {
  return { name: 'width', label: 'Data Bits', kind: 'bitwidth', default: defaultW, min: 1, max: 32 };
}
function labelTopCenter(attrs: Record<string, AttrValue>, yOff: number): LabelLayout | null {
  const text = attrStr(attrs, 'label', '');
  if (!text) return null;
  return {
    text, x: 0, y: yOff, halign: H_CENTER, valign: V_BASELINE,
    font: attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT, color: '#000000',
  };
}

// --- Splitter ---------------------------------------------------------------

/** SplitterAttributes.computeDistribution(fanout, bits, order) */
export function computeDistribution(fanout: number, bits: number, order = 1): number[] {
  const ret: number[] = new Array(Math.max(0, bits)).fill(0);
  if (bits <= 0 || fanout <= 0) return ret;
  if (order >= 0) {
    if (fanout >= bits) {
      for (let i = 0; i < bits; i++) ret[i] = i + 1;
    } else {
      let threadsPerEnd = Math.floor(bits / fanout);
      let endsWithExtra = bits % fanout;
      let curEnd = -1;
      let leftInEnd = 0;
      for (let i = 0; i < bits; i++) {
        if (leftInEnd === 0) {
          ++curEnd;
          leftInEnd = threadsPerEnd;
          if (endsWithExtra > 0) { ++leftInEnd; --endsWithExtra; }
        }
        ret[i] = 1 + curEnd;
        --leftInEnd;
      }
    }
  } else {
    if (fanout >= bits) {
      for (let i = 0; i < bits; i++) ret[i] = fanout - i;
    } else {
      let threadsPerEnd = Math.floor(bits / fanout);
      let endsWithExtra = bits % fanout;
      let curEnd = -1;
      let leftInEnd = 0;
      for (let i = bits - 1; i >= 0; i--) {
        if (leftInEnd === 0) {
          ++curEnd;
          leftInEnd = threadsPerEnd;
          if (endsWithExtra > 0) { ++leftInEnd; --endsWithExtra; }
        }
        ret[i] = 1 + curEnd;
        --leftInEnd;
      }
    }
  }
  return ret;
}

export interface SplitterInfo {
  fanout: number;
  incoming: number;
  /** per incoming bit: 0 = nowhere, else 1..fanout end index */
  bitEnd: number[];
  /** per incoming bit: position within its end, or -1 */
  bitThread: number[];
  /** width of each end (index 0..fanout-1 for ends 1..fanout) */
  endWidths: number[];
}

export function splitterInfo(attrs: Record<string, AttrValue>): SplitterInfo {
  const fanout = Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'fanout', 2))));
  const incoming = clampWidth(attrNum(attrs, 'incoming', 2));
  const dflt = computeDistribution(fanout, incoming, 1);
  const bitEnd: number[] = new Array(incoming);
  const bitThread: number[] = new Array(incoming).fill(-1);
  const endWidths: number[] = new Array(fanout).fill(0);
  for (let i = 0; i < incoming; i++) {
    const raw = attrs[`bit${i}`];
    let e = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : dflt[i];
    if (e < 0 || e > fanout) e = dflt[i];
    bitEnd[i] = e;
    if (e > 0) {
      bitThread[i] = endWidths[e - 1];
      endWidths[e - 1]++;
    }
  }
  return { fanout, incoming, bitEnd, bitThread, endWidths };
}

export interface SplitterParams {
  end0X: number; end0Y: number; ddx: number; ddy: number;
  endSpineDx: number; endSpineDy: number;
  spine0X: number; spine0Y: number; spine1X: number; spine1Y: number;
  textAngle: number; halign: number; valign: number; justify: number;
}

/** SplitterParameters constructor (circuit/SplitterParameters.java). */
export function splitterParams(attrs: Record<string, AttrValue>): SplitterParams {
  const appear = attrStr(attrs, 'appear', 'left');
  const fanout = splitterInfo(attrs).fanout;
  const facing = facingOf(attrs);
  const justify = appear === 'center' || appear === 'legacy' ? 0 : appear === 'right' ? 1 : -1;
  const width = 20;
  const offs = 6;
  if (facing === 'north' || facing === 'south') {
    const m = facing === 'north' ? 1 : -1;
    return {
      end0X: justify === 0 ? 10 * (Math.floor((fanout + 1) / 2) - 1) : m * justify < 0 ? -10 : 10 * fanout,
      end0Y: -m * width,
      ddx: -10, ddy: 0,
      endSpineDx: 0, endSpineDy: m * (width - offs),
      spine0X: m * justify * (10 * fanout - 1), spine0Y: -m * offs,
      spine1X: m * justify * offs, spine1Y: -m * offs,
      textAngle: 90,
      halign: m > 0 ? H_RIGHT : H_LEFT,
      valign: m * justify <= 0 ? V_BASELINE : V_TOP,
      justify,
    };
  }
  const m = facing === 'west' ? -1 : 1;
  return {
    end0X: m * width,
    end0Y: justify === 0 ? -10 * Math.floor(fanout / 2) : m * justify > 0 ? 10 : -10 * fanout,
    ddx: 0, ddy: 10,
    endSpineDx: -m * (width - offs), endSpineDy: 0,
    spine0X: m * offs, spine0Y: m * justify * (10 * fanout - 1),
    spine1X: m * offs, spine1Y: m * justify * offs,
    textAngle: 0,
    halign: m > 0 ? H_LEFT : H_RIGHT,
    valign: m * justify < 0 ? V_TOP : V_BASELINE,
    justify,
  };
}

export function splitterEnds(attrs: Record<string, AttrValue>): { x: number; y: number }[] {
  const info = splitterInfo(attrs);
  const p = splitterParams(attrs);
  const ends: { x: number; y: number }[] = [];
  for (let i = 0; i < info.fanout; i++) ends.push({ x: p.end0X + i * p.ddx, y: p.end0Y + i * p.ddy });
  return ends;
}

export function splitterBounds(attrs: Record<string, AttrValue>): Bounds {
  const p = splitterParams(attrs);
  const pts: { x: number; y: number }[] = [{ x: 0, y: 0 }, { x: p.spine0X, y: p.spine0Y }, { x: p.spine1X, y: p.spine1Y }];
  for (const e of splitterEnds(attrs)) pts.push(e, { x: e.x + p.endSpineDx, y: e.y + p.endSpineDy });
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const pt of pts) {
    x0 = Math.min(x0, pt.x); y0 = Math.min(y0, pt.y);
    x1 = Math.max(x1, pt.x); y1 = Math.max(y1, pt.y);
  }
  return mkBounds(x0 - 3, y0 - 3, x1 - x0 + 6, y1 - y0 + 6);
}

// --- Tunnel -----------------------------------------------------------------

export interface TunnelParams {
  facing: Direction; labelX: number; labelY: number; halign: number; valign: number;
}

export function tunnelParams(attrs: Record<string, AttrValue>): TunnelParams {
  const facing = facingOf(attrs, 'west');
  const margin = 5; // ARROW_MARGIN
  if (facing === 'north') return { facing, labelX: 0, labelY: margin, halign: H_CENTER, valign: V_TOP };
  if (facing === 'south') return { facing, labelX: 0, labelY: -margin, halign: H_CENTER, valign: V_BOTTOM };
  if (facing === 'east') return { facing, labelX: -margin, labelY: 0, halign: H_RIGHT, valign: V_CENTER_OVERALL };
  return { facing, labelX: margin, labelY: 0, halign: H_LEFT, valign: V_CENTER_OVERALL };
}

/** Tunnel.getOffsetBounds (metrics estimated like Tunnel's own fallback). */
export function tunnelBounds(attrs: Record<string, AttrValue>): Bounds {
  const tp = tunnelParams(attrs);
  const label = attrStr(attrs, 'label', '');
  const font = parseFont(attrStr(attrs, 'labelfont', DEFAULT_FONT));
  const ht = Math.max(1, Math.round(font.size));
  const wd = Math.trunc((ht * label.length) / 2);
  const minDim = 16 - 2 * 3; // ARROW_MIN_WIDTH - 2*MARGIN
  const bw = Math.max(minDim, wd);
  const bh = Math.max(minDim, ht);
  let bx: number;
  let by: number;
  if (tp.halign === H_LEFT) bx = tp.labelX;
  else if (tp.halign === H_RIGHT) bx = tp.labelX - bw;
  else bx = tp.labelX - Math.trunc(bw / 2);
  if (tp.valign === V_TOP) by = tp.labelY;
  else if (tp.valign === V_BOTTOM) by = tp.labelY - bh;
  else by = tp.labelY - Math.trunc(bh / 2);
  return mkBounds(bx - 3, by - 3, bw + 6, bh + 6);
}

// --- Transistor / TransmissionGate geometry ---------------------------------

function transVec(facing: Direction): { dx: number; dy: number } {
  switch (facing) {
    case 'north': return { dx: 0, dy: 1 };
    case 'east': return { dx: -1, dy: 0 };
    case 'south': return { dx: 0, dy: -1 };
    default: return { dx: 1, dy: 0 };
  }
}

function gateFlip(attrs: Record<string, AttrValue>): boolean {
  const facing = facingOf(attrs);
  const tl = attrStr(attrs, 'gate', 'tl') === 'tl';
  return (facing === 'south' || facing === 'west') === tl;
}

function transistorCenter(attrs: Record<string, AttrValue>): Loc {
  return translateDir(0, 0, facingOf(attrs), -20);
}

function diamondContains(attrs: Record<string, AttrValue>, lx: number, ly: number): boolean {
  const c = transistorCenter(attrs);
  return Math.abs(lx - c.x) + Math.abs(ly - c.y) < 24;
}

// --- Plexers geometry ---------------------------------------------------------

export function plexersContains(
  facing: Direction, bds: Bounds, lx: number, ly: number,
): boolean {
  if (!(lx >= bds.x - 1 && lx < bds.x + bds.w + 1 && ly >= bds.y - 1 && ly < bds.y + bds.h + 1)) return false;
  const x0 = bds.x, x1 = bds.x + bds.w, y0 = bds.y, y1 = bds.y + bds.h;
  if (facing === 'north' || facing === 'south') {
    if (lx < x0 + 5 || lx > x1 - 5) return facing === 'south' ? ly < y0 + 5 : ly > y1 - 5;
    return true;
  }
  if (ly < y0 + 5 || ly > y1 - 5) return facing === 'east' ? lx < x0 + 5 : lx > x1 - 5;
  return true;
}

function rotateEast(b: Bounds, facing: Direction): Bounds {
  return rotateBounds(b, 'east', facing, 0, 0);
}

function muxBounds(attrs: Record<string, AttrValue>): Bounds {
  const inputs = 1 << clampWidth(attrNum(attrs, 'select', 1));
  const dir = facingOf(attrs);
  if (inputs === 2) return rotateEast(mkBounds(-30, -20, 30, 40), dir);
  const offs = -(Math.floor(inputs / 2)) * 10 - 10;
  return rotateEast(mkBounds(-40, offs, 40, inputs * 10 + 20), dir);
}

function demuxBounds(attrs: Record<string, AttrValue>): Bounds {
  const outputs = 1 << clampWidth(attrNum(attrs, 'select', 1));
  const dir = facingOf(attrs);
  const bds = outputs === 2 ? mkBounds(0, -20, 30, 40) : mkBounds(0, -(Math.floor(outputs / 2)) * 10 - 10, 40, outputs * 10 + 20);
  return rotateEast(bds, dir);
}

function decoderBounds(attrs: Record<string, AttrValue>): Bounds {
  const facing = facingOf(attrs);
  const outputs = 1 << clampWidth(attrNum(attrs, 'select', 1));
  let reversed = facing === 'west' || facing === 'north';
  if (attrStr(attrs, 'selloc', 'bl') === 'tr') reversed = !reversed;
  const bds = outputs === 2
    ? mkBounds(-20, reversed ? 0 : -40, 30, 40)
    : mkBounds(-20, reversed ? -10 : -(outputs * 10 + 10), 40, outputs * 10 + 20);
  return rotateEast(bds, facing);
}

function selMultOf(attrs: Record<string, AttrValue>): number {
  return attrStr(attrs, 'selloc', 'bl') === 'bl' ? 1 : -1;
}

function muxPorts(attrs: Record<string, AttrValue>): PortDef[] {
  const dir = facingOf(attrs);
  const dataW = widthOf(attrs);
  const selW = clampWidth(attrNum(attrs, 'select', 1));
  const enable = attrBool(attrs, 'enable', true);
  const selMult = selMultOf(attrs);
  const inputs = 1 << selW;
  const ports: PortDef[] = [];
  let sel: Loc;
  if (inputs === 2) {
    let end0: Loc, end1: Loc;
    if (dir === 'west') { end0 = { x: 30, y: -10 }; end1 = { x: 30, y: 10 }; sel = { x: 20, y: selMult * 20 }; }
    else if (dir === 'north') { end0 = { x: -10, y: 30 }; end1 = { x: 10, y: 30 }; sel = { x: selMult * -20, y: 20 }; }
    else if (dir === 'south') { end0 = { x: -10, y: -30 }; end1 = { x: 10, y: -30 }; sel = { x: selMult * -20, y: -20 }; }
    else { end0 = { x: -30, y: -10 }; end1 = { x: -30, y: 10 }; sel = { x: -20, y: selMult * 20 }; }
    ports.push({ index: 0, dx: end0.x, dy: end0.y, width: dataW, kind: 'input' });
    ports.push({ index: 1, dx: end1.x, dy: end1.y, width: dataW, kind: 'input' });
  } else {
    let dx = -(Math.floor(inputs / 2)) * 10;
    let dy = dx;
    let ddx = 10, ddy = 10;
    if (dir === 'west') { dx = 40; ddx = 0; sel = { x: 20, y: selMult * (dy + 10 * inputs) }; }
    else if (dir === 'north') { dy = 40; ddy = 0; sel = { x: selMult * dx, y: 20 }; }
    else if (dir === 'south') { dy = -40; ddy = 0; sel = { x: selMult * dx, y: -20 }; }
    else { dx = -40; ddx = 0; sel = { x: -20, y: selMult * (dy + 10 * inputs) }; }
    for (let i = 0; i < inputs; i++) {
      ports.push({ index: i, dx, dy, width: dataW, kind: 'input' });
      dx += ddx; dy += ddy;
    }
  }
  const en = translateDir(sel!.x, sel!.y, dir, 10);
  ports.push({ index: inputs, dx: sel!.x, dy: sel!.y, width: selW, kind: 'input' });
  if (enable) ports.push({ index: inputs + 1, dx: en.x, dy: en.y, width: 1, kind: 'input' });
  ports.push({ index: ports.length, dx: 0, dy: 0, width: dataW, kind: 'output' });
  return ports;
}

function demuxPorts(attrs: Record<string, AttrValue>): PortDef[] {
  const facing = facingOf(attrs);
  const dataW = widthOf(attrs);
  const selW = clampWidth(attrNum(attrs, 'select', 1));
  const enable = attrBool(attrs, 'enable', true);
  const selMult = selMultOf(attrs);
  const outputs = 1 << selW;
  const ports: PortDef[] = [];
  let sel: Loc;
  if (outputs === 2) {
    let end0: Loc, end1: Loc;
    if (facing === 'west') { end0 = { x: -30, y: -10 }; end1 = { x: -30, y: 10 }; sel = { x: -20, y: selMult * 20 }; }
    else if (facing === 'north') { end0 = { x: -10, y: -30 }; end1 = { x: 10, y: -30 }; sel = { x: selMult * -20, y: -20 }; }
    else if (facing === 'south') { end0 = { x: -10, y: 30 }; end1 = { x: 10, y: 30 }; sel = { x: selMult * -20, y: 20 }; }
    else { end0 = { x: 30, y: -10 }; end1 = { x: 30, y: 10 }; sel = { x: 20, y: selMult * 20 }; }
    ports.push({ index: 0, dx: end0.x, dy: end0.y, width: dataW, kind: 'output' });
    ports.push({ index: 1, dx: end1.x, dy: end1.y, width: dataW, kind: 'output' });
  } else {
    let dx = -(Math.floor(outputs / 2)) * 10;
    let dy = dx;
    let ddx = 10, ddy = 10;
    if (facing === 'west') { dx = -40; ddx = 0; sel = { x: -20, y: selMult * (dy + 10 * outputs) }; }
    else if (facing === 'north') { dy = -40; ddy = 0; sel = { x: selMult * dx, y: -20 }; }
    else if (facing === 'south') { dy = 40; ddy = 0; sel = { x: selMult * dx, y: 20 }; }
    else { dx = 40; ddx = 0; sel = { x: 20, y: selMult * (dy + 10 * outputs) }; }
    for (let i = 0; i < outputs; i++) {
      ports.push({ index: i, dx, dy, width: dataW, kind: 'output' });
      dx += ddx; dy += ddy;
    }
  }
  const en = translateDir(sel!.x, sel!.y, facing, -10);
  ports.push({ index: outputs, dx: sel!.x, dy: sel!.y, width: selW, kind: 'input' });
  if (enable) ports.push({ index: outputs + 1, dx: en.x, dy: en.y, width: 1, kind: 'input' });
  ports.push({ index: ports.length, dx: 0, dy: 0, width: dataW, kind: 'input' });
  return ports;
}

function decoderPorts(attrs: Record<string, AttrValue>): PortDef[] {
  const facing = facingOf(attrs);
  const topRight = attrStr(attrs, 'selloc', 'bl') === 'tr';
  const selW = clampWidth(attrNum(attrs, 'select', 1));
  const enable = attrBool(attrs, 'enable', true);
  const outputs = 1 << selW;
  const ports: PortDef[] = [];
  if (outputs === 2) {
    let end0: Loc, end1: Loc;
    if (facing === 'north' || facing === 'south') {
      const y = facing === 'north' ? -10 : 10;
      if (topRight) { end0 = { x: -30, y }; end1 = { x: -10, y }; }
      else { end0 = { x: 10, y }; end1 = { x: 30, y }; }
    } else {
      const x = facing === 'west' ? -10 : 10;
      if (topRight) { end0 = { x, y: 10 }; end1 = { x, y: 30 }; }
      else { end0 = { x, y: -30 }; end1 = { x, y: -10 }; }
    }
    ports.push({ index: 0, dx: end0.x, dy: end0.y, width: 1, kind: 'output' });
    ports.push({ index: 1, dx: end1.x, dy: end1.y, width: 1, kind: 'output' });
  } else {
    let dx = 0, dy = 0, ddx = 0, ddy = 0;
    if (facing === 'north' || facing === 'south') {
      dy = facing === 'north' ? -20 : 20; ddy = 0;
      dx = topRight ? -10 * outputs : 0; ddx = 10;
    } else {
      dx = facing === 'west' ? -20 : 20; ddx = 0;
      dy = topRight ? 0 : -10 * outputs; ddy = 10;
    }
    for (let i = 0; i < outputs; i++) {
      ports.push({ index: i, dx, dy, width: 1, kind: 'output' });
      dx += ddx; dy += ddy;
    }
  }
  const en = translateDir(0, 0, facing, -10);
  ports.push({ index: outputs, dx: 0, dy: 0, width: selW, kind: 'input' });
  if (enable) ports.push({ index: outputs + 1, dx: en.x, dy: en.y, width: 1, kind: 'input' });
  return ports;
}

/** BitSelector select width (BitSelector.updatePorts). */
export function bitSelectorSelectBits(attrs: Record<string, AttrValue>): number {
  const data = clampWidth(attrNum(attrs, 'width', 8));
  const group = clampWidth(attrNum(attrs, 'group', 1));
  let groups = Math.ceil(data / group) - 1;
  let bits = 1;
  if (groups > 0) {
    while (groups !== 1) { groups >>= 1; bits++; }
  }
  return bits;
}

function bitSelectorPorts(attrs: Record<string, AttrValue>): PortDef[] {
  const facing = facingOf(attrs);
  const dataW = clampWidth(attrNum(attrs, 'width', 8));
  const groupW = clampWidth(attrNum(attrs, 'group', 1));
  let inPt: Loc, selPt: Loc;
  if (facing === 'west') { inPt = { x: 30, y: 0 }; selPt = { x: 10, y: 10 }; }
  else if (facing === 'north') { inPt = { x: 0, y: 30 }; selPt = { x: -10, y: 10 }; }
  else if (facing === 'south') { inPt = { x: 0, y: -30 }; selPt = { x: -10, y: -10 }; }
  else { inPt = { x: -30, y: 0 }; selPt = { x: -10, y: 10 }; }
  return [
    { index: 0, dx: 0, dy: 0, width: groupW, kind: 'output' },
    { index: 1, dx: inPt.x, dy: inPt.y, width: dataW, kind: 'input' },
    { index: 2, dx: selPt.x, dy: selPt.y, width: bitSelectorSelectBits(attrs), kind: 'input' },
  ];
}

// --- Controlled Buffer / Inverter ------------------------------------------

export const CONTROLLED_SIZE_OPTIONS: AttrOption[] = [opt('20', 'Narrow'), opt('30', 'Wide')];

export function controlledBounds(attrs: Record<string, AttrValue>, isInverter: boolean): Bounds {
  let w = 20;
  if (isInverter && attrStr(attrs, 'size', '30') !== '20') w = 30;
  const facing = facingOf(attrs);
  if (facing === 'north') return mkBounds(-10, 0, 20, w);
  if (facing === 'south') return mkBounds(-10, -w, 20, w);
  if (facing === 'west') return mkBounds(0, -10, w, 20);
  return mkBounds(-w, -10, w, 20);
}

function controlledPorts(attrs: Record<string, AttrValue>, isInverter: boolean): PortDef[] {
  const facing = facingOf(attrs);
  const bds = controlledBounds(attrs, isInverter);
  const d = Math.max(bds.w, bds.h) - 20;
  const rev = oppositeDir(facing);
  const loc1 = translateDir(0, 0, rev, 20 + d);
  const leftHanded = attrStr(attrs, 'control', 'right') === 'left';
  const loc2 = translateDir(0, 0, rev, 10 + d, leftHanded ? 10 : -10);
  const w = widthOf(attrs);
  return [
    { index: 0, dx: 0, dy: 0, width: w, kind: 'output' },
    { index: 1, dx: loc1.x, dy: loc1.y, width: w, kind: 'input' },
    { index: 2, dx: loc2.x, dy: loc2.y, width: 1, kind: 'input' },
  ];
}

// --- Memory helpers -----------------------------------------------------------

export function memDisplayColumns(addrBits: number, dataBits: number): number {
  if (addrBits <= 12) {
    if (dataBits <= 8) return dataBits <= 4 ? 8 : 4;
    return dataBits <= 16 ? 2 : 1;
  }
  return dataBits <= 8 ? 2 : 1;
}

export function memAddrBits(attrs: Record<string, AttrValue>): number {
  return Math.max(2, Math.min(24, Math.round(attrNum(attrs, 'addrWidth', 8))));
}
export function memDataBits(attrs: Record<string, AttrValue>): number {
  return clampWidth(attrNum(attrs, 'dataWidth', 8));
}

const A_ADDR_WIDTH: AttrDef = { name: 'addrWidth', label: 'Address Bit Width', kind: 'bitwidth', default: 8, min: 2, max: 24 };
const A_DATA_WIDTH: AttrDef = { name: 'dataWidth', label: 'Data Bit Width', kind: 'bitwidth', default: 8, min: 1, max: 32 };

function ramRomPorts(attrs: Record<string, AttrValue>, isRam: boolean): PortDef[] {
  const aw = memAddrBits(attrs);
  const dw = memDataBits(attrs);
  const ports: PortDef[] = [
    { index: 0, dx: 0, dy: 0, width: dw, kind: 'inout' },
    { index: 1, dx: -140, dy: 0, width: aw, kind: 'input' },
    { index: 2, dx: -90, dy: 40, width: 1, kind: 'input' },
  ];
  if (!isRam) return ports;
  const bus = attrStr(attrs, 'bus', 'combined');
  ports.push({ index: 3, dx: -50, dy: 40, width: 1, kind: 'input' }); // OE
  ports.push({ index: 4, dx: -30, dy: 40, width: 1, kind: 'input' }); // CLR
  if (bus !== 'asynch') ports.push({ index: 5, dx: -70, dy: 40, width: 1, kind: 'input' }); // CLK
  if (bus === 'separate') {
    ports.push({ index: 6, dx: -110, dy: 40, width: 1, kind: 'input' }); // WE
    ports.push({ index: 7, dx: -140, dy: 20, width: dw, kind: 'input' }); // DIN
  }
  return ports;
}

// --- I/O helpers --------------------------------------------------------------

export interface SegRect { x: number; y: number; w: number; h: number }

/** SevenSegment.SEGMENTS (relative to bounds.x+5, bounds.y) */
export const SEVEN_SEGMENTS: SegRect[] = [
  { x: 3, y: 8, w: 19, h: 4 },
  { x: 23, y: 10, w: 4, h: 19 },
  { x: 23, y: 30, w: 4, h: 19 },
  { x: 3, y: 47, w: 19, h: 4 },
  { x: -2, y: 30, w: 4, h: 19 },
  { x: -2, y: 10, w: 4, h: 19 },
  { x: 3, y: 28, w: 19, h: 4 },
];

/** HexDigit.propagate: map a 4-bit value (or -1 for unknown) + dp to the 8-bit segment summary. */
export function hexDigitSummary(value: number, dp: boolean): number {
  let segs: number;
  switch (value) {
    case 0: segs = 0x1110111; break;
    case 1: segs = 0x0000011; break;
    case 2: segs = 0x0111110; break;
    case 3: segs = 0x0011111; break;
    case 4: segs = 0x1001011; break;
    case 5: segs = 0x1011101; break;
    case 6: segs = 0x1111101; break;
    case 7: segs = 0x0010011; break;
    case 8: segs = 0x1111111; break;
    case 9: segs = 0x1011011; break;
    case 10: segs = 0x1111011; break;
    case 11: segs = 0x1101101; break;
    case 12: segs = 0x1110100; break;
    case 13: segs = 0x0101111; break;
    case 14: segs = 0x1111100; break;
    case 15: segs = 0x1111000; break;
    default: segs = 0x0001000; break;
  }
  let summary = 0;
  if ((segs & 0x1) !== 0) summary |= 4;
  if ((segs & 0x10) !== 0) summary |= 2;
  if ((segs & 0x100) !== 0) summary |= 8;
  if ((segs & 0x1000) !== 0) summary |= 64;
  if ((segs & 0x10000) !== 0) summary |= 1;
  if ((segs & 0x100000) !== 0) summary |= 16;
  if ((segs & 0x1000000) !== 0) summary |= 32;
  if (dp) summary |= 128;
  return summary;
}

export function dotMatrixRows(attrs: Record<string, AttrValue>): number {
  return Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'matrixrows', 7))));
}
export function dotMatrixCols(attrs: Record<string, AttrValue>): number {
  return Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'matrixcols', 5))));
}

function dotMatrixBounds(attrs: Record<string, AttrValue>): Bounds {
  const type = attrStr(attrs, 'inputtype', 'column');
  const rows = dotMatrixRows(attrs);
  const cols = dotMatrixCols(attrs);
  if (type === 'column') return mkBounds(-5, -10 * rows, 10 * cols, 10 * rows);
  if (type === 'row') return mkBounds(0, -5, 10 * cols, 10 * rows);
  if (rows === 1) return mkBounds(0, -5, 10 * cols, 10 * rows);
  return mkBounds(0, -5 * rows + 5, 10 * cols, 10 * rows);
}

function dotMatrixPorts(attrs: Record<string, AttrValue>): PortDef[] {
  const type = attrStr(attrs, 'inputtype', 'column');
  const rows = dotMatrixRows(attrs);
  const cols = dotMatrixCols(attrs);
  const ports: PortDef[] = [];
  if (type === 'column') {
    for (let i = 0; i < cols; i++) ports.push({ index: i, dx: 10 * i, dy: 0, width: rows, kind: 'input' });
  } else if (type === 'row') {
    for (let i = 0; i < rows; i++) ports.push({ index: i, dx: 0, dy: 10 * i, width: cols, kind: 'input' });
  } else if (rows <= 1) {
    ports.push({ index: 0, dx: 0, dy: 0, width: cols, kind: 'input' });
  } else if (cols <= 1) {
    ports.push({ index: 0, dx: 0, dy: 0, width: rows, kind: 'input' });
  } else {
    ports.push({ index: 0, dx: 0, dy: 0, width: cols, kind: 'input' });
    ports.push({ index: 1, dx: 0, dy: 10, width: rows, kind: 'input' });
  }
  return ports;
}

function ttyBounds(attrs: Record<string, AttrValue>): Bounds {
  const rows = Math.max(1, Math.min(48, Math.round(attrNum(attrs, 'rows', 8))));
  const cols = Math.max(1, Math.min(120, Math.round(attrNum(attrs, 'cols', 32))));
  const width = Math.max(30, 10 + cols * 7);
  const height = Math.max(30, 10 + rows * 15);
  return mkBounds(0, 10 - height, width, height);
}

// ---------------------------------------------------------------------------
// M2 CompDef factories
// ---------------------------------------------------------------------------

function makeSplitterDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    A_FACING,
    { name: 'fanout', label: 'Fan Out', kind: 'int', default: 2, min: 1, max: 32 },
    { name: 'incoming', label: 'Bit Width In', kind: 'bitwidth', default: 2, min: 1, max: 32 },
    {
      name: 'appear', label: 'Appearance', kind: 'option', default: 'left',
      options: [opt('left', 'Left-handed'), opt('right', 'Right-handed'), opt('center', 'Centered'), opt('legacy', 'Legacy')],
    },
  ];
  const defaults: Record<string, AttrValue> = { facing: 'east', fanout: 2, incoming: 2, appear: 'left', bit0: 1, bit1: 2 };
  const def: CompDef = {
    lib: LIB_WIRING, name: 'Splitter', kind: 'splitter', tool: 'splitter',
    baseAttrs, defaults,
    getAttrs(attrs) {
      const list = baseAttrs.slice();
      const info = splitterInfo(attrs);
      const dist = computeDistribution(info.fanout, info.incoming, 1);
      const facing = facingOf(attrs);
      const isVertical = facing === 'east' || facing === 'west';
      for (let i = 0; i < info.incoming; i++) {
        const options: AttrOption[] = [opt('none', 'None')];
        for (let e = 0; e < info.fanout; e++) {
          const d = e;
          let lab = `${d}`;
          let noteDir: string | null = null;
          if (d === 0) noteDir = isVertical ? 'East' : 'North';
          else if (e === info.fanout - 1) noteDir = isVertical ? 'West' : 'South';
          if (noteDir) lab += ` (${noteDir})`;
          options.push(opt(String(d), lab));
        }
        list.push({ name: `bit${i}`, label: `Bit ${i}`, kind: 'bitout', default: dist[i], options });
      }
      return list;
    },
    bounds(attrs) { return splitterBounds(attrs); },
    ports(attrs) {
      const info = splitterInfo(attrs);
      const p = splitterParams(attrs);
      const ports: PortDef[] = [{ index: 0, dx: 0, dy: 0, width: info.incoming, kind: 'inout' }];
      for (let i = 0; i < info.fanout; i++) {
        const w = info.endWidths[i];
        ports.push({
          index: i + 1, dx: p.end0X + i * p.ddx, dy: p.end0Y + i * p.ddy,
          width: w > 0 ? w : null, kind: 'inout',
        });
      }
      return ports;
    },
    label: () => null,
    contains(attrs, lx, ly) {
      const bds = splitterBounds(attrs);
      if (!boundsContains(bds, lx, ly)) return false;
      const facing = facingOf(attrs);
      const manhattan = Math.abs(lx) + Math.abs(ly);
      if (facing === 'east' || facing === 'west') return Math.abs(lx) > 5 || manhattan <= 5;
      return Math.abs(ly) > 5 || manhattan <= 5;
    },
  };
  return def;
}

function makeTunnelDef(): CompDef {
  const baseAttrs: AttrDef[] = [A_FACING_WEST, A_WIDTH, A_LABEL, A_LABEL_FONT];
  return {
    lib: LIB_WIRING, name: 'Tunnel', kind: 'tunnel', tool: 'tunnel',
    baseAttrs,
    defaults: { facing: 'west', width: 1, label: '', labelfont: DEFAULT_FONT },
    getAttrs: () => baseAttrs,
    bounds: tunnelBounds,
    ports(attrs) {
      return [{ index: 0, dx: 0, dy: 0, width: widthOf(attrs), kind: 'inout' }];
    },
    label(attrs) {
      const text = attrStr(attrs, 'label', '');
      if (!text) return null;
      const tp = tunnelParams(attrs);
      return {
        text, x: tp.labelX, y: tp.labelY, halign: tp.halign, valign: tp.valign,
        font: attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT, color: '#000000',
      };
    },
  };
}

function makeTransistorDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    {
      name: 'type', label: 'Type', kind: 'option', default: 'p',
      options: [opt('p', 'P-Type'), opt('n', 'N-Type')],
    },
    A_FACING, A_GATE_LOC, widthAttr(1),
  ];
  return {
    lib: LIB_WIRING, name: 'Transistor', kind: 'transistor', tool: 'transistor',
    baseAttrs,
    defaults: { type: 'p', facing: 'east', gate: 'tl', width: 1 },
    getAttrs: () => baseAttrs,
    bounds(attrs) {
      const facing = facingOf(attrs);
      const delta = attrStr(attrs, 'gate', 'tl') === 'tl' ? -20 : 0;
      if (facing === 'north') return mkBounds(delta, 0, 20, 40);
      if (facing === 'south') return mkBounds(delta, -40, 20, 40);
      if (facing === 'west') return mkBounds(0, delta, 40, 20);
      return mkBounds(-40, delta, 40, 20);
    },
    ports(attrs) {
      const facing = facingOf(attrs);
      const { dx, dy } = transVec(facing);
      const flip = gateFlip(attrs);
      const gatePort = flip
        ? { x: 20 * (dx + dy), y: 20 * (-dx + dy) }
        : { x: 20 * (dx - dy), y: 20 * (dx + dy) };
      const w = widthOf(attrs);
      return [
        { index: 0, dx: 0, dy: 0, width: w, kind: 'output' },
        { index: 1, dx: 40 * dx, dy: 40 * dy, width: w, kind: 'input' },
        { index: 2, dx: gatePort.x, dy: gatePort.y, width: 1, kind: 'input' },
      ];
    },
    label: () => null,
    contains(attrs, lx, ly) {
      const bds = this.bounds(attrs);
      if (!boundsContains(bds, lx, ly)) return false;
      return diamondContains(attrs, lx, ly);
    },
  };
}

function makeTransmissionDef(): CompDef {
  const baseAttrs: AttrDef[] = [A_FACING, A_GATE_LOC, widthAttr(1)];
  return {
    lib: LIB_WIRING, name: 'Transmission Gate', kind: 'transmission', tool: 'transmission',
    baseAttrs,
    defaults: { facing: 'east', gate: 'tl', width: 1 },
    getAttrs: () => baseAttrs,
    bounds(attrs) {
      return rotateBounds(mkBounds(0, -20, 40, 40), 'west', facingOf(attrs), 0, 0);
    },
    ports(attrs) {
      const facing = facingOf(attrs);
      const { dx, dy } = transVec(facing);
      const flip = gateFlip(attrs);
      const portA = { x: 20 * (dx - dy), y: 20 * (dx + dy) };
      const portB = { x: 20 * (dx + dy), y: 20 * (-dx + dy) };
      const w = widthOf(attrs);
      const gate0 = flip ? portB : portA;
      const gate1 = flip ? portA : portB;
      return [
        { index: 0, dx: 0, dy: 0, width: w, kind: 'output' },
        { index: 1, dx: 40 * dx, dy: 40 * dy, width: w, kind: 'input' },
        { index: 2, dx: gate0.x, dy: gate0.y, width: 1, kind: 'input' },
        { index: 3, dx: gate1.x, dy: gate1.y, width: 1, kind: 'input' },
      ];
    },
    label: () => null,
    contains(attrs, lx, ly) {
      const bds = this.bounds(attrs);
      if (!boundsContains(bds, lx, ly)) return false;
      return diamondContains(attrs, lx, ly);
    },
  };
}

function makeBitExtenderDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    { name: 'in_width', label: 'Bit Width In', kind: 'bitwidth', default: 8, min: 1, max: 32 },
    { name: 'out_width', label: 'Bit Width Out', kind: 'bitwidth', default: 16, min: 1, max: 32 },
    {
      name: 'type', label: 'Extension Type', kind: 'option', default: 'zero',
      options: [opt('zero', 'Zero'), opt('one', 'One'), opt('sign', 'Sign'), opt('input', 'Input')],
    },
  ];
  return {
    lib: LIB_WIRING, name: 'Bit Extender', kind: 'bitextender', tool: 'bitextender',
    baseAttrs,
    defaults: { in_width: 8, out_width: 16, type: 'zero' },
    getAttrs: () => baseAttrs,
    bounds: () => mkBounds(-40, -20, 40, 40),
    ports(attrs) {
      const ports: PortDef[] = [
        { index: 0, dx: 0, dy: 0, width: clampWidth(attrNum(attrs, 'out_width', 16)), kind: 'output' },
        { index: 1, dx: -40, dy: 0, width: clampWidth(attrNum(attrs, 'in_width', 8)), kind: 'input' },
      ];
      if (attrStr(attrs, 'type', 'zero') === 'input') {
        ports.push({ index: 2, dx: -20, dy: -20, width: 1, kind: 'input' });
      }
      return ports;
    },
    label: () => null,
  };
}

function makeControlledDef(isInverter: boolean): CompDef {
  const name = isInverter ? 'Controlled Inverter' : 'Controlled Buffer';
  const tool: ToolId = isInverter ? 'controlled-inverter' : 'controlled-buffer';
  const controlAttr: AttrDef = {
    name: 'control', label: 'Control Line Location', kind: 'option', default: 'right',
    options: [opt('right', 'Right-Handed'), opt('left', 'Left-Handed')],
  };
  const sizeAttr: AttrDef = { name: 'size', label: 'Gate Size', kind: 'option', default: '30', options: CONTROLLED_SIZE_OPTIONS };
  const baseAttrs: AttrDef[] = isInverter
    ? [A_FACING, widthAttr(1), sizeAttr, controlAttr, A_LABEL, A_LABEL_FONT]
    : [A_FACING, widthAttr(1), controlAttr, A_LABEL, A_LABEL_FONT];
  const defaults: Record<string, AttrValue> = { facing: 'east', width: 1, control: 'right', label: '', labelfont: DEFAULT_FONT };
  if (isInverter) defaults.size = '30';
  return {
    lib: LIB_GATES, name, kind: 'controlled', tool,
    baseAttrs, defaults,
    getAttrs: () => baseAttrs,
    bounds(attrs) { return controlledBounds(attrs, isInverter); },
    ports(attrs) { return controlledPorts(attrs, isInverter); },
    label(attrs) { return notLikeLabel(attrs, controlledBounds(attrs, isInverter)); },
  };
}

function makeMultiplexerDef(): CompDef {
  const baseAttrs: AttrDef[] = [A_FACING, A_SELLOC, A_SELECT_BITS, widthAttr(1), A_DISABLED_OUT, A_ENABLE_PLEX];
  return {
    lib: LIB_PLEXERS, name: 'Multiplexer', kind: 'multiplexer', tool: 'multiplexer',
    baseAttrs,
    defaults: { facing: 'east', selloc: 'bl', select: 1, width: 1, disabled: 'Z', enable: true },
    getAttrs: () => baseAttrs,
    bounds: muxBounds,
    ports: muxPorts,
    label: () => null,
    contains(attrs, lx, ly) { return plexersContains(facingOf(attrs), muxBounds(attrs), lx, ly); },
  };
}

function makeDemultiplexerDef(): CompDef {
  const baseAttrs: AttrDef[] = [A_FACING, A_SELLOC, A_SELECT_BITS, widthAttr(1), A_TRISTATE_PLEX, A_DISABLED_OUT, A_ENABLE_PLEX];
  return {
    lib: LIB_PLEXERS, name: 'Demultiplexer', kind: 'demultiplexer', tool: 'demultiplexer',
    baseAttrs,
    defaults: { facing: 'east', selloc: 'bl', select: 1, width: 1, tristate: false, disabled: 'Z', enable: true },
    getAttrs: () => baseAttrs,
    bounds: demuxBounds,
    ports: demuxPorts,
    label: () => null,
    contains(attrs, lx, ly) {
      return plexersContains(oppositeDir(facingOf(attrs)), demuxBounds(attrs), lx, ly);
    },
  };
}

function makeDecoderDef(): CompDef {
  const baseAttrs: AttrDef[] = [A_FACING, A_SELLOC, A_SELECT_BITS, A_TRISTATE_PLEX, A_DISABLED_OUT, A_ENABLE_PLEX];
  return {
    lib: LIB_PLEXERS, name: 'Decoder', kind: 'decoder', tool: 'decoder',
    baseAttrs,
    defaults: { facing: 'east', selloc: 'bl', select: 1, tristate: false, disabled: 'Z', enable: true },
    getAttrs: () => baseAttrs,
    bounds: decoderBounds,
    ports: decoderPorts,
    label: () => null,
    contains(attrs, lx, ly) {
      return plexersContains(oppositeDir(facingOf(attrs)), decoderBounds(attrs), lx, ly);
    },
  };
}

function makePriorityEncoderDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    A_FACING,
    { name: 'select', label: 'Select Bits', kind: 'bitwidth', default: 3, min: 1, max: 5 },
    A_DISABLED_OUT,
  ];
  return {
    lib: LIB_PLEXERS, name: 'Priority Encoder', kind: 'priority-encoder', tool: 'priority-encoder',
    baseAttrs,
    defaults: { facing: 'east', select: 3, disabled: 'Z' },
    getAttrs: () => baseAttrs,
    bounds(attrs) {
      const dir = facingOf(attrs);
      const inputs = 1 << clampWidth(attrNum(attrs, 'select', 3));
      const offs = -5 * inputs;
      const len = 10 * inputs + 10;
      if (dir === 'north') return mkBounds(offs, 0, len, 40);
      if (dir === 'south') return mkBounds(offs, -40, len, 40);
      if (dir === 'west') return mkBounds(0, offs, 40, len);
      return mkBounds(-40, offs, 40, len);
    },
    ports(attrs) {
      const dir = facingOf(attrs);
      const selW = clampWidth(attrNum(attrs, 'select', 3));
      const n = 1 << selW;
      const ports: PortDef[] = [];
      if (dir === 'north' || dir === 'south') {
        const x = -5 * n + 10;
        const y = dir === 'north' ? 40 : -40;
        for (let i = 0; i < n; i++) ports.push({ index: i, dx: x + 10 * i, dy: y, width: 1, kind: 'input' });
        ports.push({ index: n, dx: 0, dy: 0, width: selW, kind: 'output' });
        ports.push({ index: n + 1, dx: x + 10 * n, dy: y / 2, width: 1, kind: 'input' });
        ports.push({ index: n + 2, dx: x - 10, dy: y / 2, width: 1, kind: 'output' });
        ports.push({ index: n + 3, dx: 10, dy: 0, width: 1, kind: 'output' });
      } else {
        const x = dir === 'east' ? -40 : 40;
        const y = -5 * n + 10;
        for (let i = 0; i < n; i++) ports.push({ index: i, dx: x, dy: y + 10 * i, width: 1, kind: 'input' });
        ports.push({ index: n, dx: 0, dy: 0, width: selW, kind: 'output' });
        ports.push({ index: n + 1, dx: x / 2, dy: y + 10 * n, width: 1, kind: 'input' });
        ports.push({ index: n + 2, dx: x / 2, dy: y - 10, width: 1, kind: 'output' });
        ports.push({ index: n + 3, dx: 0, dy: 10, width: 1, kind: 'output' });
      }
      return ports;
    },
    label: () => null,
  };
}

function makeBitSelectorDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    A_FACING,
    { name: 'width', label: 'Data Bits', kind: 'bitwidth', default: 8, min: 1, max: 32 },
    { name: 'group', label: 'Output Bits', kind: 'bitwidth', default: 1, min: 1, max: 32 },
  ];
  return {
    lib: LIB_PLEXERS, name: 'BitSelector', kind: 'bit-selector', tool: 'bit-selector',
    baseAttrs,
    defaults: { facing: 'east', width: 8, group: 1 },
    getAttrs: () => baseAttrs,
    bounds(attrs) { return rotateEast(mkBounds(-30, -15, 30, 30), facingOf(attrs)); },
    ports: bitSelectorPorts,
    label: () => null,
  };
}

function arithBounds(): Bounds { return mkBounds(-40, -20, 40, 40); }

function makeAdderLikeDef(
  name: string, kind: CompKind, tool: ToolId,
  carryKind: 'in1' | 'width' | 'borrow',
): CompDef {
  const baseAttrs: AttrDef[] = [widthAttr(8)];
  return {
    lib: LIB_ARITH, name, kind, tool,
    baseAttrs,
    defaults: { width: 8 },
    getAttrs: () => baseAttrs,
    bounds: arithBounds,
    ports(attrs) {
      const w = widthOf(attrs);
      const cw = carryKind === 'width' ? w : 1;
      return [
        { index: 0, dx: -40, dy: -10, width: w, kind: 'input' },
        { index: 1, dx: -40, dy: 10, width: w, kind: 'input' },
        { index: 2, dx: 0, dy: 0, width: w, kind: 'output' },
        { index: 3, dx: -20, dy: -20, width: cw, kind: 'input' },
        // Adder declares C_OUT as INPUT in Java (quirk); drive it as an output.
        { index: 4, dx: -20, dy: 20, width: cw, kind: 'output' },
      ];
    },
    label: () => null,
  };
}

function makeDividerDef(): CompDef {
  const baseAttrs: AttrDef[] = [widthAttr(8)];
  return {
    lib: LIB_ARITH, name: 'Divider', kind: 'divider', tool: 'divider',
    baseAttrs, defaults: { width: 8 },
    getAttrs: () => baseAttrs,
    bounds: arithBounds,
    ports(attrs) {
      const w = widthOf(attrs);
      return [
        { index: 0, dx: -40, dy: -10, width: w, kind: 'input' },
        { index: 1, dx: -40, dy: 10, width: w, kind: 'input' },
        { index: 2, dx: 0, dy: 0, width: w, kind: 'output' },
        { index: 3, dx: -20, dy: -20, width: w, kind: 'input' },
        { index: 4, dx: -20, dy: 20, width: w, kind: 'output' },
      ];
    },
    label: () => null,
  };
}

function makeNegatorDef(): CompDef {
  const baseAttrs: AttrDef[] = [widthAttr(8)];
  return {
    lib: LIB_ARITH, name: 'Negator', kind: 'negator', tool: 'negator',
    baseAttrs, defaults: { width: 8 },
    getAttrs: () => baseAttrs,
    bounds: arithBounds,
    ports(attrs) {
      const w = widthOf(attrs);
      return [
        { index: 0, dx: -40, dy: 0, width: w, kind: 'input' },
        { index: 1, dx: 0, dy: 0, width: w, kind: 'output' },
      ];
    },
    label: () => null,
  };
}

function makeComparatorDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    widthAttr(8),
    {
      name: 'mode', label: 'Numeric Type', kind: 'option', default: 'twosComplement',
      options: [opt('twosComplement', "2's Complement"), opt('unsigned', 'Unsigned')],
    },
  ];
  return {
    lib: LIB_ARITH, name: 'Comparator', kind: 'comparator', tool: 'comparator',
    baseAttrs,
    defaults: { width: 8, mode: 'twosComplement' },
    getAttrs: () => baseAttrs,
    bounds: arithBounds,
    ports(attrs) {
      const w = widthOf(attrs);
      return [
        { index: 0, dx: -40, dy: -10, width: w, kind: 'input' },
        { index: 1, dx: -40, dy: 10, width: w, kind: 'input' },
        { index: 2, dx: 0, dy: -10, width: 1, kind: 'output' },
        { index: 3, dx: 0, dy: 0, width: 1, kind: 'output' },
        { index: 4, dx: 0, dy: 10, width: 1, kind: 'output' },
      ];
    },
    label: () => null,
  };
}

export function shifterDistanceBits(attrs: Record<string, AttrValue>): number {
  const data = clampWidth(attrNum(attrs, 'width', 8));
  let shift = 1;
  while ((1 << shift) < data) shift++;
  return shift;
}

function makeShifterDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    widthAttr(8),
    {
      name: 'shift', label: 'Shift Type', kind: 'option', default: 'll',
      options: [
        opt('ll', 'Logical Left'), opt('lr', 'Logical Right'), opt('ar', 'Arithmetic Right'),
        opt('rl', 'Rotate Left'), opt('rr', 'Rotate Right'),
      ],
    },
  ];
  return {
    lib: LIB_ARITH, name: 'Shifter', kind: 'shifter', tool: 'shifter',
    baseAttrs,
    defaults: { width: 8, shift: 'll' },
    getAttrs: () => baseAttrs,
    bounds: arithBounds,
    ports(attrs) {
      const w = widthOf(attrs);
      return [
        { index: 0, dx: -40, dy: -10, width: w, kind: 'input' },
        { index: 1, dx: -40, dy: 10, width: shifterDistanceBits(attrs), kind: 'input' },
        { index: 2, dx: 0, dy: 0, width: w, kind: 'output' },
      ];
    },
    label: () => null,
  };
}

export function bitAdderOutWidth(attrs: Record<string, AttrValue>): number {
  const width = clampWidth(attrNum(attrs, 'width', 8));
  const inputs = Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'inputs', 1))));
  let outBits = 1;
  while ((1 << outBits) <= width * inputs) outBits++;
  return outBits;
}

function makeBitAdderDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    widthAttr(8),
    { name: 'inputs', label: 'Number Of Inputs', kind: 'int', default: 1, min: 1, max: 32 },
  ];
  return {
    lib: LIB_ARITH, name: 'BitAdder', kind: 'bit-adder', tool: 'bit-adder',
    baseAttrs,
    defaults: { width: 8, inputs: 1 },
    getAttrs: () => baseAttrs,
    bounds(attrs) {
      const inputs = Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'inputs', 1))));
      const h = Math.max(40, 10 * inputs);
      const y = inputs < 4 ? 20 : Math.floor((inputs - 1) / 2) * 10 + 5;
      return mkBounds(-40, -y, 40, h);
    },
    ports(attrs) {
      const w = widthOf(attrs);
      const inputs = Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'inputs', 1))));
      let y = 0;
      let dy = 10;
      switch (inputs) {
        case 1: y = 0; break;
        case 2: y = -10; dy = 20; break;
        case 3: y = -10; break;
        default: y = Math.floor((inputs - 1) / 2) * -10;
      }
      const ports: PortDef[] = [{ index: 0, dx: 0, dy: 0, width: bitAdderOutWidth(attrs), kind: 'output' }];
      for (let i = 0; i < inputs; i++) {
        ports.push({ index: i + 1, dx: -40, dy: y + i * dy, width: w, kind: 'input' });
      }
      return ports;
    },
    label: () => null,
  };
}

export function bitFinderOutWidth(attrs: Record<string, AttrValue>): number {
  const w = clampWidth(attrNum(attrs, 'width', 8));
  let outBits = 1;
  while ((1 << outBits) <= w - 1) outBits++;
  return outBits;
}

function makeBitFinderDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    widthAttr(8),
    {
      name: 'type', label: 'Type', kind: 'option', default: 'low1',
      options: [
        opt('low1', 'Lowest-order 1'), opt('high1', 'Highest-order 1'),
        opt('low0', 'Lowest-order 0'), opt('high0', 'Highest-order 0'),
      ],
    },
  ];
  return {
    lib: LIB_ARITH, name: 'BitFinder', kind: 'bit-finder', tool: 'bit-finder',
    baseAttrs,
    defaults: { width: 8, type: 'low1' },
    getAttrs: () => baseAttrs,
    bounds: arithBounds,
    ports(attrs) {
      const w = widthOf(attrs);
      return [
        { index: 0, dx: -20, dy: 20, width: 1, kind: 'output' },
        { index: 1, dx: 0, dy: 0, width: bitFinderOutWidth(attrs), kind: 'output' },
        { index: 2, dx: -40, dy: 0, width: w, kind: 'input' },
      ];
    },
    label: () => null,
  };
}

function makeFlipFlopDef(
  name: string, kind: CompKind, tool: ToolId,
  numInputs: number, allowLevel: boolean, inputNames: string[],
): CompDef {
  const baseAttrs: AttrDef[] = [allowLevel ? A_TRIGGER : A_EDGE_TRIGGER, A_LABEL, A_LABEL_FONT];
  return {
    lib: LIB_MEMORY, name, kind, tool,
    baseAttrs,
    defaults: { trigger: 'rising', label: '', labelfont: DEFAULT_FONT },
    getAttrs: () => baseAttrs,
    bounds: () => mkBounds(-40, -10, 40, 40),
    ports() {
      const ports: PortDef[] = [];
      if (numInputs === 1) {
        ports.push({ index: 0, dx: -40, dy: 20, width: 1, kind: 'input' });
        ports.push({ index: 1, dx: -40, dy: 0, width: 1, kind: 'input' });
      } else {
        ports.push({ index: 0, dx: -40, dy: 0, width: 1, kind: 'input' });
        ports.push({ index: 1, dx: -40, dy: 20, width: 1, kind: 'input' });
        ports.push({ index: 2, dx: -40, dy: 10, width: 1, kind: 'input' });
      }
      const n = numInputs;
      ports.push({ index: n + 1, dx: 0, dy: 0, width: 1, kind: 'output' });
      ports.push({ index: n + 2, dx: 0, dy: 20, width: 1, kind: 'output' });
      ports.push({ index: n + 3, dx: -10, dy: 30, width: 1, kind: 'input' });
      ports.push({ index: n + 4, dx: -30, dy: 30, width: 1, kind: 'input' });
      ports.push({ index: n + 5, dx: -20, dy: 30, width: 1, kind: 'input' });
      return ports;
    },
    label(attrs) { return labelTopCenter(attrs, -13); },
  };
}

function regCounterBounds(): Bounds { return mkBounds(-30, -20, 30, 40); }

function makeRegisterDef(): CompDef {
  const baseAttrs: AttrDef[] = [widthAttr(8), A_TRIGGER, A_LABEL, A_LABEL_FONT];
  return {
    lib: LIB_MEMORY, name: 'Register', kind: 'register', tool: 'register',
    baseAttrs,
    defaults: { width: 8, trigger: 'rising', label: '', labelfont: DEFAULT_FONT },
    getAttrs: () => baseAttrs,
    bounds: regCounterBounds,
    ports(attrs) {
      const w = widthOf(attrs);
      return [
        { index: 0, dx: 0, dy: 0, width: w, kind: 'output' },
        { index: 1, dx: -30, dy: 0, width: w, kind: 'input' },
        { index: 2, dx: -20, dy: 20, width: 1, kind: 'input' },
        { index: 3, dx: -10, dy: 20, width: 1, kind: 'input' },
        { index: 4, dx: -30, dy: 10, width: 1, kind: 'input' },
      ];
    },
    label(attrs) { return labelTopCenter(attrs, -23); },
  };
}

function makeCounterDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    widthAttr(8),
    { name: 'max', label: 'Maximum Value', kind: 'hexint', default: 255 },
    {
      name: 'ongoal', label: 'Action On Overflow', kind: 'option', default: 'wrap',
      options: [
        opt('wrap', 'Wrap around'), opt('stay', 'Stay at value'),
        opt('continue', 'Continue counting'), opt('load', 'Load next value'),
      ],
    },
    A_EDGE_TRIGGER, A_LABEL, A_LABEL_FONT,
  ];
  return {
    lib: LIB_MEMORY, name: 'Counter', kind: 'counter', tool: 'counter',
    baseAttrs,
    defaults: { width: 8, max: 255, ongoal: 'wrap', trigger: 'rising', label: '', labelfont: DEFAULT_FONT },
    getAttrs: () => baseAttrs,
    bounds: regCounterBounds,
    ports(attrs) {
      const w = widthOf(attrs);
      return [
        { index: 0, dx: 0, dy: 0, width: w, kind: 'output' },
        { index: 1, dx: -30, dy: 0, width: w, kind: 'input' },
        { index: 2, dx: -20, dy: 20, width: 1, kind: 'input' },
        { index: 3, dx: -10, dy: 20, width: 1, kind: 'input' },
        { index: 4, dx: -30, dy: -10, width: 1, kind: 'input' },
        { index: 5, dx: -30, dy: 10, width: 1, kind: 'input' },
        { index: 6, dx: 0, dy: 10, width: 1, kind: 'output' },
      ];
    },
    label(attrs) { return labelTopCenter(attrs, -23); },
  };
}

function shiftRegLength(attrs: Record<string, AttrValue>): number {
  return Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'length', 8))));
}

export function shiftRegisterBounds(attrs: Record<string, AttrValue>): Bounds {
  if (attrBool(attrs, 'parallel', true)) {
    return mkBounds(0, -20, 20 + 10 * shiftRegLength(attrs), 40);
  }
  return mkBounds(0, -20, 30, 40);
}

function shiftRegisterPorts(attrs: Record<string, AttrValue>): PortDef[] {
  const w = widthOf(attrs);
  const parallel = attrBool(attrs, 'parallel', true);
  const len = shiftRegLength(attrs);
  const bdsW = parallel ? 20 + 10 * len : 30;
  const ports: PortDef[] = [
    { index: 0, dx: bdsW, dy: 0, width: w, kind: 'output' }, // OUT
    { index: 1, dx: 0, dy: -10, width: 1, kind: 'input' }, // SH
    { index: 2, dx: 0, dy: 0, width: w, kind: 'input' }, // IN
    { index: 3, dx: 0, dy: 10, width: 1, kind: 'input' }, // CK
    { index: 4, dx: 10, dy: 20, width: 1, kind: 'input' }, // CLR
  ];
  if (parallel) {
    ports.push({ index: 5, dx: 10, dy: -20, width: 1, kind: 'input' }); // LD
    for (let i = 0; i < len; i++) {
      ports.push({ index: 6 + 2 * i, dx: 20 + 10 * i, dy: -20, width: w, kind: 'input' });
      ports.push({ index: 6 + 2 * i + 1, dx: 20 + 10 * i, dy: 20, width: w, kind: 'output' });
    }
  }
  return ports;
}

function makeShiftRegisterDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    widthAttr(1),
    { name: 'length', label: 'Number of Stages', kind: 'int', default: 8, min: 1, max: 32 },
    { name: 'parallel', label: 'Parallel Load', kind: 'bool', default: true },
    A_EDGE_TRIGGER, A_LABEL, A_LABEL_FONT,
  ];
  return {
    lib: LIB_MEMORY, name: 'Shift Register', kind: 'shift-register', tool: 'shift-register',
    baseAttrs,
    defaults: { width: 1, length: 8, parallel: true, trigger: 'rising', label: '', labelfont: DEFAULT_FONT },
    getAttrs: () => baseAttrs,
    bounds: shiftRegisterBounds,
    ports: shiftRegisterPorts,
    label(attrs) {
      const text = attrStr(attrs, 'label', '');
      if (!text) return null;
      const bds = shiftRegisterBounds(attrs);
      return {
        text, x: bds.x + Math.floor(bds.w / 2), y: bds.y + Math.floor(bds.h / 4),
        halign: H_CENTER, valign: V_CENTER,
        font: attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT, color: '#000000',
      };
    },
  };
}

function makeRandomDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    widthAttr(8),
    { name: 'seed', label: 'Seed', kind: 'hexint', default: 0 },
    A_EDGE_TRIGGER, A_LABEL, A_LABEL_FONT,
  ];
  return {
    lib: LIB_MEMORY, name: 'Random', kind: 'random', tool: 'random',
    baseAttrs,
    defaults: { width: 8, seed: 0, trigger: 'rising', label: '', labelfont: DEFAULT_FONT },
    getAttrs: () => baseAttrs,
    bounds: regCounterBounds,
    ports(attrs) {
      const w = widthOf(attrs);
      return [
        { index: 0, dx: 0, dy: 0, width: w, kind: 'output' },
        { index: 1, dx: -30, dy: -10, width: 1, kind: 'input' },
        { index: 2, dx: -30, dy: 10, width: 1, kind: 'input' },
        { index: 3, dx: -20, dy: 20, width: 1, kind: 'input' },
      ];
    },
    label(attrs) { return labelTopCenter(attrs, -23); },
  };
}

function makeRamDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    A_ADDR_WIDTH, A_DATA_WIDTH,
    {
      name: 'bus', label: 'Data Interface', kind: 'option', default: 'combined',
      options: [
        opt('combined', 'One synchronous load/store port'),
        opt('asynch', 'One asynchronous load/store port'),
        opt('separate', 'Separate load and store ports'),
      ],
    },
  ];
  return {
    lib: LIB_MEMORY, name: 'RAM', kind: 'ram', tool: 'ram',
    baseAttrs,
    defaults: { addrWidth: 8, dataWidth: 8, bus: 'combined' },
    getAttrs: () => baseAttrs,
    bounds: () => mkBounds(-140, -40, 140, 80),
    ports(attrs) { return ramRomPorts(attrs, true); },
    label: () => null,
  };
}

function makeRomDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    A_ADDR_WIDTH, A_DATA_WIDTH,
    { name: 'contents', label: 'Contents', kind: 'multiline', default: defaultMemContents(8, 8) },
  ];
  return {
    lib: LIB_MEMORY, name: 'ROM', kind: 'rom', tool: 'rom',
    baseAttrs,
    defaults: { addrWidth: 8, dataWidth: 8, contents: defaultMemContents(8, 8) },
    getAttrs: () => baseAttrs,
    bounds: () => mkBounds(-140, -40, 140, 80),
    ports(attrs) { return ramRomPorts(attrs, false); },
    label: () => null,
  };
}

function ioColorAttr(name: string, label: string, def: string): AttrDef {
  return { name, label, kind: 'color', default: def };
}

function makeJoystickDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    { name: 'bits', label: 'Bit Width', kind: 'bitwidth', default: 4, min: 2, max: 5 },
    ioColorAttr('color', 'Color', '#ff0000'),
  ];
  return {
    lib: LIB_IO, name: 'Joystick', kind: 'joystick', tool: 'joystick',
    baseAttrs,
    defaults: { bits: 4, color: '#ff0000' },
    getAttrs: () => baseAttrs,
    bounds: () => mkBounds(-30, -10, 30, 30),
    ports(attrs) {
      const bits = Math.max(2, Math.min(5, Math.round(attrNum(attrs, 'bits', 4))));
      return [
        { index: 0, dx: 0, dy: 0, width: bits, kind: 'output' },
        { index: 1, dx: 0, dy: 10, width: bits, kind: 'output' },
      ];
    },
    label: () => null,
  };
}

function makeKeyboardDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    { name: 'buflen', label: 'Buffer Length', kind: 'int', default: 32, min: 1, max: 256 },
    A_EDGE_TRIGGER,
  ];
  return {
    lib: LIB_IO, name: 'Keyboard', kind: 'keyboard', tool: 'keyboard',
    baseAttrs,
    defaults: { buflen: 32, trigger: 'rising' },
    getAttrs: () => baseAttrs,
    bounds: () => mkBounds(0, -15, 145, 25),
    ports() {
      return [
        { index: 0, dx: 20, dy: 10, width: 1, kind: 'input' },
        { index: 1, dx: 0, dy: 0, width: 1, kind: 'input' },
        { index: 2, dx: 10, dy: 10, width: 1, kind: 'input' },
        { index: 3, dx: 130, dy: 10, width: 1, kind: 'output' },
        { index: 4, dx: 140, dy: 10, width: 7, kind: 'output' },
      ];
    },
    label: () => null,
  };
}

function makeSevenSegmentDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    ioColorAttr('color', 'On Color', '#f00000'),
    ioColorAttr('offcolor', 'Off Color', '#dcdcdc'),
    ioColorAttr('bg', 'Background', '#ffffff00'),
    { name: 'active', label: 'Active On High?', kind: 'bool', default: true },
  ];
  return {
    lib: LIB_IO, name: '7-Segment Display', kind: 'seven-segment', tool: 'seven-segment',
    baseAttrs,
    defaults: { color: '#f00000', offcolor: '#dcdcdc', bg: '#ffffff00', active: true },
    getAttrs: () => baseAttrs,
    bounds: () => mkBounds(-5, 0, 40, 60),
    ports() {
      const coords: [number, number][] = [
        [20, 0], [30, 0], [20, 60], [10, 60], [0, 60], [10, 0], [0, 0], [30, 60],
      ];
      return coords.map((c, i) => ({ index: i, dx: c[0], dy: c[1], width: 1, kind: 'input' as const }));
    },
    label: () => null,
  };
}

function makeHexDigitDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    ioColorAttr('color', 'On Color', '#f00000'),
    ioColorAttr('offcolor', 'Off Color', '#dcdcdc'),
    ioColorAttr('bg', 'Background', '#ffffff00'),
  ];
  return {
    lib: LIB_IO, name: 'Hex Digit Display', kind: 'hex-digit', tool: 'hex-digit',
    baseAttrs,
    defaults: { color: '#f00000', offcolor: '#dcdcdc', bg: '#ffffff00' },
    getAttrs: () => baseAttrs,
    bounds: () => mkBounds(-15, -60, 40, 60),
    ports() {
      return [
        { index: 0, dx: 0, dy: 0, width: 4, kind: 'input' },
        { index: 1, dx: 10, dy: 0, width: 1, kind: 'input' },
      ];
    },
    label: () => null,
  };
}

function makeDotMatrixDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    {
      name: 'inputtype', label: 'Input Format', kind: 'option', default: 'column',
      options: [opt('column', 'Columns'), opt('row', 'Rows'), opt('select', 'Select Rows/Columns')],
    },
    { name: 'matrixcols', label: 'Matrix Columns', kind: 'int', default: 5, min: 1, max: 32 },
    { name: 'matrixrows', label: 'Matrix Rows', kind: 'int', default: 7, min: 1, max: 32 },
    ioColorAttr('color', 'On Color', '#00ff00'),
    ioColorAttr('offcolor', 'Off Color', '#404040'),
    { name: 'persist', label: 'Light Persistence', kind: 'int', default: 0, min: 0, max: 2147483647 },
    {
      name: 'dotshape', label: 'Dot Shape', kind: 'option', default: 'square',
      options: [opt('circle', 'Circular'), opt('square', 'Square')],
    },
  ];
  return {
    lib: LIB_IO, name: 'DotMatrix', kind: 'dot-matrix', tool: 'dot-matrix',
    baseAttrs,
    defaults: { inputtype: 'column', matrixcols: 5, matrixrows: 7, color: '#00ff00', offcolor: '#404040', persist: 0, dotshape: 'square' },
    getAttrs: () => baseAttrs,
    bounds: dotMatrixBounds,
    ports: dotMatrixPorts,
    label: () => null,
  };
}

function makeTtyDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    { name: 'rows', label: 'Rows', kind: 'int', default: 8, min: 1, max: 48 },
    { name: 'cols', label: 'Columns', kind: 'int', default: 32, min: 1, max: 120 },
    A_EDGE_TRIGGER,
    ioColorAttr('color', 'Color', '#000000'),
    ioColorAttr('bg', 'Background', '#00000040'),
  ];
  return {
    lib: LIB_IO, name: 'TTY', kind: 'tty', tool: 'tty',
    baseAttrs,
    defaults: { rows: 8, cols: 32, trigger: 'rising', color: '#000000', bg: '#00000040' },
    getAttrs: () => baseAttrs,
    bounds: ttyBounds,
    ports() {
      return [
        { index: 0, dx: 20, dy: 10, width: 1, kind: 'input' },
        { index: 1, dx: 0, dy: 0, width: 1, kind: 'input' },
        { index: 2, dx: 10, dy: 10, width: 1, kind: 'input' },
        { index: 3, dx: 0, dy: -10, width: 7, kind: 'input' },
      ];
    },
    label: () => null,
  };
}

// ---------------------------------------------------------------------------
// Milestone 3: subcircuits, appearances and text labels.
// A subcircuit instance is a component with lib = LIB_SUBCIRCUIT and
// name = target circuit name. Its interface (pins + appearance) is cached in
// hidden attrs (__subPins / __appear / __subLabel…) refreshed from the target
// circuit whenever the project changes, so ports/bounds work without needing
// project context in geometry helpers.
// ---------------------------------------------------------------------------

export interface SubPinSpec {
  /** "x,y" location of the Pin component inside the target circuit */
  pinLoc: string;
  width: number;
  /** true for output pins (instance exports), false for inputs */
  output: boolean;
  label: string;
  facing: Direction;
}

export interface AppearShape {
  type: 'rect' | 'oval' | 'line' | 'poly' | 'path' | 'text' | 'port';
  /** rect/oval: top-left + size; port/text/line-start: x,y anchor point */
  x: number;
  y: number;
  w: number;
  h: number;
  points?: [number, number][];
  d?: string;
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  textAnchor?: string;
  /** for type 'port': "x,y" of the referenced Pin inside the subcircuit */
  pinLoc?: string;
  stroke?: string;
  fill?: string;
  sw?: number;
}

export interface AppearanceSpec {
  facing: Direction;
  shapes: AppearShape[];
}

/** Pins of a circuit that form its subcircuit interface, in circuit order. */
export function interfacePinsOf(circuit: CircuitData): SubPinSpec[] {
  const pins: SubPinSpec[] = [];
  for (const comp of circuit.comps) {
    if (comp.lib !== LIB_WIRING || comp.name !== 'Pin') continue;
    pins.push({
      pinLoc: `${comp.x},${comp.y}`,
      width: widthOf(comp.attrs),
      output: attrBool(comp.attrs, 'output', false),
      label: attrStr(comp.attrs, 'label', ''),
      facing: facingOf(comp.attrs),
    });
  }
  return pins;
}

/** DefaultAppearance.build (circuit/appear/DefaultAppearance.java), anchor-relative. */
export function defaultAppearanceSpec(pins: SubPinSpec[]): AppearanceSpec {
  const edges: Record<Direction, SubPinSpec[]> = { west: [], east: [], north: [], south: [] };
  for (const pin of pins) edges[oppositeDir(pin.facing)].push(pin);
  const byY = (a: SubPinSpec, b: SubPinSpec) => {
    const [ax, ay] = a.pinLoc.split(',').map(Number);
    const [bx, by] = b.pinLoc.split(',').map(Number);
    return ay !== by ? ay - by : ax - bx;
  };
  const byX = (a: SubPinSpec, b: SubPinSpec) => {
    const [ax, ay] = a.pinLoc.split(',').map(Number);
    const [bx, by] = b.pinLoc.split(',').map(Number);
    return ax !== bx ? ax - bx : ay - by;
  };
  edges.west.sort(byY);
  edges.east.sort(byY);
  edges.north.sort(byX);
  edges.south.sort(byX);

  const numNorth = edges.north.length;
  const numSouth = edges.south.length;
  const numEast = edges.east.length;
  const numWest = edges.west.length;
  const maxVert = Math.max(numNorth, numSouth);
  const maxHorz = Math.max(numEast, numWest);

  const dim = (maxThis: number, maxOthers: number): number => {
    if (maxThis < 3) return 30;
    if (maxOthers === 0) return 10 * maxThis;
    return 10 * maxThis + 10;
  };
  const offset = (numFacing: number, numOpposite: number, maxOthers: number): number => {
    const maxThis = Math.max(numFacing, numOpposite);
    let maxOffs: number;
    switch (maxThis) {
      case 0:
      case 1:
        maxOffs = maxOthers === 0 ? 15 : 10;
        break;
      case 2:
        maxOffs = 10;
        break;
      default:
        maxOffs = maxOthers === 0 ? 5 : 10;
    }
    return maxOffs + 10 * Math.floor((maxThis - numFacing) / 2);
  };

  const offsNorth = offset(numNorth, numSouth, maxHorz);
  const offsSouth = offset(numSouth, numNorth, maxHorz);
  const offsEast = offset(numEast, numWest, maxVert);
  const offsWest = offset(numWest, numEast, maxVert);
  const width = dim(maxVert, maxHorz);
  const height = dim(maxHorz, maxVert);

  let ax = 0;
  let ay = 0;
  if (numEast > 0) { ax = width; ay = offsEast; }
  else if (numNorth > 0) { ax = offsNorth; ay = 0; }
  else if (numWest > 0) { ax = 0; ay = offsWest; }
  else if (numSouth > 0) { ax = offsSouth; ay = height; }

  const rx = 50 + (9 - ((ax + 9) % 10));
  const ry = 50 + (9 - ((ay + 9) % 10));
  const relX = (x: number) => x - (rx + ax);
  const relY = (y: number) => y - (ry + ay);

  const shapes: AppearShape[] = [];
  const e0x = rx + Math.trunc((width - 8) / 2);
  const e1x = rx + Math.trunc((width + 8) / 2);
  const ctx2 = rx + Math.trunc(width / 2);
  shapes.push({
    type: 'path',
    x: relX(e0x), y: relY(ry + 1), w: 0, h: 0,
    d: `M${relX(e0x)},${relY(ry + 1)} Q${relX(ctx2)},${relY(ry + 11)} ${relX(e1x)},${relY(ry + 1)}`,
    stroke: '#808080', fill: 'none', sw: 2,
  });
  shapes.push({
    type: 'rect', x: relX(rx), y: relY(ry), w: width, h: height,
    stroke: '#000000', fill: 'none', sw: 2,
  });
  const place = (list: SubPinSpec[], x: number, y: number, dx: number, dy: number) => {
    for (const pin of list) {
      shapes.push({ type: 'port', x: relX(x), y: relY(y), w: 8, h: 8, pinLoc: pin.pinLoc });
      x += dx;
      y += dy;
    }
  };
  place(edges.west, rx, ry + offsWest, 0, 10);
  place(edges.east, rx + width, ry + offsEast, 0, 10);
  place(edges.north, rx + offsNorth, ry, 10, 0);
  place(edges.south, rx + offsSouth, ry + height, 10, 0);
  return { facing: 'east', shapes };
}

export function parseAppearanceSpec(text: unknown): AppearanceSpec | null {
  if (typeof text !== 'string' || !text) return null;
  try {
    const v = JSON.parse(text) as AppearanceSpec;
    if (!v || !Array.isArray(v.shapes)) return null;
    return { facing: dirFromString(v.facing, 'east'), shapes: v.shapes };
  } catch {
    return null;
  }
}

export function subPinsFromAttrs(attrs: Record<string, AttrValue>): SubPinSpec[] {
  const raw = attrs.__subPins;
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const v = JSON.parse(raw) as SubPinSpec[];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function appearanceFromAttrs(attrs: Record<string, AttrValue>): AppearanceSpec | null {
  return parseAppearanceSpec(attrs.__appear);
}

/** The appearance actually used for an instance: custom spec or default from pins. */
export function effectiveAppearance(attrs: Record<string, AttrValue>): AppearanceSpec {
  return appearanceFromAttrs(attrs) ?? defaultAppearanceSpec(subPinsFromAttrs(attrs));
}

/** Bounds envelope (anchor-relative) of an appearance's shapes. */
export function appearanceBounds(spec: AppearanceSpec): Bounds {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (x: number, y: number) => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const s of spec.shapes) {
    switch (s.type) {
      case 'rect':
      case 'oval':
        add(Math.min(s.x, s.x + s.w), Math.min(s.y, s.y + s.h));
        add(Math.max(s.x, s.x + s.w), Math.max(s.y, s.y + s.h));
        break;
      case 'port':
        add(s.x - 4, s.y - 4);
        add(s.x + 4, s.y + 4);
        break;
      case 'text': {
        const fs = s.fontSize ?? 10;
        const tw = (s.text ?? '').length * fs * 0.6;
        const tx = s.textAnchor === 'end' ? s.x - tw : s.textAnchor === 'center' ? s.x - tw / 2 : s.x;
        add(tx, s.y - fs);
        add(tx + tw, s.y);
        break;
      }
      case 'line':
      case 'poly':
        for (const p of s.points ?? []) add(p[0], p[1]);
        add(s.x, s.y);
        break;
      case 'path': {
        const nums = (s.d ?? '').match(/-?\d+(?:\.\d+)?/g) ?? [];
        for (let i = 0; i + 1 < nums.length; i += 2) add(Number(nums[i]), Number(nums[i + 1]));
        break;
      }
    }
  }
  if (!Number.isFinite(x0)) return mkBounds(-10, -10, 20, 20);
  return mkBounds(Math.floor(x0), Math.floor(y0), Math.ceil(x1 - x0) || 1, Math.ceil(y1 - y0) || 1);
}

export interface SubPort {
  pin: SubPinSpec;
  dx: number;
  dy: number;
}

/**
 * Instance ports in port order: appearance port shapes sorted by location
 * (Location TreeMap order), rotated from appearance facing to instance facing.
 */
export function subcircuitPortList(attrs: Record<string, AttrValue>): SubPort[] {
  const pins = subPinsFromAttrs(attrs);
  const byLoc = new Map(pins.map((p) => [p.pinLoc, p]));
  const spec = effectiveAppearance(attrs);
  const facing = facingOf(attrs);
  const portShapes = spec.shapes
    .filter((s) => s.type === 'port')
    .slice()
    .sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const out: SubPort[] = [];
  for (const s of portShapes) {
    const pin = s.pinLoc ? byLoc.get(s.pinLoc) : undefined;
    if (!pin) continue;
    const rot = rotatePoint(s.x, s.y, spec.facing, facing);
    out.push({ pin, dx: rot.x, dy: rot.y });
  }
  return out;
}

export function subcircuitBoundsOf(attrs: Record<string, AttrValue>): Bounds {
  const spec = effectiveAppearance(attrs);
  return rotateBounds(appearanceBounds(spec), spec.facing, facingOf(attrs), 0, 0);
}

function subcircuitLabelLayout(attrs: Record<string, AttrValue>): LabelLayout | null {
  const text = attrStr(attrs, 'label', '');
  if (!text) return null;
  const bds = subcircuitBoundsOf(attrs);
  const loc = dirFromString(attrStr(attrs, 'labelloc', 'north'), 'north');
  const font = attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT;
  if (loc === 'east') {
    return { text, x: bds.x + bds.w + 2, y: bds.y + Math.trunc(bds.h / 2), halign: H_LEFT, valign: V_CENTER, font, color: '#000000' };
  }
  if (loc === 'west') {
    return { text, x: bds.x - 2, y: bds.y + Math.trunc(bds.h / 2), halign: H_RIGHT, valign: V_CENTER, font, color: '#000000' };
  }
  if (loc === 'south') {
    return { text, x: bds.x + Math.trunc(bds.w / 2), y: bds.y + bds.h + 2, halign: H_CENTER, valign: V_TOP, font, color: '#000000' };
  }
  return { text, x: bds.x + Math.trunc(bds.w / 2), y: bds.y - 2, halign: H_CENTER, valign: V_BASELINE, font, color: '#000000' };
}

const SUBCIRCUIT_BASE_ATTRS: AttrDef[] = [
  A_FACING,
  A_LABEL,
  { name: 'labelloc', label: 'Label Location', kind: 'direction', default: 'north' },
  A_LABEL_FONT,
];

/** Shared dynamic definition for every subcircuit instance (ports from attrs). */
export const SUBCIRCUIT_DEF: CompDef = {
  lib: LIB_SUBCIRCUIT,
  name: 'Subcircuit',
  kind: 'subcircuit',
  tool: 'subcircuit',
  baseAttrs: SUBCIRCUIT_BASE_ATTRS,
  defaults: { facing: 'east', label: '', labelloc: 'north', labelfont: DEFAULT_FONT },
  getAttrs: () => SUBCIRCUIT_BASE_ATTRS,
  bounds(attrs) { return subcircuitBoundsOf(attrs); },
  ports(attrs) {
    return subcircuitPortList(attrs).map((p, i) => ({
      index: i,
      dx: p.dx,
      dy: p.dy,
      width: p.pin.width,
      kind: p.pin.output ? ('output' as const) : ('input' as const),
    }));
  },
  label(attrs) { return subcircuitLabelLayout(attrs); },
};

/** Hidden attrs cached on an instance from its target circuit. */
export function subcircuitInstanceAttrs(target: CircuitData): Record<string, AttrValue> {
  const pins = interfacePinsOf(target);
  let appear = '';
  const custom = parseAppearanceSpec(target.attrs?.__appearance);
  if (custom) {
    const locs = new Set(pins.map((p) => p.pinLoc));
    const spec: AppearanceSpec = {
      facing: custom.facing,
      shapes: custom.shapes.filter((s) => s.type !== 'port' || (s.pinLoc !== undefined && locs.has(s.pinLoc))),
    };
    appear = JSON.stringify(spec);
  }
  return {
    __subPins: JSON.stringify(pins),
    __appear: appear,
    __subLabel: attrStr(target.attrs ?? {}, 'clabel', ''),
    __subLabelUp: attrStr(target.attrs ?? {}, 'clabelup', 'east') || 'east',
    __subLabelFont: attrStr(target.attrs ?? {}, 'clabelfont', DEFAULT_FONT) || DEFAULT_FONT,
  };
}

/** Refresh an instance comp's cached interface from the project. Returns changed. */
export function refreshSubcircuitComp(comp: ComponentData, project: ProjectData): boolean {
  if (comp.lib !== LIB_SUBCIRCUIT) return false;
  const target = project.circuits.find((c) => c.name === comp.name);
  if (!target) return false;
  const fresh = subcircuitInstanceAttrs(target);
  let changed = false;
  for (const [k, v] of Object.entries(fresh)) {
    if (comp.attrs[k] !== v) {
      comp.attrs[k] = v;
      changed = true;
    }
  }
  return changed;
}

// --- Text labels --------------------------------------------------------------

export function textLabelBounds(attrs: Record<string, AttrValue>): Bounds {
  const text = attrStr(attrs, 'text', '');
  const font = parseFont(attrStr(attrs, 'font', DEFAULT_FONT) || DEFAULT_FONT);
  const lines = text.split('\n');
  const maxLen = Math.max(1, ...lines.map((l) => l.length));
  const w = Math.max(10, Math.ceil(maxLen * font.size * 0.6));
  const h = Math.max(Math.round(font.size) + 4, lines.length * (Math.round(font.size) + 4));
  const halign = attrStr(attrs, 'halign', 'center');
  const valign = attrStr(attrs, 'valign', 'base');
  const x = halign === 'start' ? 0 : halign === 'end' ? -w : -Math.trunc(w / 2);
  let y: number;
  if (valign === 'top') y = 0;
  else if (valign === 'bottom') y = -h;
  else if (valign === 'center') y = -Math.trunc(h / 2);
  else y = -Math.round(font.size * 0.8);
  return mkBounds(x, y, w, h);
}

function makeTextDef(): CompDef {
  const baseAttrs: AttrDef[] = [
    { name: 'text', label: 'Text', kind: 'multiline', default: '' },
    { name: 'font', label: 'Font', kind: 'font', default: DEFAULT_FONT },
    {
      name: 'halign', label: 'Horizontal Alignment', kind: 'option', default: 'center',
      options: [opt('start', 'Left'), opt('center', 'Center'), opt('end', 'Right')],
    },
    {
      name: 'valign', label: 'Vertical Alignment', kind: 'option', default: 'base',
      options: [opt('top', 'Top'), opt('center', 'Center'), opt('base', 'Baseline'), opt('bottom', 'Bottom')],
    },
  ];
  return {
    lib: LIB_BASE,
    name: 'Text',
    kind: 'textlabel',
    tool: 'text',
    baseAttrs,
    defaults: { text: '', font: DEFAULT_FONT, halign: 'center', valign: 'base' },
    getAttrs: () => baseAttrs,
    bounds: textLabelBounds,
    ports: () => [],
    label: () => null,
  };
}

const ALL_DEFS: CompDef[] = [
  makePinDef(),
  makeProbeDef(),
  makeClockDef(),
  makeConstantDef(),
  makePowerDef(),
  makeGroundDef(),
  makePullDef(),
  makeLedDef(),
  makeButtonDef(),
  makeNotDef(),
  makeBufferDef(),
  makeGateDef('AND Gate', { type: 'and', bonusWidth: 0, negateOutput: false, paintInputLines: false }),
  makeGateDef('OR Gate', { type: 'or', bonusWidth: 0, negateOutput: false, paintInputLines: true }),
  makeGateDef('NAND Gate', { type: 'nand', bonusWidth: 0, negateOutput: true, paintInputLines: false }),
  makeGateDef('NOR Gate', { type: 'nor', bonusWidth: 0, negateOutput: true, paintInputLines: true }),
  makeGateDef('XOR Gate', { type: 'xor', bonusWidth: 10, negateOutput: false, paintInputLines: true }, { xor: true }),
  makeGateDef('XNOR Gate', { type: 'xnor', bonusWidth: 10, negateOutput: true, paintInputLines: true }, { xor: true }),
  makeGateDef('Odd Parity', { type: 'odd', bonusWidth: 0, negateOutput: false, paintInputLines: false }),
  makeGateDef('Even Parity', { type: 'even', bonusWidth: 0, negateOutput: false, paintInputLines: false }),
  makeSplitterDef(),
  makeTunnelDef(),
  makeTransistorDef(),
  makeTransmissionDef(),
  makeBitExtenderDef(),
  makeControlledDef(false),
  makeControlledDef(true),
  makeMultiplexerDef(),
  makeDemultiplexerDef(),
  makeDecoderDef(),
  makePriorityEncoderDef(),
  makeBitSelectorDef(),
  makeAdderLikeDef('Adder', 'adder', 'adder', 'in1'),
  makeAdderLikeDef('Subtractor', 'subtractor', 'subtractor', 'borrow'),
  makeAdderLikeDef('Multiplier', 'multiplier', 'multiplier', 'width'),
  makeDividerDef(),
  makeNegatorDef(),
  makeComparatorDef(),
  makeShifterDef(),
  makeBitAdderDef(),
  makeBitFinderDef(),
  makeFlipFlopDef('D Flip-Flop', 'flipflop', 'd-flipflop', 1, true, ['D']),
  makeFlipFlopDef('T Flip-Flop', 'flipflop', 't-flipflop', 1, false, ['T']),
  makeFlipFlopDef('J-K Flip-Flop', 'flipflop', 'jk-flipflop', 2, false, ['J', 'K']),
  makeFlipFlopDef('S-R Flip-Flop', 'flipflop', 'sr-flipflop', 2, true, ['S', 'R']),
  makeRegisterDef(),
  makeCounterDef(),
  makeShiftRegisterDef(),
  makeRandomDef(),
  makeRamDef(),
  makeRomDef(),
  makeJoystickDef(),
  makeKeyboardDef(),
  makeSevenSegmentDef(),
  makeHexDigitDef(),
  makeDotMatrixDef(),
  makeTtyDef(),
  makeTextDef(),
];

const DEF_MAP = new Map<string, CompDef>();
for (const d of ALL_DEFS) DEF_MAP.set(`${d.lib}:${d.name}`, d);

export function getCompDef(lib: number, name: string): CompDef | undefined {
  if (lib === LIB_SUBCIRCUIT) return SUBCIRCUIT_DEF;
  return DEF_MAP.get(`${lib}:${name}`);
}

export function getCompDefOf(comp: ComponentData): CompDef | undefined {
  if (comp.lib === LIB_SUBCIRCUIT) return SUBCIRCUIT_DEF;
  return DEF_MAP.get(`${comp.lib}:${comp.name}`);
}

export function allCompDefs(): CompDef[] {
  return ALL_DEFS;
}

export function defaultAttrs(def: CompDef): Record<string, AttrValue> {
  return { ...def.defaults };
}

/** Effective attribute list including dynamic gate negation attributes. */
export function attrsOf(comp: ComponentData): AttrDef[] {
  const def = getCompDefOf(comp);
  if (!def) return [];
  return def.getAttrs(comp.attrs);
}

export function attrDefOf(comp: ComponentData, name: string): AttrDef | undefined {
  return attrsOf(comp).find((a) => a.name === name);
}

export function makeComponent(
  lib: number,
  name: string,
  x: number,
  y: number,
  overrides: Record<string, AttrValue> = {},
): ComponentData | null {
  const def = getCompDef(lib, name);
  if (!def) return null;
  const attrs = { ...def.defaults, ...overrides };
  // Splitter: fill per-bit routing from the default distribution.
  if (def.kind === 'splitter') {
    const fanout = Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'fanout', 2))));
    const incoming = clampWidth(attrNum(attrs, 'incoming', 2));
    const dist = computeDistribution(fanout, incoming, 1);
    for (let i = 0; i < 32; i++) {
      if (i < incoming) {
        if (!(i in overrides)) attrs[`bit${i}`] = dist[i];
      } else if (!(`bit${i}` in overrides)) {
        delete attrs[`bit${i}`];
      }
    }
  }
  // make sure negate defaults exist for the actual input count
  if (def.gateAttrs) {
    for (let i = 0; i < gateInputs(attrs); i++) {
      if (!(`negate${i}` in attrs)) attrs[`negate${i}`] = false;
    }
  }
  return { id: newId('c'), lib, name, x, y, attrs };
}

// ---------------------------------------------------------------------------
// Tool ↔ component mapping
// ---------------------------------------------------------------------------

export interface ToolPlacement {
  lib: number;
  name: string;
  overrides?: Record<string, AttrValue>;
}

export const TOOL_PLACEMENTS: Partial<Record<ToolId, ToolPlacement>> = {
  'pin-in': { lib: LIB_WIRING, name: 'Pin', overrides: { tristate: false } },
  'pin-out': { lib: LIB_WIRING, name: 'Pin', overrides: { facing: 'west', labelloc: 'east', output: true } },
  pin: { lib: LIB_WIRING, name: 'Pin' },
  probe: { lib: LIB_WIRING, name: 'Probe' },
  clock: { lib: LIB_WIRING, name: 'Clock' },
  constant: { lib: LIB_WIRING, name: 'Constant' },
  power: { lib: LIB_WIRING, name: 'Power' },
  ground: { lib: LIB_WIRING, name: 'Ground' },
  pull: { lib: LIB_WIRING, name: 'Pull Resistor' },
  led: { lib: LIB_IO, name: 'LED' },
  button: { lib: LIB_IO, name: 'Button' },
  not: { lib: LIB_GATES, name: 'NOT Gate' },
  buffer: { lib: LIB_GATES, name: 'Buffer' },
  and: { lib: LIB_GATES, name: 'AND Gate' },
  or: { lib: LIB_GATES, name: 'OR Gate' },
  nand: { lib: LIB_GATES, name: 'NAND Gate' },
  nor: { lib: LIB_GATES, name: 'NOR Gate' },
  xor: { lib: LIB_GATES, name: 'XOR Gate' },
  xnor: { lib: LIB_GATES, name: 'XNOR Gate' },
  odd: { lib: LIB_GATES, name: 'Odd Parity' },
  even: { lib: LIB_GATES, name: 'Even Parity' },
  splitter: { lib: LIB_WIRING, name: 'Splitter' },
  tunnel: { lib: LIB_WIRING, name: 'Tunnel' },
  transistor: { lib: LIB_WIRING, name: 'Transistor' },
  transmission: { lib: LIB_WIRING, name: 'Transmission Gate' },
  bitextender: { lib: LIB_WIRING, name: 'Bit Extender' },
  'controlled-buffer': { lib: LIB_GATES, name: 'Controlled Buffer' },
  'controlled-inverter': { lib: LIB_GATES, name: 'Controlled Inverter' },
  multiplexer: { lib: LIB_PLEXERS, name: 'Multiplexer' },
  demultiplexer: { lib: LIB_PLEXERS, name: 'Demultiplexer' },
  decoder: { lib: LIB_PLEXERS, name: 'Decoder' },
  'priority-encoder': { lib: LIB_PLEXERS, name: 'Priority Encoder' },
  'bit-selector': { lib: LIB_PLEXERS, name: 'BitSelector' },
  adder: { lib: LIB_ARITH, name: 'Adder' },
  subtractor: { lib: LIB_ARITH, name: 'Subtractor' },
  multiplier: { lib: LIB_ARITH, name: 'Multiplier' },
  divider: { lib: LIB_ARITH, name: 'Divider' },
  negator: { lib: LIB_ARITH, name: 'Negator' },
  comparator: { lib: LIB_ARITH, name: 'Comparator' },
  shifter: { lib: LIB_ARITH, name: 'Shifter' },
  'bit-adder': { lib: LIB_ARITH, name: 'BitAdder' },
  'bit-finder': { lib: LIB_ARITH, name: 'BitFinder' },
  'd-flipflop': { lib: LIB_MEMORY, name: 'D Flip-Flop' },
  't-flipflop': { lib: LIB_MEMORY, name: 'T Flip-Flop' },
  'jk-flipflop': { lib: LIB_MEMORY, name: 'J-K Flip-Flop' },
  'sr-flipflop': { lib: LIB_MEMORY, name: 'S-R Flip-Flop' },
  register: { lib: LIB_MEMORY, name: 'Register' },
  counter: { lib: LIB_MEMORY, name: 'Counter' },
  'shift-register': { lib: LIB_MEMORY, name: 'Shift Register' },
  random: { lib: LIB_MEMORY, name: 'Random' },
  ram: { lib: LIB_MEMORY, name: 'RAM' },
  rom: { lib: LIB_MEMORY, name: 'ROM' },
  joystick: { lib: LIB_IO, name: 'Joystick' },
  keyboard: { lib: LIB_IO, name: 'Keyboard' },
  'seven-segment': { lib: LIB_IO, name: '7-Segment Display' },
  'hex-digit': { lib: LIB_IO, name: 'Hex Digit Display' },
  'dot-matrix': { lib: LIB_IO, name: 'DotMatrix' },
  tty: { lib: LIB_IO, name: 'TTY' },
};

/** Maps a Toolbox explorer tool row to an editor tool (or null when unsupported). */
export function toolForLibraryTool(libId: string, name: string): ToolId | null {
  switch (libId) {
    case 'wiring':
      switch (name) {
        case 'Pin':
          return 'pin';
        case 'Probe':
          return 'probe';
        case 'Pull Resistor':
          return 'pull';
        case 'Clock':
          return 'clock';
        case 'Constant':
          return 'constant';
        case 'Power':
          return 'power';
        case 'Ground':
          return 'ground';
        case 'Splitter':
          return 'splitter';
        case 'Tunnel':
          return 'tunnel';
        case 'Transistor':
          return 'transistor';
        case 'Transmission Gate':
          return 'transmission';
        case 'Bit Extender':
          return 'bitextender';
        default:
          return null;
      }
    case 'gates':
      switch (name) {
        case 'NOT Gate':
          return 'not';
        case 'Buffer':
          return 'buffer';
        case 'AND Gate':
          return 'and';
        case 'OR Gate':
          return 'or';
        case 'NAND Gate':
          return 'nand';
        case 'NOR Gate':
          return 'nor';
        case 'XOR Gate':
          return 'xor';
        case 'XNOR Gate':
          return 'xnor';
        case 'Odd Parity':
          return 'odd';
        case 'Even Parity':
          return 'even';
        case 'Controlled Buffer':
          return 'controlled-buffer';
        case 'Controlled Inverter':
          return 'controlled-inverter';
        default:
          return null;
      }
    case 'plexers':
      switch (name) {
        case 'Multiplexer':
          return 'multiplexer';
        case 'Demultiplexer':
          return 'demultiplexer';
        case 'Decoder':
          return 'decoder';
        case 'Priority Encoder':
          return 'priority-encoder';
        case 'Bit Selector':
          return 'bit-selector';
        default:
          return null;
      }
    case 'arith':
      switch (name) {
        case 'Adder':
          return 'adder';
        case 'Subtractor':
          return 'subtractor';
        case 'Multiplier':
          return 'multiplier';
        case 'Divider':
          return 'divider';
        case 'Negator':
          return 'negator';
        case 'Comparator':
          return 'comparator';
        case 'Shifter':
          return 'shifter';
        case 'Bit Adder':
          return 'bit-adder';
        case 'Bit Finder':
          return 'bit-finder';
        default:
          return null;
      }
    case 'memory':
      switch (name) {
        case 'D Flip-Flop':
          return 'd-flipflop';
        case 'T Flip-Flop':
          return 't-flipflop';
        case 'J-K Flip-Flop':
          return 'jk-flipflop';
        case 'S-R Flip-Flop':
          return 'sr-flipflop';
        case 'Register':
          return 'register';
        case 'Counter':
          return 'counter';
        case 'Shift Register':
          return 'shift-register';
        case 'Random Generator':
          return 'random';
        case 'RAM':
          return 'ram';
        case 'ROM':
          return 'rom';
        default:
          return null;
      }
    case 'io':
      if (name === 'Button') return 'button';
      if (name === 'LED') return 'led';
      if (name === 'Joystick') return 'joystick';
      if (name === 'Keyboard') return 'keyboard';
      if (name === '7-Segment Display') return 'seven-segment';
      if (name === 'Hex Digit Display') return 'hex-digit';
      if (name === 'LED Matrix') return 'dot-matrix';
      if (name === 'TTY') return 'tty';
      return null;
    case 'base':
      if (name === 'Poke Tool') return 'poke';
      if (name === 'Edit Tool' || name === 'Select Tool') return 'edit';
      if (name === 'Wiring Tool') return 'wiring';
      if (name === 'Text Tool') return 'text';
      return null;
    default:
      return null;
  }
}

export function isToolSupported(tool: ToolId): boolean {
  if (tool === 'poke' || tool === 'edit' || tool === 'wiring' || tool === 'text') return true;
  return !!TOOL_PLACEMENTS[tool];
}

// ---------------------------------------------------------------------------
// Attribute editing helpers
// ---------------------------------------------------------------------------

/** Returns normalized attribute value for a component attribute edit. */
export function normalizeAttrValue(
  comp: ComponentData,
  name: string,
  raw: AttrValue,
): AttrValue | undefined {
  const def = getCompDefOf(comp);
  if (!def) return undefined;
  const d = attrDefOf(comp, name);
  // Splitter per-bit routing: 'none' or end index (1..fanout).
  if (d?.kind === 'bitout' || /^bit\d+$/.test(name)) {
    const fanout = Math.max(1, Math.min(32, Math.round(attrNum(comp.attrs, 'fanout', 2))));
    if (raw === 'none') return 0;
    const n = typeof raw === 'number' ? raw : parseAttrInt(String(raw));
    if (n === null || n === undefined || !Number.isFinite(n)) return undefined;
    return Math.max(0, Math.min(fanout, Math.round(n)));
  }
  if (d && (d.kind === 'int' || d.kind === 'bitwidth')) {
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(n)) return undefined;
    let v = Math.round(n);
    if (d.min !== undefined) v = Math.max(d.min, v);
    if (d.max !== undefined) v = Math.min(d.max, v);
    return v;
  }
  if (name === 'width' || name === 'inputs' || name === 'highDuration' || name === 'lowDuration') {
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(n)) return undefined;
    const min = d?.min ?? 1;
    const max = d?.max ?? 32;
    return Math.max(min, Math.min(max, Math.round(n)));
  }
  if (name === 'value') {
    // Logisim hex-integer attribute: parse 0x / 0b / octal / decimal
    const n = typeof raw === 'number' ? raw : parseAttrInt(String(raw));
    if (n === null || n === undefined) return undefined;
    const width = widthOf(comp.attrs);
    const bits = intToBits(n, width);
    return bits | 0;
  }
  if (d?.kind === 'hexint') {
    const n = typeof raw === 'number' ? raw : parseAttrInt(String(raw));
    if (n === null || n === undefined) return undefined;
    if (name === 'max') {
      // CounterAttributes: max is masked by the current data width.
      return (n | 0) & maskForWidth(widthOf(comp.attrs));
    }
    if (name === 'seed') return n | 0;
    return n | 0;
  }
  if (name === 'color' || name === 'offcolor' || name === 'labelcolor' || name === 'bg') {
    const s = String(raw).trim().toLowerCase();
    if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(s)) return undefined;
    return s;
  }
  if (name === 'facing' || name === 'labelloc') {
    const s = String(raw);
    if (def.kind === 'led' || def.kind === 'button') {
      if (name === 'facing' && DIRS.includes(s as Direction)) return s;
      if (name === 'labelloc' && ['center', 'east', 'west', 'north', 'south'].includes(s)) return s;
      return undefined;
    }
    return DIRS.includes(s as Direction) ? s : undefined;
  }
  if (name === 'labelfont') {
    const s = String(raw).trim();
    return s || DEFAULT_FONT;
  }
  if (name === 'label') return String(raw);
  if (!d) return undefined;
  if (d.kind === 'bool') return raw === true || raw === 'true' || raw === 1 || raw === '1';
  if (d.kind === 'option') {
    const s = String(raw);
    return d.options?.some((o) => o.value === s) ? s : d.default;
  }
  if (d.kind === 'multiline') return String(raw);
  if (typeof d.default === 'number') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : undefined;
  }
  return String(raw);
}

function parseAttrInt(text: string): number | null {
  const s = text.trim();
  if (!s) return null;
  let neg = false;
  let t = s;
  if (t.startsWith('-')) {
    neg = true;
    t = t.slice(1);
  } else if (t.startsWith('+')) t = t.slice(1);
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
  if (!t) return radix === 8 ? 0 : null;
  const ok =
    radix === 16 ? /^[0-9a-fA-F]+$/ : radix === 8 ? /^[0-7]+$/ : radix === 2 ? /^[01]+$/ : /^\d+$/;
  if (!ok.test(t)) return null;
  const n = parseInt(t, radix);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

/**
 * Applies an attribute edit and related side effects (gate input count,
 * constant sign-extension, width clamping) returning a new attrs object.
 */
export function applyAttrEdit(
  comp: ComponentData,
  name: string,
  raw: AttrValue,
): Record<string, AttrValue> | null {
  const def = getCompDefOf(comp);
  if (!def) return null;
  const value = normalizeAttrValue(comp, name, raw);
  if (value === undefined) return null;
  const next: Record<string, AttrValue> = { ...comp.attrs };

  // Constant width changes sign-extend the stored value (ConstantAttributes.setValue).
  if (def.kind === 'constant' && name === 'width') {
    const oldW = widthOf(comp.attrs);
    const newW = value as number;
    const oldVal = attrNum(comp.attrs, 'value', 1);
    const converted = convertInt(oldVal, oldW, newW);
    next.width = newW;
    next.value = converted;
    return next;
  }
  if (def.kind === 'constant' && name === 'value') {
    next.value = value;
    return next;
  }

  // Splitter fanout/incoming changes reset routing to the default distribution
  // (SplitterAttributes.configureDefaults).
  if (def.kind === 'splitter' && (name === 'fanout' || name === 'incoming')) {
    next[name] = value;
    const fanout = Math.max(1, Math.min(32, Math.round(attrNum(next, 'fanout', 2))));
    const incoming = clampWidth(attrNum(next, 'incoming', 2));
    const dist = computeDistribution(fanout, incoming, 1);
    for (let i = 0; i < 32; i++) {
      if (i < incoming) next[`bit${i}`] = dist[i];
      else delete next[`bit${i}`];
    }
    return next;
  }

  // Counter width changes adjust max (CounterAttributes.setValue).
  if (def.kind === 'counter' && name === 'width') {
    const oldW = widthOf(comp.attrs);
    const newW = value as number;
    const oldMax = attrNum(comp.attrs, 'max', 255) | 0;
    next.width = newW;
    next.max = newW > oldW ? maskForWidth(newW) | 0 : (oldMax & maskForWidth(newW)) | 0;
    return next;
  }

  // ROM dimension changes rescale the contents text (RomAttributes.setValue).
  if (def.kind === 'rom' && (name === 'addrWidth' || name === 'dataWidth')) {
    next[name] = value;
    const aw = memAddrBits(next);
    const dw = memDataBits(next);
    const parsed = parseMemContents(attrStr(comp.attrs, 'contents', ''));
    if (parsed) {
      const mask = maskForWidth(dw);
      const last = 2 ** aw - 1;
      const map = new Map<number, number>();
      for (const [k, v] of parsed.map) {
        if (k <= last && (v & mask) !== 0) map.set(k, (v & mask) >>> 0);
      }
      next.contents = formatMemContents(aw, dw, map);
    } else {
      next.contents = defaultMemContents(aw, dw);
    }
    return next;
  }

  next[name] = value;
  if (def.gateAttrs && name === 'inputs') {
    const n = value as number;
    for (let i = 0; i < n; i++) {
      if (!(`negate${i}` in next)) next[`negate${i}`] = false;
    }
    for (let i = n; i < 64; i++) delete next[`negate${i}`];
  }
  return next;
}

/** Validate and format a font string for the label font cell editor. */
export function validateFontInput(text: string): string | null {
  const m = /^\s*(.+?)\s+(plain|italic|bold|bolditalic)\s+(\d+)\s*$/i.exec(text);
  if (!m) return null;
  const size = Math.max(1, Math.min(512, parseInt(m[3], 10)));
  return `${m[1]} ${m[2].toLowerCase()} ${size}`;
}

export { dirFromString };

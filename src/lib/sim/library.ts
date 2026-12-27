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
  clampWidth,
  convertInt,
  dirFromString,
  intToBits,
  rotateBounds,
  translateDir,
  type AttrValue,
  type Bounds,
  type ComponentData,
  type Direction,
  type Loc,
} from './model';
import { bounds as mkBounds, newId } from './model';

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
  | 'led';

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
export const LIB_IO = 5;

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
  | 'hexint';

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
  | 'buffer';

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
];

const DEF_MAP = new Map<string, CompDef>();
for (const d of ALL_DEFS) DEF_MAP.set(`${d.lib}:${d.name}`, d);

export function getCompDef(lib: number, name: string): CompDef | undefined {
  return DEF_MAP.get(`${lib}:${name}`);
}

export function getCompDefOf(comp: ComponentData): CompDef | undefined {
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
        default:
          return null;
      }
    case 'io':
      if (name === 'Button') return 'button';
      if (name === 'LED') return 'led';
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
  if (name === 'width' || name === 'inputs' || name === 'highDuration' || name === 'lowDuration') {
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(n)) return undefined;
    const d = attrDefOf(comp, name);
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
  if (name === 'color' || name === 'offcolor' || name === 'labelcolor') {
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
  const d = attrDefOf(comp, name);
  if (!d) return undefined;
  if (d.kind === 'bool') return !!raw;
  if (d.kind === 'option') {
    const s = String(raw);
    return d.options?.some((o) => o.value === s) ? s : d.default;
  }
  if (d.kind === 'hexint') {
    const n = typeof raw === 'number' ? raw : parseAttrInt(String(raw));
    return n === null ? undefined : n;
  }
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

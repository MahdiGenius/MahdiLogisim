// Port of com.cburch.logisim.data.Value (Logisim 2.7.2, GPLv2).
// A Value is a fixed-width bundle of bits; each bit is FALSE, TRUE, UNKNOWN or ERROR.
// Bit masks are kept as unsigned 32-bit integers (width 1..32; width 0 is NIL).

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export const NIL_COLOR: Rgb = { r: 128, g: 128, b: 128 };
export const FALSE_COLOR: Rgb = { r: 0, g: 100, b: 0 };
export const TRUE_COLOR: Rgb = { r: 0, g: 210, b: 0 };
export const UNKNOWN_COLOR: Rgb = { r: 40, g: 40, b: 255 };
export const ERROR_COLOR: Rgb = { r: 192, g: 0, b: 0 };
export const WIDTH_ERROR_COLOR: Rgb = { r: 255, g: 123, b: 0 };
export const BLACK: Rgb = { r: 0, g: 0, b: 0 };
export const WHITE: Rgb = { r: 255, g: 255, b: 255 };
export const GRAY: Rgb = { r: 128, g: 128, b: 128 };
export const DARK_GRAY: Rgb = { r: 64, g: 64, b: 64 };

export function cssColor(c: Rgb, alpha = 1): string {
  return alpha >= 1 ? `rgb(${c.r},${c.g},${c.b})` : `rgba(${c.r},${c.g},${c.b},${alpha})`;
}

export const MAX_WIDTH = 32;

function maskOf(width: number): number {
  return width >= 32 ? 0xffffffff : ((1 << width) - 1) >>> 0;
}

export class Value {
  static readonly FALSE = new Value(1, 0, 0, 0);
  static readonly TRUE = new Value(1, 0, 0, 1);
  static readonly UNKNOWN = new Value(1, 0, 1, 0);
  static readonly ERROR = new Value(1, 1, 0, 0);
  static readonly NIL = new Value(0, 0, 0, 0);

  readonly width: number;
  readonly error: number;
  readonly unknown: number;
  readonly value: number;

  private constructor(width: number, error: number, unknown: number, value: number) {
    this.width = width;
    this.error = error >>> 0;
    this.unknown = unknown >>> 0;
    this.value = value >>> 0;
  }

  static create(width: number, error: number, unknown: number, value: number): Value {
    const w = Math.min(MAX_WIDTH, Math.max(0, width | 0));
    if (w === 0) return Value.NIL;
    if (w === 1) {
      if ((error & 1) !== 0) return Value.ERROR;
      if ((unknown & 1) !== 0) return Value.UNKNOWN;
      if ((value & 1) !== 0) return Value.TRUE;
      return Value.FALSE;
    }
    const mask = maskOf(w);
    error = error & mask;
    unknown = unknown & mask & ~error;
    value = value & mask & ~unknown & ~error;
    return new Value(w, error >>> 0, unknown >>> 0, value >>> 0);
  }

  static createKnown(width: number, value: number): Value {
    return Value.create(width, 0, 0, value);
  }

  static createUnknown(width: number): Value {
    return Value.create(width, 0, -1, 0);
  }

  static createError(width: number): Value {
    return Value.create(width, -1, 0, 0);
  }

  static repeat(base: Value, bits: number): Value {
    if (base.width !== 1) throw new Error('repeat requires a 1-bit base');
    if (bits === 1) return base;
    if (bits <= 0) return Value.NIL;
    const w = Math.min(MAX_WIDTH, bits);
    let value = 0;
    let unknown = 0;
    let error = 0;
    for (let i = 0; i < w; i++) {
      const bit = 1 << i;
      if (base === Value.TRUE) value |= bit;
      else if (base === Value.UNKNOWN) unknown |= bit;
      else if (base === Value.ERROR) error |= bit;
    }
    return Value.create(w, error, unknown, value);
  }

  /** Build from per-bit values, least significant first. */
  static fromBits(bits: Value[]): Value {
    if (bits.length === 0) return Value.NIL;
    if (bits.length === 1) return bits[0];
    let value = 0;
    let unknown = 0;
    let error = 0;
    const n = Math.min(bits.length, MAX_WIDTH);
    for (let i = 0; i < n; i++) {
      const b = bits[i];
      const mask = 1 << i;
      if (b === Value.TRUE) value |= mask;
      else if (b === Value.UNKNOWN) unknown |= mask;
      else if (b === Value.ERROR) error |= mask;
    }
    return Value.create(n, error, unknown, value);
  }

  equals(o: Value | null | undefined): boolean {
    return !!o && o.width === this.width && o.error === this.error && o.unknown === this.unknown && o.value === this.value;
  }

  isErrorValue(): boolean {
    return this.error !== 0;
  }

  isFullyDefined(): boolean {
    return this.width > 0 && this.error === 0 && this.unknown === 0;
  }

  isUnknown(): boolean {
    return this.error === 0 && this.unknown === maskOf(this.width);
  }

  extendWidth(newWidth: number, others: Value): Value {
    if (this.width === newWidth) return this;
    const maskInverse = this.width >= 32 ? 0 : (-1 << this.width) >>> 0;
    if (others === Value.ERROR) return Value.create(newWidth, this.error | maskInverse, this.unknown, this.value);
    if (others === Value.FALSE) return Value.create(newWidth, this.error, this.unknown, this.value);
    if (others === Value.TRUE) return Value.create(newWidth, this.error, this.unknown, this.value | maskInverse);
    return Value.create(newWidth, this.error, this.unknown | maskInverse, this.value);
  }

  set(which: number, val: Value): Value {
    if (val.width !== 1) throw new Error('Cannot set multiple values');
    if (which < 0 || which >= this.width) throw new Error("Attempt to set outside value's width");
    if (this.width === 1) return val;
    const mask = ~(1 << which);
    return Value.create(
      this.width,
      (this.error & mask) | (val.error << which),
      (this.unknown & mask) | (val.unknown << which),
      (this.value & mask) | (val.value << which),
    );
  }

  get(which: number): Value {
    if (which < 0 || which >= this.width) return Value.ERROR;
    const mask = 1 << which;
    if ((this.error & mask) !== 0) return Value.ERROR;
    if ((this.unknown & mask) !== 0) return Value.UNKNOWN;
    if ((this.value & mask) !== 0) return Value.TRUE;
    return Value.FALSE;
  }

  getAll(): Value[] {
    const ret: Value[] = new Array(this.width);
    for (let i = 0; i < this.width; i++) ret[i] = this.get(i);
    return ret;
  }

  toIntValue(): number {
    if (this.error !== 0 || this.unknown !== 0) return -1;
    return this.value;
  }

  toString(): string {
    if (this.width === 0) return '-';
    if (this.width === 1) {
      if (this.error !== 0) return 'E';
      if (this.unknown !== 0) return 'x';
      return this.value !== 0 ? '1' : '0';
    }
    let ret = '';
    for (let i = this.width - 1; i >= 0; i--) {
      ret += this.get(i).toString();
      if (i % 4 === 0 && i !== 0) ret += ' ';
    }
    return ret;
  }

  toOctalString(): string {
    if (this.width <= 1) return this.toString();
    const vals = this.getAll();
    const len = Math.ceil(vals.length / 3);
    let out = '';
    for (let i = len - 1; i >= 0; i--) {
      const first = 3 * i;
      const last = Math.min(vals.length, 3 * (i + 1));
      let ch = '';
      let v = 0;
      for (let j = last - 1; j >= first; j--) {
        if (vals[j] === Value.ERROR) {
          ch = 'E';
          break;
        }
        if (vals[j] === Value.UNKNOWN) {
          ch = 'x';
          break;
        }
        v = 2 * v + (vals[j] === Value.TRUE ? 1 : 0);
      }
      if (ch === '') ch = v.toString(8);
      out += ch;
    }
    return out;
  }

  toHexString(): string {
    if (this.width <= 1) return this.toString();
    const vals = this.getAll();
    const len = Math.ceil(vals.length / 4);
    let out = '';
    for (let i = len - 1; i >= 0; i--) {
      const first = 4 * i;
      const last = Math.min(vals.length, 4 * (i + 1));
      let ch = '';
      let v = 0;
      for (let j = last - 1; j >= first; j--) {
        if (vals[j] === Value.ERROR) {
          ch = 'E';
          break;
        }
        if (vals[j] === Value.UNKNOWN) {
          ch = 'x';
          break;
        }
        v = 2 * v + (vals[j] === Value.TRUE ? 1 : 0);
      }
      if (ch === '') ch = v.toString(16);
      out += ch;
    }
    return out;
  }

  toDecimalString(signed: boolean): string {
    if (this.width === 0) return '-';
    if (this.isErrorValue()) return 'Error';
    if (!this.isFullyDefined()) return 'Unknown';
    const v = this.toIntValue();
    if (signed) {
      if (this.width < 32 && v >> (this.width - 1) !== 0) {
        return String(v - 2 ** this.width);
      }
      return String(v | 0);
    }
    return String(v >>> 0);
  }

  toDisplayString(): string {
    if (this.width === 0) return '-';
    if (this.width === 1) {
      if (this.error !== 0) return 'E';
      if (this.unknown !== 0) return 'x';
      return this.value !== 0 ? '1' : '0';
    }
    let ret = '';
    for (let i = this.width - 1; i >= 0; i--) {
      ret += this.get(i).toString();
      if (i % 4 === 0 && i !== 0) ret += ' ';
    }
    return ret;
  }

  combine(other: Value | null | undefined): Value {
    if (!other) return this;
    if (this === Value.NIL) return other;
    if (other === Value.NIL) return this;
    if (this.width === 1 && other.width === 1) {
      if (this === other) return this;
      if (this === Value.UNKNOWN) return other;
      if (other === Value.UNKNOWN) return this;
      return Value.ERROR;
    }
    const disagree = (this.value ^ other.value) & ~(this.unknown | other.unknown);
    return Value.create(
      Math.max(this.width, other.width),
      this.error | other.error | disagree,
      this.unknown & other.unknown,
      (this.value & ~this.unknown) | (other.value & ~other.unknown),
    );
  }

  and(other: Value | null | undefined): Value {
    if (!other) return this;
    if (this.width === 1 && other.width === 1) {
      if (this === Value.FALSE || other === Value.FALSE) return Value.FALSE;
      if (this === Value.TRUE && other === Value.TRUE) return Value.TRUE;
      return Value.ERROR;
    }
    const false0 = ~this.value & ~this.error & ~this.unknown;
    const false1 = ~other.value & ~other.error & ~other.unknown;
    const falses = false0 | false1;
    return Value.create(
      Math.max(this.width, other.width),
      (this.error | other.error | this.unknown | other.unknown) & ~falses,
      0,
      this.value & other.value,
    );
  }

  or(other: Value | null | undefined): Value {
    if (!other) return this;
    if (this.width === 1 && other.width === 1) {
      if (this === Value.TRUE || other === Value.TRUE) return Value.TRUE;
      if (this === Value.FALSE && other === Value.FALSE) return Value.FALSE;
      return Value.ERROR;
    }
    const true0 = this.value & ~this.error & ~this.unknown;
    const true1 = other.value & ~other.error & ~other.unknown;
    const trues = true0 | true1;
    return Value.create(
      Math.max(this.width, other.width),
      (this.error | other.error | this.unknown | other.unknown) & ~trues,
      0,
      this.value | other.value,
    );
  }

  xor(other: Value | null | undefined): Value {
    if (!other) return this;
    if (this.width <= 1 && other.width <= 1) {
      if (this === Value.ERROR || other === Value.ERROR) return Value.ERROR;
      if (this === Value.UNKNOWN || other === Value.UNKNOWN) return Value.ERROR;
      if (this === Value.NIL || other === Value.NIL) return Value.ERROR;
      if ((this === Value.TRUE) === (other === Value.TRUE)) return Value.FALSE;
      return Value.TRUE;
    }
    return Value.create(
      Math.max(this.width, other.width),
      this.error | other.error | this.unknown | other.unknown,
      0,
      this.value ^ other.value,
    );
  }

  not(): Value {
    if (this.width <= 1) {
      if (this === Value.TRUE) return Value.FALSE;
      if (this === Value.FALSE) return Value.TRUE;
      return Value.ERROR;
    }
    return Value.create(this.width, this.error | this.unknown, 0, ~this.value);
  }

  getColor(): Rgb {
    if (this.error !== 0) return ERROR_COLOR;
    if (this.width === 0) return NIL_COLOR;
    if (this.width === 1) {
      if (this === Value.UNKNOWN) return UNKNOWN_COLOR;
      if (this === Value.TRUE) return TRUE_COLOR;
      return FALSE_COLOR;
    }
    return BLACK;
  }

  getColorCss(): string {
    return cssColor(this.getColor());
  }
}

export function colorCss(c: Rgb): string {
  return cssColor(c);
}

/** CircuitWires.pullValue: replace UNKNOWN bits of base with pullTo. */
export function pullValue(base: Value, pullTo: Value): Value {
  if (base.isFullyDefined()) return base;
  if (base.width === 1) {
    if (base === Value.UNKNOWN) return pullTo;
    return base;
  }
  const bits = base.getAll();
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === Value.UNKNOWN) bits[i] = pullTo;
  }
  return Value.fromBits(bits);
}

// ---------------------------------------------------------------------------
// Radix options (circuit/RadixOption.java)
// ---------------------------------------------------------------------------

export type RadixId = '2' | '8' | '10signed' | '10unsigned' | '16';

export const RADIX_OPTIONS: { value: RadixId; label: string }[] = [
  { value: '2', label: 'Binary' },
  { value: '8', label: 'Octal' },
  { value: '10signed', label: 'Signed Decimal' },
  { value: '10unsigned', label: 'Unsigned Decimal' },
  { value: '16', label: 'Hexadecimal' },
];

export function radixOf(id: string): RadixId {
  return id === '8' || id === '10signed' || id === '10unsigned' || id === '16' ? id : '2';
}

export function radixToString(radix: RadixId, v: Value): string {
  switch (radix) {
    case '8':
      return v.toOctalString();
    case '16':
      return v.toHexString();
    case '10signed':
      return v.toDecimalString(true);
    case '10unsigned':
      return v.toDecimalString(false);
    default:
      return v.toDisplayString();
  }
}

export function radixMaxLength(radix: RadixId, bits: number): number {
  if (radix === '2') return bits <= 0 ? 0 : bits + Math.floor((bits - 1) / 4);
  if (radix === '8') return Math.max(1, Math.floor((bits + 2) / 3));
  if (radix === '16') return Math.max(1, Math.floor((bits + 3) / 4));
  if (radix === '10signed') {
    if (bits >= 2 && bits <= 4) return 2;
    if (bits <= 7 && bits >= 5) return 3;
    if (bits <= 10 && bits >= 8) return 4;
    if (bits <= 14 && bits >= 11) return 5;
    if (bits <= 17 && bits >= 15) return 6;
    if (bits <= 20 && bits >= 18) return 7;
    if (bits <= 24 && bits >= 21) return 8;
    if (bits <= 27 && bits >= 25) return 9;
    if (bits <= 30 && bits >= 28) return 10;
    if (bits >= 31 && bits <= 32) return 11;
    return 1;
  }
  // 10unsigned
  if (bits >= 4 && bits <= 6) return 2;
  if (bits >= 7 && bits <= 9) return 3;
  if (bits >= 10 && bits <= 13) return 4;
  if (bits >= 14 && bits <= 16) return 5;
  if (bits >= 17 && bits <= 19) return 6;
  if (bits >= 20 && bits <= 23) return 7;
  if (bits >= 24 && bits <= 26) return 8;
  if (bits >= 27 && bits <= 29) return 9;
  if (bits >= 30 && bits <= 32) return 10;
  return 1;
}

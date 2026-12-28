// Sparse memory contents + HexFile text format + Java Random (LCG) helpers.
// Port of Logisim 2.7.2 MemContents / HexFile / Random.StateData semantics,
// using a sparse Map instead of paged arrays so 24-bit address spaces are cheap.

import { maskForWidth } from './model';

export type MemMap = Map<number, number>;

export function memGet(map: MemMap, addr: number): number {
  return map.get(addr) ?? 0;
}

export function memSet(map: MemMap, addr: number, value: number, dataBits: number): void {
  const v = (value >>> 0) & maskForWidth(dataBits);
  if (v === 0) map.delete(addr);
  else map.set(addr, v);
}

/** Number of output bits needed to count / index up to maxBits (Java computeOutputBits). */
export function computeOutputBits(maxBits: number): number {
  let outBits = 1;
  const m = Math.max(0, Math.floor(maxBits));
  while ((1 << outBits) <= m) outBits++;
  return outBits;
}

/** StringUtil.toHexString(width, value): lowercase hex padded to ceil(width/4) digits. */
export function toHexString(width: number, value: number): string {
  const bits = Math.max(1, Math.min(32, Math.round(width) || 1));
  const digits = Math.max(1, Math.ceil(bits / 4));
  return ((value >>> 0) & maskForWidth(bits)).toString(16).padStart(digits, '0');
}

// ---------------------------------------------------------------------------
// HexFile text (the ROM "contents" attribute body, without the header line)
// ---------------------------------------------------------------------------

/** Parse hex tokens (`count*value` or `value`) into a sparse map. Returns null on any error/overflow. */
export function parseHexTokens(text: string, addrBits: number, dataBits: number): MemMap | null {
  const map: MemMap = new Map();
  const mask = maskForWidth(dataBits);
  const lastOffset = 2 ** addrBits - 1;
  let offs = 0;
  const lines = text.split(/\r\n|\r|\n/);
  for (const rawLine of lines) {
    const hash = rawLine.indexOf('#');
    const line = hash >= 0 ? rawLine.slice(0, hash) : rawLine;
    const toks = line.split(/\s+/).filter((t) => t.length > 0);
    for (const tok of toks) {
      const star = tok.indexOf('*');
      let count: number;
      let value: number;
      if (star < 0) {
        count = 1;
        value = parseInt(tok, 16);
        if (!/^[0-9a-fA-F]+$/.test(tok) || !Number.isFinite(value)) return null;
      } else {
        const c = tok.slice(0, star);
        const v = tok.slice(star + 1);
        if (!/^\d+$/.test(c) || !/^[0-9a-fA-F]+$/.test(v)) return null;
        count = parseInt(c, 10);
        value = parseInt(v, 16);
        if (!Number.isFinite(count) || !Number.isFinite(value)) return null;
      }
      if (count < 0) return null;
      if (count > 0 && offs + count - 1 > lastOffset) return null;
      const mv = (value >>> 0) & mask;
      if (mv !== 0) {
        // Fill sparsely; huge runs only materialize their bounds efficiently:
        // intermediate zeros need no entries, but the run may be large — store
        // only nonzero entries (every entry in the run has the same value).
        for (let i = 0; i < count; i++) map.set(offs + i, mv);
      }
      offs += count;
    }
  }
  return map;
}

/** HexFile.save: trim trailing zeros, runs of >=4 as count*value, 8 tokens per line. */
export function formatHexTokens(map: MemMap, addrBits: number): string {
  let last = 0;
  for (const k of map.keys()) if (k > last) last = k;
  const maxOff = 2 ** addrBits - 1;
  if (last > maxOff) last = maxOff;
  let out = '';
  let tokens = 0;
  let cur = 0;
  while (cur <= last) {
    const val = memGet(map, cur);
    const start = cur;
    cur++;
    while (cur <= last && memGet(map, cur) === val) cur++;
    let end = cur;
    if (end - start < 4) {
      end = start + 1;
      cur = start + 1;
    }
    if (tokens > 0) out += tokens % 8 === 0 ? '\n' : ' ';
    if (end !== start + 1) out += `${end - start}*`;
    out += (val >>> 0).toString(16);
    tokens++;
  }
  if (tokens > 0) out += '\n';
  return out;
}

/** Full ROM contents attribute text: "addr/data: A D\n" + HexFile body. */
export function formatMemContents(addrBits: number, dataBits: number, map: MemMap): string {
  return `addr/data: ${addrBits} ${dataBits}\n${formatHexTokens(map, addrBits)}`;
}

const contentsCache = new Map<string, { addrBits: number; dataBits: number; map: MemMap }>();

/** Parse a ROM contents attribute (cached). Dimensions come from the header. */
export function parseMemContents(
  text: string,
): { addrBits: number; dataBits: number; map: MemMap } | null {
  const hit = contentsCache.get(text);
  if (hit) return hit;
  const nl = text.indexOf('\n');
  const first = nl < 0 ? text : text.slice(0, nl);
  const rest = nl < 0 ? '' : text.slice(nl + 1);
  const toks = first.trim().split(/\s+/).filter((t) => t.length > 0);
  if (toks.length < 3 || toks[0] !== 'addr/data:') return null;
  const addrBits = parseInt(toks[1], 10);
  const dataBits = parseInt(toks[2], 10);
  if (!Number.isFinite(addrBits) || addrBits < 1 || addrBits > 24) return null;
  if (!Number.isFinite(dataBits) || dataBits < 1 || dataBits > 32) return null;
  const map = parseHexTokens(rest, addrBits, dataBits);
  if (!map) return null;
  const parsed = { addrBits, dataBits, map };
  if (contentsCache.size >= 8) contentsCache.clear();
  contentsCache.set(text, parsed);
  return parsed;
}

/** Default empty ROM contents text for given dimensions. */
export function defaultMemContents(addrBits: number, dataBits: number): string {
  return formatMemContents(addrBits, dataBits, new Map());
}

// ---------------------------------------------------------------------------
// Java Random StateData (48-bit LCG, multiplier 0x5DEECE66D, addend 0xB)
// ---------------------------------------------------------------------------

const LCG_MULT = 0x5deece66dn;
const LCG_ADD = 0xbn;
const LCG_MASK = (1n << 48n) - 1n;

export class JavaRandom {
  initSeed = 0n;
  curSeed = 0n;
  value = 0;

  reset(seedAttr: number): void {
    let start = BigInt(seedAttr | 0);
    if (start === 0n) {
      start = (BigInt(Date.now()) ^ LCG_MULT) & LCG_MASK;
      if (start === this.initSeed) start = (start + LCG_MULT) & LCG_MASK;
    } else {
      start &= LCG_MASK;
    }
    this.initSeed = start;
    this.curSeed = start;
    this.value = Number(start) | 0;
  }

  step(): void {
    const v = (this.curSeed * LCG_MULT + LCG_ADD) & LCG_MASK;
    this.curSeed = v;
    this.value = Number(v >> 12n) | 0;
  }
}

// Circuit simulator core for MahdiLogisim (Milestone 1).
//
// Mirrors Logisim 2.7.2's CircuitWires / CircuitState / Propagator semantics
// closely enough for the M1 component set:
//  - nets are formed by unioning wire segments with component ports; points
//    touching the interior of a wire join that wire's net (T-junctions and
//    pins dropped onto a wire).
//  - explicit port widths define the net width; differing explicit widths mark
//    the net as a width conflict (orange wires, no simulation).
//  - net values combine all output drivers bitwise; pull resistors supply a
//    default for otherwise-floating bits.
//  - simulation iterates synchronously to a fixed point (Jacobi style), with
//    oscillation detection and a hard cap.
//  - persistent per-component state (pin intended/found, clock sending/clicks,
//    button pressed, probe value, LED input) lives in SimMemory.

import {
  Value,
  type Rgb,
} from './value';
import {
  applyPinPull,
  attrBool,
  attrNum,
  attrStr,
  bitAdderOutWidth,
  bitFinderOutWidth,
  bitSelectorSelectBits,
  constantValue,
  dotMatrixCols,
  dotMatrixRows,
  facingOf,
  gateComputeOutput,
  gateInputs,
  getCompDefOf,
  hexDigitSummary,
  memAddrBits,
  memDataBits,
  memDisplayColumns,
  pinBounds,
  pullGateOutput,
  pullResistorValue,
  repairBuffer,
  shifterDistanceBits,
  splitterInfo,
  subcircuitPortList,
  widthOf,
  type CompDef,
  type PortDef,
} from './library';
import {
  boundsContains,
  clampWidth,
  keyLoc,
  locKey,
  makeWire,
  maskForWidth,
  newId,
  wireContainsInterior,
  wireContainsPoint,
  type AttrValue,
  type CircuitData,
  type ComponentData,
  type ProjectData,
  type WireData,
} from './model';
import {
  JavaRandom,
  memGet,
  memSet,
  parseMemContents,
  type MemMap,
} from './mem';

export const MAX_ITERATIONS = 256;

// ---------------------------------------------------------------------------
// Persistent simulation memory
// ---------------------------------------------------------------------------

export interface CompMemory {
  // Pin
  intended?: Value;
  found?: Value;
  // Clock
  sending?: Value;
  clicks?: number;
  // Button
  pressed?: boolean;
  // Probe
  curValue?: Value;
  // LED
  ledValue?: Value;
  // Sequential state (flip-flops, Register, Counter). seqClock is the
  // committed previous clock input (ClockState.lastClock).
  seqValue?: Value;
  seqClock?: Value;
  regInt?: number;
  counterCarry?: boolean;
  // Shift Register (circular buffer, ShiftRegisterData)
  shiftVals?: Value[];
  shiftPos?: number;
  // Random Generator
  rand?: JavaRandom;
  randResetHeld?: boolean;
  // RAM / ROM display + poker
  memMap?: MemMap;
  memCurrent?: number;
  memScroll?: number;
  memCursor?: number;
  memPokeVal?: number;
  // Keyboard
  kbdBuf?: string;
  kbdCursor?: number;
  kbdLastClock?: Value;
  // TTY
  ttyCommitted?: string[];
  ttyLastRow?: string;
  ttyRow?: number;
  ttyLastClock?: Value;
  // DotMatrix
  dotGrid?: Value[];
  dotPersist?: number[];
  // Joystick
  joyX?: number;
  joyY?: number;
  // 7-segment / hex-digit summary bits
  segSummary?: number;
  // Shift-register poker stage
  pokeStage?: number;
  // Subcircuit instance: persistent memory of the nested circuit state
  subMemory?: SimMemory;
  /** transient: nested circuit currently has a pending clock edge */
  subPending?: boolean;
}

export interface SimMemory {
  comps: Record<string, CompMemory>;
  ticks: number;
}

export function newMemory(): SimMemory {
  return { comps: {}, ticks: 0 };
}

export function clearMemory(memory: SimMemory): void {
  memory.comps = {};
  memory.ticks = 0;
}

function memFor(memory: SimMemory, compId: string): CompMemory {
  let m = memory.comps[compId];
  if (!m) {
    m = {};
    memory.comps[compId] = m;
  }
  return m;
}

export function compMemory(memory: SimMemory, compId: string): CompMemory | undefined {
  return memory.comps[compId];
}

// ---------------------------------------------------------------------------
// Topology: nets, widths, ports, pull values, junction dots
// ---------------------------------------------------------------------------

export interface PortTopo {
  index: number;
  dx: number;
  dy: number;
  x: number;
  y: number;
  key: string;
  /** explicit bit width (1..32) or null for unknown-width ports */
  width: number | null;
  kind: 'input' | 'output' | 'inout';
  net: number;
  connected: boolean;
}

export interface CompTopo {
  comp: ComponentData;
  compIndex: number;
  def: CompDef;
  ports: PortTopo[];
}

export interface NetPortRef {
  compIndex: number;
  portIndex: number;
  width: number | null;
}

export interface NetTopo {
  id: number;
  points: string[];
  /** bit width, or 0 when unknown / conflicted */
  width: number;
  widthConflict: boolean;
  /** whether the bundle has concrete threads (known width, no conflict) */
  hasThreads: boolean;
  pull: Value;
  hasPull: boolean;
  wireIndices: number[];
  portRefs: NetPortRef[];
}

export interface Junction {
  x: number;
  y: number;
  net: number;
}

export interface BitLink {
  fromNet: number;
  fromBit: number;
  toNet: number;
  toBit: number;
}

export interface Topology {
  comps: CompTopo[];
  compById: Map<string, CompTopo>;
  nets: NetTopo[];
  pointNet: Map<string, number>;
  /** net id per wire index (in the circuit passed to buildTopology), or -1 */
  wireNet: number[];
  junctions: Junction[];
  hasWidthConflict: boolean;
  /** splitter bit routes: incoming-net bit <-> end-net bit */
  bitLinks: BitLink[];
}

interface SimplePoint {
  x: number;
  y: number;
}

/** Build the wire/port connectivity map for a circuit (no simulation). */
export function buildTopology(circuit: CircuitData): Topology {
  const points = new Map<string, SimplePoint>();
  const addPoint = (x: number, y: number): string => {
    const k = locKey(x, y);
    if (!points.has(k)) points.set(k, { x, y });
    return k;
  };

  const comps: CompTopo[] = [];
  const compById = new Map<string, CompTopo>();
  const portCountAt = new Map<string, number>();

  for (let ci = 0; ci < circuit.comps.length; ci++) {
    const comp = circuit.comps[ci];
    const def = getCompDefOf(comp);
    if (!def) continue;
    let portDefs: PortDef[];
    try {
      portDefs = def.ports(comp.attrs);
    } catch {
      continue;
    }
    const ports: PortTopo[] = [];
    for (const pd of portDefs) {
      const x = comp.x + pd.dx;
      const y = comp.y + pd.dy;
      const key = addPoint(x, y);
      ports.push({
        index: pd.index,
        dx: pd.dx,
        dy: pd.dy,
        x,
        y,
        key,
        width: pd.width,
        kind: pd.kind,
        net: -1,
        connected: false,
      });
      portCountAt.set(key, (portCountAt.get(key) ?? 0) + 1);
    }
    const ct: CompTopo = { comp, compIndex: comps.length, def, ports };
    comps.push(ct);
    compById.set(comp.id, ct);
  }

  // All wire endpoints are points of interest too.
  for (const w of circuit.wires) {
    if (w.x1 === w.x2 && w.y1 === w.y2) continue;
    addPoint(w.x1, w.y1);
    addPoint(w.x2, w.y2);
  }

  // Union-find over point keys.
  const parent = new Map<string, string>();
  for (const k of points.keys()) parent.set(k, k);
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let cur = k;
    while (parent.get(cur) !== cur) {
      const next = parent.get(cur)!;
      parent.set(cur, r);
      cur = next;
    }
    return r;
  };
  const union = (a: string, b: string): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  // Wires after splitting at interior attachment points: count wire ends at
  // each point for junction dots.
  const wireEndsAt = new Map<string, number>();
  const wireAt = new Set<string>();
  for (const w of circuit.wires) {
    if (w.x1 === w.x2 && w.y1 === w.y2) continue;
    let first: string | null = null;
    for (const [k, pt] of points) {
      if (!wireContainsPoint(w, pt.x, pt.y)) continue;
      const isEnd = (pt.x === w.x1 && pt.y === w.y1) || (pt.x === w.x2 && pt.y === w.y2);
      wireEndsAt.set(k, (wireEndsAt.get(k) ?? 0) + (isEnd ? 1 : 2));
      wireAt.add(k);
      if (first === null) first = k;
      else union(first, k);
    }
  }

  // Group points into nets.
  const nets: NetTopo[] = [];
  const pointNet = new Map<string, number>();
  const netByRoot = new Map<string, number>();
  for (const k of points.keys()) {
    const root = find(k);
    let id = netByRoot.get(root);
    if (id === undefined) {
      id = nets.length;
      netByRoot.set(root, id);
      nets.push({
        id,
        points: [],
        width: 0,
        widthConflict: false,
        hasThreads: false,
        pull: Value.UNKNOWN,
        hasPull: false,
        wireIndices: [],
        portRefs: [],
      });
    }
    nets[id].points.push(k);
    pointNet.set(k, id);
  }

  // Assign ports to nets and collect widths.
  for (const ct of comps) {
    for (const port of ct.ports) {
      const netId = pointNet.get(port.key)!;
      port.net = netId;
      const portCount = portCountAt.get(port.key) ?? 0;
      port.connected = portCount > 1 || wireAt.has(port.key);
      nets[netId].portRefs.push({
        compIndex: ct.compIndex,
        portIndex: port.index,
        width: port.width,
      });
    }
  }

  // Pull resistors.
  for (const net of nets) {
    for (const ref of net.portRefs) {
      const ct = comps[ref.compIndex];
      if (ct.def.kind !== 'pull') continue;
      const pv = pullResistorValue(ct.comp.attrs);
      net.pull = net.hasPull ? net.pull.combine(pv) : pv;
      net.hasPull = true;
    }
  }

  // Resolve widths per net.
  let anyConflict = false;
  for (const net of nets) {
    let width = 0;
    let conflict = false;
    for (const ref of net.portRefs) {
      if (ref.width == null) continue;
      if (width === 0) width = ref.width;
      else if (width !== ref.width) {
        conflict = true;
        break;
      }
    }
    net.widthConflict = conflict;
    net.width = conflict ? 0 : width;
    net.hasThreads = !conflict && width > 0;
    if (conflict) anyConflict = true;
  }

  // Tunnels: physically separate nets sharing a non-empty label and width
  // are the same logical net (Tunnel propagation is handled by the circuit).
  {
    const tunnelGroups = new Map<string, number[]>();
    for (const ct of comps) {
      if (ct.def.kind !== 'tunnel') continue;
      const label = attrStr(ct.comp.attrs, 'label', '').trim();
      if (!label) continue;
      const netId = ct.ports[0]?.net ?? -1;
      if (netId < 0) continue;
      const net = nets[netId];
      if (!net || !net.hasThreads) continue;
      const key = `${label}\u0000${net.width}`;
      const arr = tunnelGroups.get(key) ?? [];
      if (!arr.includes(netId)) arr.push(netId);
      tunnelGroups.set(key, arr);
    }
    const mergeGroups = [...tunnelGroups.values()].filter((g) => g.length > 1);
    if (mergeGroups.length > 0) {
      const remap = new Map<number, number>();
      const groups: number[][] = [];
      const inGroup = new Set<number>();
      for (const g of mergeGroups) for (const id of g) inGroup.add(id);
      // Canonical order: groups by their smallest old id, singletons in place.
      const handled = new Set<number>();
      for (let id = 0; id < nets.length; id++) {
        if (handled.has(id)) continue;
        const g = mergeGroups.find((gr) => gr.includes(id));
        if (g) {
          const newId2 = groups.length;
          for (const oldId of g) { remap.set(oldId, newId2); handled.add(oldId); }
          groups.push([...g].sort((a, b) => a - b));
        } else {
          remap.set(id, groups.length);
          handled.add(id);
          groups.push([id]);
        }
      }
      void inGroup;
      const merged: NetTopo[] = groups.map((g, newId2) => {
        const first = nets[g[0]];
        const net: NetTopo = {
          id: newId2,
          points: [],
          width: first.width,
          widthConflict: first.widthConflict,
          hasThreads: first.hasThreads,
          pull: Value.UNKNOWN,
          hasPull: false,
          wireIndices: [],
          portRefs: [],
        };
        for (const oldId of g) {
          const old = nets[oldId];
          net.points.push(...old.points);
          net.portRefs.push(...old.portRefs);
          if (old.hasPull) {
            net.pull = net.hasPull ? net.pull.combine(old.pull) : old.pull;
            net.hasPull = true;
          }
        }
        return net;
      });
      nets.length = 0;
      nets.push(...merged);
      for (const [k, oldId] of [...pointNet.entries()]) pointNet.set(k, remap.get(oldId)!);
      for (const ct of comps) for (const p of ct.ports) p.net = remap.get(p.net) ?? p.net;
    }
  }

  // Splitter bit routes.
  const bitLinks: BitLink[] = [];
  for (const ct of comps) {
    if (ct.def.kind !== 'splitter') continue;
    const info = splitterInfo(ct.comp.attrs);
    const inNet = ct.ports[0]?.net ?? -1;
    if (inNet < 0 || !nets[inNet]?.hasThreads) continue;
    for (let b = 0; b < info.incoming; b++) {
      const e = info.bitEnd[b];
      if (e <= 0) continue;
      const endPort = ct.ports[e];
      if (!endPort) continue;
      const endNet = endPort.net;
      const thread = info.bitThread[b];
      if (thread < 0 || !nets[endNet]?.hasThreads) continue;
      if (thread >= nets[endNet].width || b >= nets[inNet].width) continue;
      bitLinks.push({ fromNet: inNet, fromBit: b, toNet: endNet, toBit: thread });
    }
  }

  // Wire -> net mapping (only needed for painting wires).
  const wireNet: number[] = new Array(circuit.wires.length).fill(-1);
  for (let wi = 0; wi < circuit.wires.length; wi++) {
    const w = circuit.wires[wi];
    if (w.x1 === w.x2 && w.y1 === w.y2) continue;
    const k0 = locKey(w.x1, w.y1);
    const netId = pointNet.get(k0);
    if (netId === undefined) continue;
    wireNet[wi] = netId;
    nets[netId].wireIndices.push(wi);
  }

  // Junction dots: wire ends (with interiors split into two) + component ports > 2.
  const junctions: Junction[] = [];
  for (const [k, pt] of points) {
    const count = (wireEndsAt.get(k) ?? 0) + (portCountAt.get(k) ?? 0);
    if (count > 2) junctions.push({ x: pt.x, y: pt.y, net: pointNet.get(k)! });
  }

  return { comps, compById, nets, pointNet, wireNet, junctions, hasWidthConflict: anyConflict, bitLinks };
}

// ---------------------------------------------------------------------------
// Simulation
// ---------------------------------------------------------------------------

export interface SimState {
  topo: Topology;
  /** value per net (NIL for unknown-width / conflicted nets) */
  values: Value[];
  memory: SimMemory;
  /** last computed port drives: drive[compIndex][localPortIndex] */
  drive: (Value | null)[][];
  oscillating: boolean;
  iterations: number;
}

function pullNetValue(base: Value, pullTo: Value): Value {
  if (base.isFullyDefined()) return base;
  if (base.width === 1) return base === Value.UNKNOWN ? pullTo : base;
  const bits = base.getAll();
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === Value.UNKNOWN) bits[i] = pullTo;
  }
  return Value.fromBits(bits);
}

function valueSig(v: Value): string {
  return `${v.width}.${v.error}.${v.unknown}.${v.value}`;
}

interface EvalHelpers {
  memory: SimMemory;
  gateError: boolean;
  /** true only during the single "commit" pass that applies clock edges */
  edgeArmed: boolean;
  /** clock values committed at the end of the previous runSimulation */
  prevClocks: Map<string, Value>;
  /** components whose edge was already applied during this run */
  committed: Set<string>;
  /** whole project for subcircuit resolution (null outside the app) */
  project: ProjectData | null;
  options: Record<string, string>;
  depth: number;
  topoCache: Map<string, Topology>;
}

/** ClockState.updateClock edge test (old clock is the committed previous value). */
function edgeBetween(oldClock: Value, newClock: Value, trigger: string): boolean {
  if (trigger === 'falling') return oldClock === Value.TRUE && newClock === Value.FALSE;
  if (trigger === 'high') return newClock === Value.TRUE;
  if (trigger === 'low') return newClock === Value.FALSE;
  return oldClock === Value.FALSE && newClock === Value.TRUE;
}

function isLevelTrigger(trigger: string): boolean {
  return trigger === 'high' || trigger === 'low';
}

/** Adder.computeSum */
function computeSum(w: number, a: Value, b: Value, cIn: Value): [Value, Value] {
  let cin = cIn;
  if (cin === Value.UNKNOWN || cin.width === 0) cin = Value.FALSE;
  if (a.isFullyDefined() && b.isFullyDefined() && cin.isFullyDefined()) {
    const sum = (a.toIntValue() >>> 0) + (b.toIntValue() >>> 0) + (cin.toIntValue() >>> 0);
    const carry = Math.floor(sum / 2 ** w) % 2 === 1 ? Value.TRUE : Value.FALSE;
    return [Value.createKnown(w, sum), carry];
  }
  const bits: Value[] = new Array(w);
  let carry: Value = cin;
  for (let i = 0; i < w; i++) {
    if (carry === Value.ERROR) {
      bits[i] = Value.ERROR;
    } else if (carry === Value.UNKNOWN) {
      bits[i] = Value.UNKNOWN;
    } else {
      const ab = a.get(i);
      const bb = b.get(i);
      if (ab === Value.ERROR || bb === Value.ERROR) {
        bits[i] = Value.ERROR;
        carry = Value.ERROR;
      } else if (ab === Value.UNKNOWN || bb === Value.UNKNOWN) {
        bits[i] = Value.UNKNOWN;
        carry = Value.UNKNOWN;
      } else {
        const sum = (ab === Value.TRUE ? 1 : 0) + (bb === Value.TRUE ? 1 : 0) + (carry === Value.TRUE ? 1 : 0);
        bits[i] = (sum & 1) === 1 ? Value.TRUE : Value.FALSE;
        carry = sum >= 2 ? Value.TRUE : Value.FALSE;
      }
    }
  }
  return [Value.fromBits(bits), carry];
}

function findUnknownBit(vals: Value[]): number {
  for (let i = 0; i < vals.length; i++) if (!vals[i].isFullyDefined()) return i;
  return vals.length;
}
function findErrorBit(vals: Value[]): number {
  for (let i = 0; i < vals.length; i++) if (vals[i].isErrorValue()) return i;
  return vals.length;
}
function knownBitsValue(vals: Value[]): number {
  let ret = 0;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i].toIntValue();
    if (v < 0) return ret;
    ret |= v << i;
  }
  return ret;
}

/** Multiplier.computeProduct */
function computeProduct(w: number, a: Value, b: Value, cInRaw: Value): [Value, Value] {
  let cIn = cInRaw;
  if (cIn.width === 0 || cIn.isUnknown()) cIn = Value.createKnown(w, 0);
  if (a.isFullyDefined() && b.isFullyDefined() && cIn.isFullyDefined()) {
    const sum = (a.toIntValue() >>> 0) * (b.toIntValue() >>> 0) + (cIn.toIntValue() >>> 0);
    return [
      Value.createKnown(w, sum),
      Value.createKnown(w, Math.floor(sum / 2 ** w)),
    ];
  }
  const avals = a.getAll();
  const bvals = b.getAll();
  const cvals = cIn.getAll();
  const known = Math.min(findUnknownBit(avals), findUnknownBit(bvals), findUnknownBit(cvals));
  const error = Math.min(findErrorBit(avals), findErrorBit(bvals), findErrorBit(cvals));
  const ret = knownBitsValue(avals) * knownBitsValue(bvals) + knownBitsValue(cvals);
  const bits: Value[] = new Array(w);
  for (let i = 0; i < w; i++) {
    if (i < known) bits[i] = ((ret & (1 << i)) !== 0 ? Value.TRUE : Value.FALSE);
    else if (i < error) bits[i] = Value.UNKNOWN;
    else bits[i] = Value.ERROR;
  }
  return [
    Value.fromBits(bits),
    error < w ? Value.createError(w) : Value.createUnknown(w),
  ];
}

/** Divider.computeResult (unsigned long division) */
function computeQuotient(w: number, a: Value, b: Value, upperRaw: Value): [Value, Value] {
  let upper = upperRaw;
  if (upper.width === 0 || upper.isUnknown()) upper = Value.createKnown(w, 0);
  if (a.isFullyDefined() && b.isFullyDefined() && upper.isFullyDefined()) {
    const num = (BigInt(upper.toIntValue() >>> 0) << BigInt(w)) | BigInt(a.toIntValue() >>> 0);
    let den = BigInt(b.toIntValue() >>> 0);
    if (den === 0n) den = 1n;
    let result = num / den;
    let rem = num % den;
    if (rem < 0n) {
      rem += den;
      result -= 1n;
    }
    return [Value.createKnown(w, Number(result)), Value.createKnown(w, Number(rem))];
  }
  if (a.isErrorValue() || b.isErrorValue() || upper.isErrorValue()) {
    return [Value.createError(w), Value.createError(w)];
  }
  return [Value.createUnknown(w), Value.createUnknown(w)];
}

/** Negator.propagate undefined-bit algorithm */
function negatorOutput(input: Value): Value {
  if (input.isFullyDefined()) {
    return Value.createKnown(input.width, -input.toIntValue());
  }
  const bits = input.getAll();
  let fill: Value = Value.FALSE;
  let pos = 0;
  while (pos < bits.length) {
    if (bits[pos] === Value.FALSE) {
      bits[pos] = fill;
    } else if (bits[pos] === Value.TRUE) {
      if (fill !== Value.FALSE) bits[pos] = fill;
      pos++;
      break;
    } else if (bits[pos] === Value.ERROR) {
      fill = Value.ERROR;
    } else {
      if (fill === Value.FALSE) fill = bits[pos];
      else bits[pos] = fill;
    }
    pos++;
  }
  while (pos < bits.length) {
    if (bits[pos] === Value.TRUE) bits[pos] = Value.FALSE;
    else if (bits[pos] === Value.FALSE) bits[pos] = Value.TRUE;
    pos++;
  }
  return Value.fromBits(bits);
}

/** Comparator.propagate */
function comparatorOutputs(a: Value, b: Value, signed: boolean): [Value, Value, Value] {
  let gt: Value = Value.FALSE;
  let eq: Value = Value.TRUE;
  let lt: Value = Value.FALSE;
  const ax = a.getAll();
  const bx = b.getAll();
  const maxlen = Math.max(ax.length, bx.length);
  for (let pos = maxlen - 1; pos >= 0; pos--) {
    let ab = pos < ax.length ? ax[pos] : Value.ERROR;
    let bb = pos < bx.length ? bx[pos] : Value.ERROR;
    if (pos === ax.length - 1 && ab !== bb && signed) {
      const t = ab; ab = bb; bb = t;
    }
    if (ab === Value.ERROR || bb === Value.ERROR) {
      gt = Value.ERROR; eq = Value.ERROR; lt = Value.ERROR;
      break;
    } else if (ab === Value.UNKNOWN || bb === Value.UNKNOWN) {
      gt = Value.UNKNOWN; eq = Value.UNKNOWN; lt = Value.UNKNOWN;
      break;
    } else if (ab !== bb) {
      eq = Value.FALSE;
      if (ab === Value.TRUE) gt = Value.TRUE;
      else lt = Value.TRUE;
      break;
    }
  }
  return [gt, eq, lt];
}

/** Shifter.propagate */
function shifterOutput(attrs: Record<string, AttrValue>, vx: Value, vd: Value): Value {
  const bits = clampWidth(attrNum(attrs, 'width', 8));
  const shiftType = attrStr(attrs, 'shift', 'll');
  if (vd.isFullyDefined() && vx.width === bits) {
    let d = vd.toIntValue();
    if (d === 0) return vx;
    if (vx.isFullyDefined()) {
      const x = vx.toIntValue() >>> 0;
      let y: number;
      if (shiftType === 'lr') {
        y = x >>> d;
      } else if (shiftType === 'ar') {
        if (d >= bits) d = bits - 1;
        const xs = x | 0;
        y = (xs >> d) | ((xs << (32 - bits)) >> (32 - bits + d));
      } else if (shiftType === 'rr') {
        if (d >= bits) d -= bits;
        y = (x >>> d) | (x << (bits - d));
      } else if (shiftType === 'rl') {
        if (d >= bits) d -= bits;
        y = (x << d) | (x >>> (bits - d));
      } else {
        y = x << d;
      }
      return Value.createKnown(bits, y);
    }
    const x = vx.getAll();
    const y: Value[] = new Array(bits);
    if (shiftType === 'lr') {
      if (d >= bits) d = bits;
      for (let i = 0; i < bits - d; i++) y[i] = x[d + i];
      for (let i = bits - d; i < bits; i++) y[i] = Value.FALSE;
    } else if (shiftType === 'ar') {
      if (d >= bits) d = bits;
      for (let i = 0; i < x.length - d; i++) y[i] = x[d + i];
      for (let i = bits - d; i < y.length; i++) y[i] = x[bits - 1];
    } else if (shiftType === 'rr') {
      if (d >= bits) d -= bits;
      for (let i = 0; i < bits - d; i++) y[i] = x[d + i];
      for (let i = 0; i < d; i++) y[bits - d + i] = x[i];
    } else if (shiftType === 'rl') {
      if (d >= bits) d -= bits;
      for (let i = 0; i < d; i++) y[i] = x[x.length - d + i];
      for (let i = 0; i < bits - d; i++) y[d + i] = x[i];
    } else {
      if (d >= bits) d = bits;
      for (let i = 0; i < d; i++) y[i] = Value.FALSE;
      for (let i = 0; i < bits - d; i++) y[d + i] = x[i];
    }
    return Value.fromBits(y);
  }
  return Value.createError(bits);
}

/** Transistor.computeOutput */
export function transistorOutput(isP: boolean, input: Value, gate: Value, w: number): Value {
  const desired = isP ? Value.FALSE : Value.TRUE;
  if (!gate.isFullyDefined()) {
    if (input.isFullyDefined()) return Value.createError(w);
    const vals = input.getAll();
    for (let i = 0; i < vals.length; i++) if (vals[i] !== Value.UNKNOWN) vals[i] = Value.ERROR;
    return Value.fromBits(vals);
  }
  if (gate !== desired) return Value.createUnknown(w);
  return input;
}

/** TransmissionGate.computeOutput */
export function transmissionOutput(input: Value, gate0: Value, gate1: Value, w: number): Value {
  if (gate0.isFullyDefined() && gate1.isFullyDefined() && gate0 !== gate1) {
    return gate0 === Value.TRUE ? Value.createUnknown(w) : input;
  }
  if (input.isFullyDefined()) return Value.createError(w);
  const vals = input.getAll();
  for (let i = 0; i < vals.length; i++) if (vals[i] !== Value.UNKNOWN) vals[i] = Value.ERROR;
  return Value.fromBits(vals);
}

// --- Shift register circular buffer (ShiftRegisterData) ---

function srEnsure(m: CompMemory, w: number, len: number): void {
  if (!m.shiftVals || m.shiftPos === undefined) {
    m.shiftVals = new Array(len).fill(null).map(() => Value.createKnown(w, 0));
    m.shiftPos = 0;
    return;
  }
  if (m.shiftVals.length !== len) {
    const old = m.shiftVals;
    const oldPos = m.shiftPos;
    const next: Value[] = new Array(len);
    const copy = Math.min(len, old.length);
    for (let i = 0; i < copy; i++) {
      next[i] = old[(oldPos + i) % old.length];
    }
    for (let i = copy; i < len; i++) next[i] = Value.createKnown(w, 0);
    m.shiftVals = next;
    m.shiftPos = 0;
  }
  for (let i = 0; i < m.shiftVals.length; i++) {
    if (m.shiftVals[i].width !== w) m.shiftVals[i] = m.shiftVals[i].extendWidth(w, Value.FALSE);
  }
}
function srClear(m: CompMemory, w: number, len: number): void {
  srEnsure(m, w, len);
  m.shiftVals = new Array(len).fill(null).map(() => Value.createKnown(w, 0));
  m.shiftPos = 0;
}
function srPush(m: CompMemory, v: Value): void {
  const vals = m.shiftVals!;
  const pos = m.shiftPos ?? 0;
  vals[pos] = v;
  m.shiftPos = pos >= vals.length - 1 ? 0 : pos + 1;
}
function srGet(m: CompMemory, index: number): Value {
  const vals = m.shiftVals!;
  const pos = m.shiftPos ?? 0;
  let i = pos + index;
  if (i >= vals.length) i -= vals.length;
  return vals[i];
}
function srSet(m: CompMemory, index: number, v: Value): void {
  const vals = m.shiftVals!;
  const pos = m.shiftPos ?? 0;
  let i = pos + index;
  if (i >= vals.length) i -= vals.length;
  vals[i] = v;
}

// --- Keyboard / TTY / DotMatrix state ---

function kbdEnsure(m: CompMemory, buflen: number): void {
  if (m.kbdBuf === undefined) m.kbdBuf = '';
  if (m.kbdCursor === undefined) m.kbdCursor = 0;
  if (m.kbdLastClock === undefined) m.kbdLastClock = Value.UNKNOWN;
  if (m.kbdBuf.length > buflen) m.kbdBuf = m.kbdBuf.slice(0, buflen);
  if (m.kbdCursor > m.kbdBuf.length) m.kbdCursor = m.kbdBuf.length;
}

function ttyEnsure(m: CompMemory, rows: number, cols: number): void {
  if (m.ttyCommitted === undefined) {
    m.ttyCommitted = new Array(Math.max(0, rows - 1)).fill('');
    m.ttyLastRow = '';
    m.ttyRow = 0;
    m.ttyLastClock = Value.UNKNOWN;
    return;
  }
  const want = Math.max(0, rows - 1);
  if (m.ttyCommitted.length !== want) {
    const row = m.ttyRow ?? 0;
    let next: string[];
    if (rows > m.ttyCommitted.length + 1 || row < want) {
      next = new Array(want).fill('');
      for (let i = 0; i < Math.min(row, want); i++) next[i] = m.ttyCommitted[i] ?? '';
    } else {
      next = new Array(want).fill('');
      for (let i = 0; i < want; i++) next[i] = m.ttyCommitted[row - want + i] ?? '';
      m.ttyRow = want;
    }
    m.ttyCommitted = next;
  }
  if ((m.ttyLastRow ?? '').length > cols) m.ttyLastRow = (m.ttyLastRow ?? '').slice(0, cols);
}

function ttyCommitRow(m: CompMemory): void {
  const committed = m.ttyCommitted!;
  const row = m.ttyRow ?? 0;
  if (row >= committed.length) {
    committed.shift();
    committed.push(m.ttyLastRow ?? '');
    // Java keeps row == rowData.length and writes into the last slot;
    // shifting keeps the visible window identical.
    if (committed.length === 0) committed.push(m.ttyLastRow ?? '');
  } else {
    committed[row] = m.ttyLastRow ?? '';
    m.ttyRow = row + 1;
  }
  m.ttyLastRow = '';
}

function ttyAddChar(m: CompMemory, c: string, cols: number): void {
  const code = c.charCodeAt(0);
  if (code === 12) {
    m.ttyCommitted = new Array(m.ttyCommitted!.length).fill('');
    m.ttyLastRow = '';
    m.ttyRow = 0;
    return;
  }
  if (c === '\b') {
    const cur = m.ttyLastRow ?? '';
    if (cur.length > 0) m.ttyLastRow = cur.slice(0, -1);
    return;
  }
  if (c === '\n' || c === '\r') {
    ttyCommitRow(m);
    return;
  }
  if (code < 32 || code === 127) return;
  if ((m.ttyLastRow ?? '').length === cols) ttyCommitRow(m);
  m.ttyLastRow = (m.ttyLastRow ?? '') + c;
}

function dotEnsure(m: CompMemory, rows: number, cols: number, tick: number): void {
  const len = rows * cols;
  if (!m.dotGrid || m.dotGrid.length !== len) {
    m.dotGrid = new Array(len).fill(Value.UNKNOWN);
    m.dotPersist = new Array(len).fill(tick - 1);
  }
}

function dotSetCells(
  m: CompMemory, indices: number[], vals: Value[], persist: number,
): void {
  for (let i = 0; i < vals.length; i++) {
    const g = indices[i];
    if (g === undefined || g < 0 || g >= m.dotGrid!.length) continue;
    const val = vals[i];
    if (m.dotGrid![g] === Value.TRUE) m.dotPersist![g] = persist - 1;
    m.dotGrid![g] = val;
    if (val === Value.TRUE) m.dotPersist![g] = persist;
  }
}

export function dotCellValue(m: CompMemory, row: number, col: number, cols: number, tick: number): Value {
  const idx = row * cols + col;
  const ret = m.dotGrid?.[idx] ?? Value.UNKNOWN;
  if (ret === Value.FALSE && (m.dotPersist?.[idx] ?? -1) - tick >= 0) return Value.TRUE;
  return ret;
}

function seqSigOf(m: CompMemory | undefined): string {
  if (!m) return '';
  const parts: string[] = [
    m.seqValue?.toString() ?? '',
    String(m.regInt ?? ''),
    m.shiftVals ? m.shiftVals.map((v) => v.toString()).join(',') : '',
    String(m.shiftPos ?? ''),
    String(m.rand?.value ?? ''),
    String(m.memCurrent ?? ''),
    String(m.memMap?.size ?? ''),
    m.kbdBuf ?? '',
    `${m.ttyRow ?? ''}:${m.ttyLastRow ?? ''}:${(m.ttyCommitted ?? []).join('/')}`,
    m.dotGrid ? m.dotGrid.map((v) => v.toString()).join('') : '',
  ];
  return parts.join('|');
}

function pinEnsureState(
  m: CompMemory,
  attrs: Record<string, AttrValue>,
  width: number,
  tristate: boolean,
): { intended: Value; found: Value } {
  if (!m.intended || !m.found) {
    const init = Value.repeat(tristate ? Value.UNKNOWN : Value.FALSE, width);
    m.intended = init;
    m.found = init;
  }
  if (m.intended.width !== width) {
    m.intended = m.intended.extendWidth(width, tristate ? Value.UNKNOWN : Value.FALSE);
  }
  if (m.found.width !== width) {
    m.found = m.found.extendWidth(width, Value.UNKNOWN);
  }
  return { intended: m.intended, found: m.found };
}

/** Evaluate all components against `netValues`; updates memory in place. */
function evaluateComponents(
  topo: Topology,
  netValues: Value[],
  helpers: EvalHelpers,
): (Value | null)[][] {
  const drive: (Value | null)[][] = [];
  const { memory, gateError } = helpers;

  for (const ct of topo.comps) {
    const def = ct.def;
    const attrs = ct.comp.attrs;
    const m = memFor(memory, ct.comp.id);
    const drives: (Value | null)[] = new Array(ct.ports.length).fill(null);
    const netVal = (portIndex: number): Value => {
      const port = ct.ports[portIndex];
      if (!port) return Value.createUnknown(widthOf(attrs));
      const v = netValues[port.net];
      return v ?? Value.NIL;
    };
    const portConnected = (portIndex: number): boolean => !!ct.ports[portIndex]?.connected;
    const edgeTrigger = (cur: Value, trigger: string, init: Value): boolean => {
      if (!helpers.edgeArmed || helpers.committed.has(ct.comp.id)) return false;
      const old = helpers.prevClocks.get(ct.comp.id) ?? init;
      const t = edgeBetween(old, cur, trigger);
      if (t) helpers.committed.add(ct.comp.id);
      return t;
    };

    switch (def.kind) {
      case 'pin': {
        const width = widthOf(attrs);
        const tristate = attrBool(attrs, 'tristate', true);
        const isOutput = attrBool(attrs, 'output', false);
        const st = pinEnsureState(m, attrs, width, tristate);
        const found = netVal(0);
        if (isOutput) {
          m.intended = found;
          m.found = found;
          // Output pins still emit a neutral UNKNOWN cause onto their net.
          drives[0] = Value.createUnknown(width);
        } else {
          let toSend = st.intended;
          const pull = attrStr(attrs, 'pull', 'none');
          let pullTo: Value | null = null;
          if (pull === 'down') pullTo = Value.FALSE;
          else if (pull === 'up') pullTo = Value.TRUE;
          // At the top-level circuit, !tristate pins are not forced by
          // propagation; their initial/untoggled value is FALSE instead.
          if (pullTo) {
            toSend = applyPinPull(toSend, width, pullTo);
            m.intended = toSend;
          }
          m.found = found;
          drives[0] = toSend;
        }
        break;
      }
      case 'clock': {
        if (m.sending === undefined) m.sending = Value.FALSE;
        if (m.clicks === undefined) m.clicks = 0;
        drives[0] = m.sending;
        break;
      }
      case 'constant': {
        drives[0] = constantValue(attrs);
        break;
      }
      case 'power': {
        drives[0] = Value.repeat(Value.TRUE, widthOf(attrs));
        break;
      }
      case 'ground': {
        drives[0] = Value.repeat(Value.FALSE, widthOf(attrs));
        break;
      }
      case 'pull': {
        // Pull values are handled at the net level.
        break;
      }
      case 'probe': {
        m.curValue = netVal(0);
        break;
      }
      case 'led': {
        m.ledValue = netVal(0);
        break;
      }
      case 'button': {
        if (m.pressed === undefined) m.pressed = false;
        drives[0] = m.pressed ? Value.TRUE : Value.FALSE;
        break;
      }
      case 'not': {
        const width = widthOf(attrs);
        const input = netVal(1);
        let out = input.not();
        out = repairBuffer(out, width, gateError, attrStr(attrs, 'out', '01'));
        drives[0] = out;
        break;
      }
      case 'buffer': {
        const width = widthOf(attrs);
        let out = repairBuffer(netVal(1), width, gateError, attrStr(attrs, 'out', '01'));
        drives[0] = out;
        break;
      }
      case 'gate': {
        const width = widthOf(attrs);
        const outType = attrStr(attrs, 'out', '01');
        const inputsCount = gateInputs(attrs);
        const inputs: Value[] = [];
        let error = false;
        for (let i = 0; i < inputsCount; i++) {
          const portIndex = i + 1;
          if (portConnected(portIndex)) {
            let v = netVal(portIndex);
            if (attrBool(attrs, `negate${i}`, false)) v = v.not();
            inputs.push(v);
          } else if (gateError) {
            error = true;
          }
        }
        let out: Value;
        if (inputs.length === 0 || error) {
          out = Value.createError(width);
        } else {
          out = gateComputeOutput(def, attrs, inputs);
          out = pullGateOutput(out, outType);
        }
        drives[0] = out;
        break;
      }
      case 'splitter':
      case 'tunnel':
        // Routing handled at the net level (bit clusters / tunnel merge).
        break;
      case 'transistor': {
        drives[0] = transistorOutput(
          attrStr(attrs, 'type', 'p') === 'p', netVal(1), netVal(2), widthOf(attrs),
        );
        break;
      }
      case 'transmission': {
        drives[0] = transmissionOutput(netVal(1), netVal(2), netVal(3), widthOf(attrs));
        break;
      }
      case 'bitextender': {
        const inW = clampWidth(attrNum(attrs, 'in_width', 8));
        void inW;
        const outW = clampWidth(attrNum(attrs, 'out_width', 16));
        const input = netVal(1);
        const type = attrStr(attrs, 'type', 'zero');
        let extend: Value;
        if (type === 'one') extend = Value.TRUE;
        else if (type === 'sign') extend = input.width > 0 ? input.get(input.width - 1) : Value.ERROR;
        else if (type === 'input') {
          extend = netVal(2);
          if (extend.width !== 1) extend = Value.ERROR;
        } else extend = Value.FALSE;
        drives[0] = input.extendWidth(outW, extend);
        break;
      }
      case 'controlled': {
        const w = widthOf(attrs);
        const control = netVal(2);
        const isInverter = def.name === 'Controlled Inverter';
        if (control === Value.TRUE) {
          const input = netVal(1);
          drives[0] = isInverter ? input.not() : input;
        } else if (control === Value.ERROR || control === Value.UNKNOWN) {
          drives[0] = Value.createError(w);
        } else {
          drives[0] = gateError ? Value.createError(w) : Value.createUnknown(w);
        }
        break;
      }
      case 'multiplexer': {
        const dataW = widthOf(attrs);
        const selW = clampWidth(attrNum(attrs, 'select', 1));
        const inputs = 1 << selW;
        const enable = attrBool(attrs, 'enable', true);
        const en = enable ? netVal(inputs + 1) : Value.TRUE;
        let out: Value;
        if (en === Value.FALSE) {
          out = Value.repeat(attrStr(attrs, 'disabled', 'Z') === '0' ? Value.FALSE : Value.UNKNOWN, dataW);
        } else if (en === Value.ERROR && portConnected(inputs + 1)) {
          out = Value.createError(dataW);
        } else {
          const sel = netVal(inputs);
          if (sel.isFullyDefined()) out = netVal(sel.toIntValue());
          else if (sel.isErrorValue()) out = Value.createError(dataW);
          else out = Value.createUnknown(dataW);
        }
        drives[ct.ports.length - 1] = out;
        break;
      }
      case 'demultiplexer': {
        const dataW = widthOf(attrs);
        const selW = clampWidth(attrNum(attrs, 'select', 1));
        const outputs = 1 << selW;
        const enable = attrBool(attrs, 'enable', true);
        const en = enable ? netVal(outputs + 1) : Value.TRUE;
        let others: Value = attrBool(attrs, 'tristate', false)
          ? Value.createUnknown(dataW) : Value.createKnown(dataW, 0);
        let outIndex = -1;
        let out: Value | null = null;
        if (en === Value.FALSE) {
          others = Value.repeat(attrStr(attrs, 'disabled', 'Z') === '0' ? Value.FALSE : Value.UNKNOWN, dataW);
        } else if (en === Value.ERROR && portConnected(outputs + 1)) {
          others = Value.createError(dataW);
        } else {
          const sel = netVal(outputs);
          if (sel.isFullyDefined()) {
            outIndex = sel.toIntValue();
            out = netVal(outputs + (enable ? 2 : 1));
          } else if (sel.isErrorValue()) {
            others = Value.createError(dataW);
          } else {
            others = Value.createUnknown(dataW);
          }
        }
        for (let i = 0; i < outputs; i++) drives[i] = i === outIndex ? out : others;
        break;
      }
      case 'decoder': {
        const selW = clampWidth(attrNum(attrs, 'select', 1));
        const outputs = 1 << selW;
        const enable = attrBool(attrs, 'enable', true);
        let others: Value = attrBool(attrs, 'tristate', false) ? Value.UNKNOWN : Value.FALSE;
        let outIndex = -1;
        let out: Value | null = null;
        const en = enable ? netVal(outputs + 1) : Value.TRUE;
        if (en === Value.FALSE) {
          others = attrStr(attrs, 'disabled', 'Z') === '0' ? Value.FALSE : Value.UNKNOWN;
        } else if (en === Value.ERROR && portConnected(outputs + 1)) {
          others = Value.ERROR;
        } else {
          const sel = netVal(outputs);
          if (sel.isFullyDefined()) {
            outIndex = sel.toIntValue();
            out = Value.TRUE;
          } else if (sel.isErrorValue()) {
            others = Value.ERROR;
          } else {
            others = Value.UNKNOWN;
          }
        }
        for (let i = 0; i < outputs; i++) drives[i] = i === outIndex ? out : others;
        break;
      }
      case 'priority-encoder': {
        const selW = clampWidth(attrNum(attrs, 'select', 3));
        const n = 1 << selW;
        const enabled = netVal(n + 1) !== Value.FALSE;
        let found = -1;
        let outDefault: Value;
        if (enabled) {
          outDefault = Value.createUnknown(selW);
          for (let i = n - 1; i >= 0; i--) {
            if (netVal(i) === Value.TRUE) { found = i; break; }
          }
        } else {
          outDefault = Value.repeat(attrStr(attrs, 'disabled', 'Z') === '0' ? Value.FALSE : Value.UNKNOWN, selW);
        }
        if (found < 0) {
          drives[n] = outDefault;
          drives[n + 2] = enabled ? Value.TRUE : Value.FALSE;
          drives[n + 3] = Value.FALSE;
        } else {
          drives[n] = Value.createKnown(selW, found);
          drives[n + 2] = Value.FALSE;
          drives[n + 3] = Value.TRUE;
        }
        break;
      }
      case 'bit-selector': {
        const data = netVal(1);
        const sel = netVal(2);
        const groupW = clampWidth(attrNum(attrs, 'group', 1));
        let group: Value;
        if (!sel.isFullyDefined()) {
          group = Value.createUnknown(groupW);
        } else {
          const shift = sel.toIntValue() * groupW;
          if (shift >= data.width) {
            group = Value.createKnown(groupW, 0);
          } else if (groupW === 1) {
            group = data.get(shift);
          } else {
            const bits: Value[] = new Array(groupW);
            for (let i = 0; i < groupW; i++) {
              bits[i] = shift + i >= data.width ? Value.FALSE : data.get(shift + i);
            }
            group = Value.fromBits(bits);
          }
        }
        drives[0] = group;
        break;
      }
      case 'adder': {
        const [out, carry] = computeSum(widthOf(attrs), netVal(0), netVal(1), netVal(3));
        drives[2] = out;
        drives[4] = carry;
        break;
      }
      case 'subtractor': {
        const w = widthOf(attrs);
        let bIn = netVal(3);
        if (bIn === Value.UNKNOWN || bIn.width === 0) bIn = Value.FALSE;
        const [out, carry] = computeSum(w, netVal(0), netVal(1).not(), bIn.not());
        drives[2] = out;
        drives[4] = carry.not();
        break;
      }
      case 'multiplier': {
        const [out, carry] = computeProduct(widthOf(attrs), netVal(0), netVal(1), netVal(3));
        drives[2] = out;
        drives[4] = carry;
        break;
      }
      case 'divider': {
        const [out, rem] = computeQuotient(widthOf(attrs), netVal(0), netVal(1), netVal(3));
        drives[2] = out;
        drives[4] = rem;
        break;
      }
      case 'negator': {
        drives[1] = negatorOutput(netVal(0));
        break;
      }
      case 'comparator': {
        const signed = attrStr(attrs, 'mode', 'twosComplement') !== 'unsigned';
        const [gt, eq, lt] = comparatorOutputs(netVal(0), netVal(1), signed);
        drives[2] = gt;
        drives[3] = eq;
        drives[4] = lt;
        break;
      }
      case 'shifter': {
        drives[2] = shifterOutput(attrs, netVal(0), netVal(1));
        break;
      }
      case 'bit-adder': {
        const inputs = Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'inputs', 1))));
        let minCount = 0;
        let maxCount = 0;
        for (let i = 1; i <= inputs; i++) {
          const bits = netVal(i).getAll();
          for (const b of bits) {
            if (b === Value.TRUE) minCount++;
            if (b !== Value.FALSE) maxCount++;
          }
        }
        let unknownMask = 0;
        for (let i = minCount + 1; i <= maxCount; i++) unknownMask |= minCount ^ i;
        const outW = bitAdderOutWidth(attrs);
        const bits: Value[] = new Array(outW);
        for (let i = 0; i < outW; i++) {
          if (((unknownMask >> i) & 1) !== 0) bits[i] = Value.ERROR;
          else if (((minCount >> i) & 1) !== 0) bits[i] = Value.TRUE;
          else bits[i] = Value.FALSE;
        }
        drives[0] = Value.fromBits(bits);
        break;
      }
      case 'bit-finder': {
        const type = attrStr(attrs, 'type', 'low1');
        const all = netVal(2).getAll();
        let i: number;
        if (type === 'high0') {
          for (i = all.length - 1; i >= 0 && all[i] === Value.TRUE; i--) { /* scan */ }
        } else if (type === 'low0') {
          for (i = 0; i < all.length && all[i] === Value.TRUE; i++) { /* scan */ }
        } else if (type === 'high1') {
          for (i = all.length - 1; i >= 0 && all[i] === Value.FALSE; i--) { /* scan */ }
        } else {
          for (i = 0; i < all.length && all[i] === Value.FALSE; i++) { /* scan */ }
        }
        const want = type === 'high0' || type === 'low0' ? Value.FALSE : Value.TRUE;
        const outW = bitFinderOutWidth(attrs);
        if (i < 0 || i >= all.length) {
          drives[0] = Value.FALSE;
          drives[1] = Value.createKnown(outW, 0);
        } else if (all[i] === want) {
          drives[0] = Value.TRUE;
          drives[1] = Value.createKnown(outW, i);
        } else {
          drives[0] = Value.ERROR;
          drives[1] = Value.createError(outW);
        }
        break;
      }
      case 'flipflop': {
        const n = ct.ports.length - 6;
        const trigger = attrStr(attrs, 'trigger', 'rising');
        const clockVal = netVal(n);
        let triggered: boolean;
        if (isLevelTrigger(trigger)) {
          triggered = trigger === 'high' ? clockVal === Value.TRUE : clockVal === Value.FALSE;
        } else {
          triggered = edgeTrigger(clockVal, trigger, Value.FALSE);
        }
        if (m.seqValue === undefined) m.seqValue = Value.FALSE;
        const inputs: Value[] = [];
        for (let i = 0; i < n; i++) inputs.push(netVal(i));
        if (netVal(n + 3) === Value.TRUE) {
          m.seqValue = Value.FALSE;
        } else if (netVal(n + 4) === Value.TRUE) {
          m.seqValue = Value.TRUE;
        } else if (triggered && netVal(n + 5) !== Value.FALSE) {
          let newVal: Value;
          if (def.name === 'D Flip-Flop') {
            newVal = inputs[0];
          } else if (def.name === 'T Flip-Flop') {
            const cur = m.seqValue === Value.UNKNOWN ? Value.FALSE : m.seqValue;
            newVal = inputs[0] === Value.TRUE ? cur.not() : cur;
          } else if (def.name === 'J-K Flip-Flop') {
            if (inputs[0] === Value.FALSE) {
              newVal = inputs[1] === Value.FALSE ? m.seqValue
                : inputs[1] === Value.TRUE ? Value.FALSE : Value.UNKNOWN;
            } else if (inputs[0] === Value.TRUE) {
              newVal = inputs[1] === Value.FALSE ? Value.TRUE
                : inputs[1] === Value.TRUE ? m.seqValue.not() : Value.UNKNOWN;
            } else newVal = Value.UNKNOWN;
          } else {
            // S-R Flip-Flop
            if (inputs[0] === Value.FALSE) {
              newVal = inputs[1] === Value.FALSE ? m.seqValue
                : inputs[1] === Value.TRUE ? Value.FALSE : Value.UNKNOWN;
            } else if (inputs[0] === Value.TRUE) {
              newVal = inputs[1] === Value.FALSE ? Value.TRUE
                : inputs[1] === Value.TRUE ? Value.ERROR : Value.UNKNOWN;
            } else newVal = Value.UNKNOWN;
          }
          if (newVal === Value.TRUE || newVal === Value.FALSE) m.seqValue = newVal;
        }
        drives[n + 1] = m.seqValue;
        drives[n + 2] = m.seqValue.not();
        break;
      }
      case 'register': {
        const w = widthOf(attrs);
        if (m.regInt === undefined) m.regInt = 0;
        const trigger = attrStr(attrs, 'trigger', 'rising');
        const clockVal = netVal(2);
        let triggered: boolean;
        if (isLevelTrigger(trigger)) {
          triggered = trigger === 'high' ? clockVal === Value.TRUE : clockVal === Value.FALSE;
        } else {
          triggered = edgeTrigger(clockVal, trigger, Value.FALSE);
        }
        if (netVal(3) === Value.TRUE) {
          m.regInt = 0;
        } else if (triggered && netVal(4) !== Value.FALSE) {
          const input = netVal(1);
          if (input.isFullyDefined()) m.regInt = input.toIntValue();
        }
        drives[0] = Value.createKnown(w, m.regInt);
        break;
      }
      case 'counter': {
        const w = widthOf(attrs);
        if (m.regInt === undefined) m.regInt = 0;
        const maxVal = (attrNum(attrs, 'max', 255) | 0) & maskForWidth(w);
        const trigger = attrStr(attrs, 'trigger', 'rising');
        const clockVal = netVal(2);
        const triggered = edgeTrigger(clockVal, trigger, Value.FALSE);
        if (netVal(3) === Value.TRUE) {
          m.regInt = 0;
          m.counterCarry = false;
        } else {
          const ld = netVal(4) === Value.TRUE;
          const ct = netVal(5) !== Value.FALSE;
          let newVal = m.regInt;
          if (triggered) {
            if (ct) {
              const goal = ld ? 0 : maxVal;
              if (newVal === goal) {
                const onGoal = attrStr(attrs, 'ongoal', 'wrap');
                if (onGoal === 'wrap') newVal = ld ? maxVal : 0;
                else if (onGoal === 'stay') { /* hold */ }
                else if (onGoal === 'load') {
                  const input = netVal(1);
                  newVal = input.isFullyDefined() ? input.toIntValue() : 0;
                  if (newVal > maxVal) newVal &= maxVal;
                } else if (onGoal === 'continue') {
                  newVal = ld ? newVal - 1 : newVal + 1;
                } else newVal = ld ? maxVal : 0;
              } else {
                newVal = ld ? newVal - 1 : newVal + 1;
              }
            } else if (ld) {
              const input = netVal(1);
              newVal = input.isFullyDefined() ? input.toIntValue() : 0;
              if (newVal > maxVal) newVal &= maxVal;
            }
            newVal = Value.createKnown(w, newVal).toIntValue();
            m.regInt = newVal;
          }
          m.counterCarry = newVal === (ld && ct ? 0 : maxVal);
        }
        drives[0] = Value.createKnown(w, m.regInt);
        drives[6] = m.counterCarry ? Value.TRUE : Value.FALSE;
        break;
      }
      case 'shift-register': {
        const w = widthOf(attrs);
        const len = Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'length', 8))));
        const parallel = attrBool(attrs, 'parallel', true);
        srEnsure(m, w, len);
        const trigger = attrStr(attrs, 'trigger', 'rising');
        const clockVal = netVal(3);
        const triggered = edgeTrigger(clockVal, trigger, Value.FALSE);
        if (netVal(4) === Value.TRUE) {
          srClear(m, w, len);
        } else if (triggered) {
          if (parallel && netVal(5) === Value.TRUE) {
            srClear(m, w, len);
            for (let i = len - 1; i >= 0; i--) srPush(m, netVal(6 + 2 * i));
          } else if (netVal(1) !== Value.FALSE) {
            srPush(m, netVal(2));
          }
        }
        drives[0] = srGet(m, 0);
        if (parallel) {
          for (let i = 0; i < len; i++) drives[6 + 2 * i + 1] = srGet(m, len - 1 - i);
        }
        break;
      }
      case 'random': {
        const w = widthOf(attrs);
        if (!m.rand) {
          m.rand = new JavaRandom();
          m.rand.reset(attrNum(attrs, 'seed', 0) | 0);
        }
        const trigger = attrStr(attrs, 'trigger', 'rising');
        const clockVal = netVal(1);
        const triggered = edgeTrigger(clockVal, trigger, Value.FALSE);
        if (netVal(3) === Value.TRUE) {
          if (!m.randResetHeld) {
            m.rand.reset(attrNum(attrs, 'seed', 0) | 0);
            m.randResetHeld = true;
          }
        } else {
          m.randResetHeld = false;
          if (triggered && netVal(2) !== Value.FALSE) m.rand.step();
        }
        drives[0] = Value.createKnown(w, m.rand.value);
        break;
      }
      case 'ram': {
        const aw = memAddrBits(attrs);
        void aw;
        const dw = memDataBits(attrs);
        if (!m.memMap) m.memMap = new Map();
        if (m.memCurrent === undefined) m.memCurrent = -1;
        const bus = attrStr(attrs, 'bus', 'combined');
        const asynch = bus === 'asynch';
        const separate = bus === 'separate';
        const oeVal = netVal(3);
        const clkVal = asynch ? Value.FALSE : netVal(5);
        const triggered = asynch || edgeTrigger(clkVal, 'rising', Value.FALSE);
        const shouldClear = netVal(4) === Value.TRUE;
        if (shouldClear) m.memMap.clear();
        if (netVal(2) === Value.FALSE) {
          m.memCurrent = -1;
          drives[0] = Value.createUnknown(dw);
          break;
        }
        const addrVal = netVal(1);
        if (!addrVal.isFullyDefined()) break;
        const addr = addrVal.toIntValue();
        if (addr < 0) break;
        m.memCurrent = addr;
        if (!shouldClear && triggered) {
          const shouldStore = separate ? netVal(6) !== Value.FALSE : oeVal === Value.FALSE;
          if (shouldStore) {
            const dataValue = separate ? netVal(7) : netVal(0);
            memSet(m.memMap, addr, dataValue.toIntValue(), dw);
          }
        }
        drives[0] = oeVal !== Value.FALSE
          ? Value.createKnown(dw, memGet(m.memMap, addr))
          : Value.createUnknown(dw);
        break;
      }
      case 'rom': {
        const dw = memDataBits(attrs);
        if (m.memCurrent === undefined) m.memCurrent = -1;
        if (netVal(2) === Value.FALSE) {
          m.memCurrent = -1;
          drives[0] = Value.createUnknown(dw);
          break;
        }
        const addrVal = netVal(1);
        if (!addrVal.isFullyDefined()) break;
        const addr = addrVal.toIntValue();
        if (addr < 0) break;
        m.memCurrent = addr;
        const parsed = parseMemContents(attrStr(attrs, 'contents', ''));
        const val = parsed ? memGet(parsed.map, addr) : 0;
        drives[0] = Value.createKnown(dw, val);
        break;
      }
      case 'joystick': {
        const bits = Math.max(2, Math.min(5, Math.round(attrNum(attrs, 'bits', 4))));
        const steps = (1 << bits) - 1;
        let dx = (m.joyX ?? 0);
        let dy = (m.joyY ?? 0);
        dx = Math.trunc(((dx + 14) * steps) / 29) + 1;
        dy = Math.trunc(((dy + 14) * steps) / 29) + 1;
        if (bits > 4) {
          if (dx >= Math.trunc(steps / 2)) dx++;
          if (dy >= Math.trunc(steps / 2)) dy++;
        }
        drives[0] = Value.createKnown(bits, dx);
        drives[1] = Value.createKnown(bits, dy);
        break;
      }
      case 'keyboard': {
        const buflen = Math.max(1, Math.min(256, Math.round(attrNum(attrs, 'buflen', 32))));
        kbdEnsure(m, buflen);
        const trigger = attrStr(attrs, 'trigger', 'rising');
        const clockVal = netVal(1);
        const go = edgeTrigger(clockVal, trigger, Value.UNKNOWN);
        if (netVal(0) === Value.TRUE) {
          m.kbdBuf = '';
          m.kbdCursor = 0;
        } else if (go && netVal(2) !== Value.FALSE) {
          if ((m.kbdBuf ?? '').length > 0) {
            m.kbdBuf = m.kbdBuf!.slice(1);
            m.kbdCursor = Math.max(0, (m.kbdCursor ?? 0) - 1);
          }
        }
        const front = (m.kbdBuf ?? '').charAt(0);
        const code = front === '' ? 0 : front.charCodeAt(0) & 0x7f;
        drives[4] = Value.createKnown(7, code);
        drives[3] = front !== '' && front !== '\0' ? Value.TRUE : Value.FALSE;
        break;
      }
      case 'seven-segment': {
        let summary = 0;
        for (let i = 0; i < 8; i++) if (netVal(i) === Value.TRUE) summary |= 1 << i;
        m.segSummary = summary;
        break;
      }
      case 'hex-digit': {
        const v = netVal(0).toIntValue();
        m.segSummary = hexDigitSummary(v, netVal(1) === Value.TRUE);
        break;
      }
      case 'dot-matrix': {
        const rows = dotMatrixRows(attrs);
        const cols = dotMatrixCols(attrs);
        const tick = memory.ticks ?? 0;
        const persist = tick + Math.max(0, Math.round(attrNum(attrs, 'persist', 0)));
        dotEnsure(m, rows, cols, tick);
        const type = attrStr(attrs, 'inputtype', 'column');
        if (type === 'row') {
          for (let i = 0; i < rows; i++) {
            const vals = netVal(i).getAll();
            const idxs: number[] = [];
            let g = (i + 1) * cols - 1;
            for (let j = 0; j < vals.length; j++) { idxs.push(g); g -= 1; }
            dotSetCells(m, idxs, vals, persist);
          }
        } else if (type === 'column') {
          for (let i = 0; i < cols; i++) {
            const vals = netVal(i).getAll();
            const idxs: number[] = [];
            let g = (rows - 1) * cols + i;
            for (let j = 0; j < vals.length; j++) { idxs.push(g); g -= cols; }
            dotSetCells(m, idxs, vals, persist);
          }
        } else {
          // select
          if (ct.ports.length >= 2) {
            const rowVals = netVal(1).getAll();
            const colVals = netVal(0).getAll();
            const idxs: number[] = [];
            const vals: Value[] = [];
            let g = 0;
            for (let i = rowVals.length - 1; i >= 0; i--) {
              const wholeRow = rowVals[i];
              for (let j = colVals.length - 1; j >= 0; j--, g++) {
                idxs.push(g);
                if (wholeRow === Value.TRUE) vals.push(colVals[colVals.length - 1 - j]);
                else vals.push(wholeRow === Value.FALSE ? Value.FALSE : Value.ERROR);
              }
            }
            dotSetCells(m, idxs, vals, persist);
          } else if (rows === 1) {
            const vals = netVal(0).getAll();
            const idxs: number[] = [];
            let g = cols - 1;
            for (let j = 0; j < vals.length; j++) { idxs.push(g); g -= 1; }
            dotSetCells(m, idxs, vals, persist);
          } else if (cols === 1) {
            const vals = netVal(0).getAll();
            const idxs: number[] = [];
            let g = (rows - 1) * cols;
            for (let j = 0; j < vals.length; j++) { idxs.push(g); g -= cols; }
            dotSetCells(m, idxs, vals, persist);
          }
        }
        break;
      }
      case 'tty': {
        const rows = Math.max(1, Math.min(48, Math.round(attrNum(attrs, 'rows', 8))));
        const cols = Math.max(1, Math.min(120, Math.round(attrNum(attrs, 'cols', 32))));
        ttyEnsure(m, rows, cols);
        const trigger = attrStr(attrs, 'trigger', 'rising');
        const clockVal = netVal(1);
        const go = edgeTrigger(clockVal, trigger, Value.UNKNOWN);
        if (netVal(0) === Value.TRUE) {
          m.ttyCommitted = new Array(Math.max(0, rows - 1)).fill('');
          m.ttyLastRow = '';
          m.ttyRow = 0;
        } else if (go && netVal(2) !== Value.FALSE) {
          const input = netVal(3);
          const ch = input.isFullyDefined() ? String.fromCharCode(input.toIntValue() & 0xffff) : '?';
          ttyAddChar(m, ch, cols);
        }
        break;
      }
      case 'subcircuit': {
        // SubcircuitFactory.propagate: drive the nested circuit's input pins
        // from the instance ports, run it, and export its output pins.
        const portList = subcircuitPortList(attrs);
        const child = helpers.project?.circuits.find((c) => c.name === ct.comp.name);
        if (!child || helpers.depth >= 16) {
          for (let i = 0; i < portList.length; i++) {
            if (portList[i].pin.output) drives[i] = Value.createUnknown(portList[i].pin.width);
          }
          break;
        }
        if (!m.subMemory) {
          m.subMemory = newMemory();
          m.subMemory.ticks = memory.ticks ?? 0;
        }
        const subMemory = m.subMemory;
        let childTopo = helpers.topoCache.get(child.name);
        if (!childTopo) {
          childTopo = buildTopology(child);
          helpers.topoCache.set(child.name, childTopo);
        }
        const pinByLoc = new Map(child.comps.map((c) => [`${c.x},${c.y}`, c]));
        for (let i = 0; i < portList.length; i++) {
          const p = portList[i];
          if (p.pin.output) continue;
          const childPin = pinByLoc.get(p.pin.pinLoc);
          if (!childPin) continue;
          let v = netVal(i);
          if (v.width === 0) v = Value.createUnknown(p.pin.width);
          else if (v.width !== p.pin.width) v = v.extendWidth(p.pin.width, Value.UNKNOWN);
          let cm = subMemory.comps[childPin.id];
          if (!cm) {
            cm = {};
            subMemory.comps[childPin.id] = cm;
          }
          cm.intended = v;
          cm.found = v;
        }
        const childState = runSimulation(
          childTopo, subMemory, helpers.options, helpers.project, helpers.depth + 1, helpers.topoCache,
          helpers.edgeArmed,
        );
        m.subPending = childNeedsCommit(childTopo, childState.values, subMemory);
        for (let i = 0; i < portList.length; i++) {
          const p = portList[i];
          if (!p.pin.output) continue;
          const childPin = pinByLoc.get(p.pin.pinLoc);
          let val = childPin
            ? (subMemory.comps[childPin.id]?.found ?? subMemory.comps[childPin.id]?.intended)
            : undefined;
          if (!val || val.width === 0) val = Value.createUnknown(p.pin.width);
          else if (val.width !== p.pin.width) val = val.extendWidth(p.pin.width, Value.UNKNOWN);
          drives[i] = val;
        }
        break;
      }
      default:
        break;
    }
    drive.push(drives);
  }
  return drive;
}

function combineNets(topo: Topology, drive: (Value | null)[][]): Value[] {
  const values: Value[] = new Array(topo.nets.length);
  if (topo.bitLinks.length === 0) {
    for (const net of topo.nets) {
      if (!net.hasThreads) {
        values[net.id] = Value.NIL;
        continue;
      }
      let base = Value.createUnknown(net.width);
      for (const ref of net.portRefs) {
        const d = drive[ref.compIndex]?.[ref.portIndex];
        if (d != null) base = base.combine(d);
      }
      if (net.hasPull && net.pull !== Value.UNKNOWN) base = pullNetValue(base, net.pull);
      values[net.id] = base;
    }
    return values;
  }
  // Bit-level clusters: union-find over (net, bit) joined by splitter routes.
  const baseOf: number[] = new Array(topo.nets.length + 1);
  let total = 0;
  for (let i = 0; i < topo.nets.length; i++) {
    baseOf[i] = total;
    const net = topo.nets[i];
    total += net.hasThreads ? net.width : 0;
  }
  baseOf[topo.nets.length] = total;
  const parent: number[] = Array.from({ length: total }, (_, i) => i);
  const findNode = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let cur = x;
    while (parent[cur] !== cur) {
      const nxt = parent[cur];
      parent[cur] = r;
      cur = nxt;
    }
    return r;
  };
  for (const link of topo.bitLinks) {
    const a = baseOf[link.fromNet] + link.fromBit;
    const b = baseOf[link.toNet] + link.toBit;
    if (a < 0 || b < 0 || a >= total || b >= total) continue;
    const ra = findNode(a);
    const rb = findNode(b);
    if (ra !== rb) parent[ra] = rb;
  }
  const combined = new Map<number, Value>();
  for (let nid = 0; nid < topo.nets.length; nid++) {
    const net = topo.nets[nid];
    if (!net.hasThreads) continue;
    for (let bit = 0; bit < net.width; bit++) {
      const node = baseOf[nid] + bit;
      const root = findNode(node);
      let acc = combined.get(root) ?? Value.UNKNOWN;
      for (const ref of net.portRefs) {
        const d = drive[ref.compIndex]?.[ref.portIndex];
        if (d == null || d.width === 0) continue;
        const bitVal = bit < d.width ? d.get(bit) : Value.ERROR;
        acc = acc.combine(bitVal);
      }
      combined.set(root, acc);
    }
  }
  for (const net of topo.nets) {
    if (!net.hasThreads) {
      values[net.id] = Value.NIL;
      continue;
    }
    if (net.width === 1) {
      let v = combined.get(findNode(baseOf[net.id])) ?? Value.UNKNOWN;
      if (net.hasPull && net.pull !== Value.UNKNOWN && v === Value.UNKNOWN) v = net.pull;
      values[net.id] = v;
      continue;
    }
    const bits: Value[] = new Array(net.width);
    for (let bit = 0; bit < net.width; bit++) {
      let v = combined.get(findNode(baseOf[net.id] + bit)) ?? Value.UNKNOWN;
      if (net.hasPull && net.pull !== Value.UNKNOWN && v === Value.UNKNOWN) v = net.pull;
      bits[bit] = v;
    }
    values[net.id] = Value.fromBits(bits);
  }
  return values;
}

/** Clock port index for edge-triggered sequential components (-1 = none). */
function seqClockPort(ct: CompTopo): number {
  const attrs = ct.comp.attrs;
  switch (ct.def.kind) {
    case 'flipflop': {
      const trigger = attrStr(attrs, 'trigger', 'rising');
      if (isLevelTrigger(trigger)) return -1;
      return ct.ports.length - 6;
    }
    case 'register': {
      const trigger = attrStr(attrs, 'trigger', 'rising');
      return isLevelTrigger(trigger) ? -1 : 2;
    }
    case 'counter':
      return 2;
    case 'shift-register':
      return 3;
    case 'random':
      return 1;
    case 'ram':
      return attrStr(attrs, 'bus', 'combined') === 'asynch' ? -1 : 5;
    case 'keyboard':
      return 1;
    case 'tty':
      return 1;
    default:
      return -1;
  }
}

/** Snapshot of committed clock inputs for every edge-triggered comp. */
function snapshotClocks(topo: Topology, memory: SimMemory): Map<string, Value> {
  const prevClocks = new Map<string, Value>();
  for (const ct of topo.comps) {
    if (seqClockPort(ct) < 0) continue;
    const m = memory.comps[ct.comp.id];
    if (ct.def.kind === 'keyboard') prevClocks.set(ct.comp.id, m?.kbdLastClock ?? Value.UNKNOWN);
    else if (ct.def.kind === 'tty') prevClocks.set(ct.comp.id, m?.ttyLastClock ?? Value.UNKNOWN);
    else prevClocks.set(ct.comp.id, m?.seqClock ?? Value.FALSE);
  }
  return prevClocks;
}

/**
 * Whether a nested circuit needs an armed commit pass: any of its sequential
 * clocks moved since the committed snapshot (a rising/falling edge, or a
 * level change that must be stored so the next edge is detected correctly).
 */
function childNeedsCommit(topo: Topology, netValues: Value[], memory: SimMemory): boolean {
  const prev = snapshotClocks(topo, memory);
  for (const ct of topo.comps) {
    if (ct.def.kind === 'subcircuit' && memory.comps[ct.comp.id]?.subPending) return true;
    const portIdx = seqClockPort(ct);
    if (portIdx < 0) continue;
    const port = ct.ports[portIdx];
    if (!port) continue;
    const cur = netValues[port.net] ?? Value.NIL;
    const init = ct.def.kind === 'keyboard' || ct.def.kind === 'tty' ? Value.UNKNOWN : Value.FALSE;
    const old = prev.get(ct.comp.id) ?? init;
    if (!cur.equals(old)) return true;
  }
  return false;
}

function hasPendingEdge(
  topo: Topology,
  netValues: Value[],
  prevClocks: Map<string, Value>,
  committed: Set<string>,
  project: ProjectData | null = null,
  memory: SimMemory | null = null,
): boolean {
  void project;
  for (const ct of topo.comps) {
    if (ct.def.kind === 'subcircuit' && memory?.comps[ct.comp.id]?.subPending) return true;
    const portIdx = seqClockPort(ct);
    if (portIdx < 0) continue;
    if (committed.has(ct.comp.id)) continue;
    const port = ct.ports[portIdx];
    if (!port) continue;
    const cur = netValues[port.net] ?? Value.NIL;
    const trigger = attrStr(ct.comp.attrs, 'trigger', 'rising');
    const init = ct.def.kind === 'keyboard' || ct.def.kind === 'tty' ? Value.UNKNOWN : Value.FALSE;
    const old = prevClocks.get(ct.comp.id) ?? init;
    if (edgeBetween(old, cur, trigger)) return true;
  }
  return false;
}

/** Run (or re-run) the simulation to a fixed point. */
export function runSimulation(
  topo: Topology,
  memory: SimMemory,
  options: Record<string, string>,
  project: ProjectData | null = null,
  depth = 0,
  topoCache: Map<string, Topology> = new Map(),
  armEdges = true,
): SimState {
  const gateError = (options.gateUndefined ?? 'ignore') === 'error';
  // Snapshot committed clock inputs from the previous run; edges are detected
  // against this snapshot and applied at most once per run. At the end of the
  // run the stored clocks advance to the final converged values (so falling
  // transitions with no commit pass are not lost).
  const prevClocks = new Map<string, Value>();
  for (const ct of topo.comps) {
    if (seqClockPort(ct) < 0) continue;
    const m = memory.comps[ct.comp.id];
    if (ct.def.kind === 'keyboard') prevClocks.set(ct.comp.id, m?.kbdLastClock ?? Value.UNKNOWN);
    else if (ct.def.kind === 'tty') prevClocks.set(ct.comp.id, m?.ttyLastClock ?? Value.UNKNOWN);
    else prevClocks.set(ct.comp.id, m?.seqClock ?? Value.FALSE);
  }
  const committed = new Set<string>();
  const holdHelpers: EvalHelpers = {
    memory, gateError, edgeArmed: false, prevClocks, committed, project, options, depth, topoCache,
  };
  const commitHelpers: EvalHelpers = {
    memory, gateError, edgeArmed: true, prevClocks, committed, project, options, depth, topoCache,
  };
  let netValues: Value[] = topo.nets.map((n) =>
    n.hasThreads ? Value.createUnknown(n.width) : Value.NIL,
  );
  let drive: (Value | null)[][] = [];
  let iterations = 0;
  let oscillating = false;
  const seen = new Set<string>();

  const iterateFixed = (
    helpers: EvalHelpers,
    starting: Value[],
  ): { values: Value[]; drive: (Value | null)[][]; oscillating: boolean; iters: number } => {
    let values = starting;
    let drv: (Value | null)[][] = [];
    let osc = false;
    let conv = false;
    const localSeen = new Set<string>();
    let iters = 0;
    for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
      iters = iter + 1;
      drv = evaluateComponents(topo, values, helpers);
      const next = combineNets(topo, drv);
      let same = next.length === values.length;
      if (same) {
        for (let i = 0; i < next.length; i++) {
          if (!next[i].equals(values[i])) { same = false; break; }
        }
      }
      if (same) {
        conv = true;
        values = next;
        break;
      }
      const sig = next.map(valueSig).join('|');
      if (localSeen.has(sig)) {
        osc = true;
        values = next;
        break;
      }
      localSeen.add(sig);
      values = next;
    }
    if (!conv && !osc) osc = true;
    return { values, drive: drv, oscillating: osc, iters };
  };

  for (let phase = 0; phase < 64; phase++) {
    const hold = iterateFixed(holdHelpers, netValues);
    iterations += hold.iters;
    netValues = hold.values;
    drive = hold.drive;
    if (hold.oscillating) {
      oscillating = true;
      break;
    }
    if (!armEdges) break;
    if (!hasPendingEdge(topo, netValues, prevClocks, committed, project, memory)) break;
    // Commit pass: apply each pending clock edge exactly once against the
    // converged inputs, advancing every sequential component's stored clock.
    drive = evaluateComponents(topo, netValues, commitHelpers);
    netValues = combineNets(topo, drive);
    const sig = netValues.map(valueSig).join('|') + '#' +
      topo.comps.map((ct) => seqSigOf(memory.comps[ct.comp.id])).join(';');
    if (seen.has(sig)) {
      oscillating = true;
      break;
    }
    seen.add(sig);
    if (phase === 63) oscillating = true;
  }

  // Advance stored clocks to the final converged inputs. Hold-only runs
  // (nested subcircuit evaluation during a parent hold phase) must not move
  // the committed clocks — that would consume edges with garbage inputs.
  if (armEdges) for (const ct of topo.comps) {
    const portIdx = seqClockPort(ct);
    if (portIdx < 0) continue;
    const port = ct.ports[portIdx];
    if (!port) continue;
    const cur = netValues[port.net] ?? Value.NIL;
    const m = memFor(memory, ct.comp.id);
    if (ct.def.kind === 'keyboard') m.kbdLastClock = cur;
    else if (ct.def.kind === 'tty') m.ttyLastClock = cur;
    else m.seqClock = cur;
  }

  return { topo, values: netValues, memory, drive, oscillating, iterations };
}

/** Advance all clocks by one tick (updates memory.ticks and clock state). */
export function advanceTick(topo: Topology, memory: SimMemory, project: ProjectData | null = null): boolean {
  memory.ticks = (memory.ticks ?? 0) + 1;
  let changed = topo.comps.some((ct) => ct.def.kind === 'dot-matrix');
  for (const ct of topo.comps) {
    if (ct.def.kind === 'subcircuit' && project) {
      const child = project.circuits.find((c) => c.name === ct.comp.name);
      const sub = memory.comps[ct.comp.id]?.subMemory;
      if (child && sub) {
        if (advanceTick(buildTopology(child), sub, project)) changed = true;
      }
      continue;
    }
    if (ct.def.kind !== 'clock') continue;
    const attrs = ct.comp.attrs;
    const high = Math.max(1, attrNum(attrs, 'highDuration', 1));
    const low = Math.max(1, attrNum(attrs, 'lowDuration', 1));
    const m = memFor(memory, ct.comp.id);
    if (m.sending === undefined) m.sending = Value.FALSE;
    if (m.clicks === undefined) m.clicks = 0;
    let curValue = memory.ticks % (high + low) < low;
    if (m.clicks % 2 === 1) curValue = !curValue;
    const desired = curValue ? Value.FALSE : Value.TRUE;
    if (!m.sending.equals(desired)) {
      m.sending = desired;
      changed = true;
    }
  }
  return changed;
}

// ---------------------------------------------------------------------------
// Circuit analysis (Simulate > Analyze Circuit): truth table + expressions.
// Sequential state is reset for every row, mirroring Logisim's combinational
// analysis assumption.
// ---------------------------------------------------------------------------

export interface AnalyzePin {
  compId: string;
  label: string;
  width: number;
}

export interface AnalyzeResult {
  inputs: AnalyzePin[];
  outputs: AnalyzePin[];
  rows: { inputs: number[]; outputs: (number | null)[] }[];
  expressions: { label: string; expr: string }[];
  error?: string;
}

interface Implicant {
  value: number;
  dash: number;
}

function impCovers(imp: Implicant, m: number): boolean {
  return ((m ^ imp.value) & ~imp.dash) === 0;
}

function popcount(n: number): number {
  let c = 0;
  let v = n;
  while (v) {
    c += v & 1;
    v >>= 1;
  }
  return c;
}

/**
 * Quine–McCluskey sum-of-products minimization. `variableNames[i]` is the
 * literal for bit i of the minterm index. Rows listed in `dontCares` (unknown
 * outputs during analysis) may be covered arbitrarily.
 */
export function minimizeSop(
  minterms: number[],
  dontCares: number[],
  variableNames: string[],
): string {
  const vars = variableNames.length;
  if (minterms.length === 0) return '0';
  if (vars === 0) return '1';
  const all = new Set([...minterms, ...dontCares]);
  // Prime implicants by repeated combining.
  let current: Implicant[] = [...all].map((value) => ({ value, dash: 0 }));
  const primes: Implicant[] = [];
  for (;;) {
    const used = new Array<boolean>(current.length).fill(false);
    const next: Implicant[] = [];
    const seenNext = new Set<string>();
    for (let i = 0; i < current.length; i++) {
      for (let j = i + 1; j < current.length; j++) {
        const a = current[i];
        const b = current[j];
        if (a.dash !== b.dash) continue;
        const diff = a.value ^ b.value;
        if (diff === 0 || (diff & (diff - 1)) !== 0) continue;
        if ((diff & a.dash) !== 0) continue;
        used[i] = true;
        used[j] = true;
        const imp: Implicant = { value: a.value & ~diff, dash: a.dash | diff };
        const key = `${imp.value}:${imp.dash}`;
        if (!seenNext.has(key)) {
          seenNext.add(key);
          next.push(imp);
        }
      }
    }
    current.forEach((imp, i) => {
      if (!used[i]) primes.push(imp);
    });
    if (next.length === 0) break;
    current = next;
  }
  const uniq = new Map<string, Implicant>();
  for (const p of primes) uniq.set(`${p.value}:${p.dash}`, p);
  const primeList = [...uniq.values()];
  const coversOf = (m: number): Implicant[] => primeList.filter((p) => impCovers(p, m));

  const chosen: Implicant[] = [];
  const chosenKeys = new Set<string>();
  const uncovered = new Set(minterms);
  const pick = (imp: Implicant) => {
    const key = `${imp.value}:${imp.dash}`;
    if (chosenKeys.has(key)) return;
    chosenKeys.add(key);
    chosen.push(imp);
    for (const m of [...uncovered]) if (impCovers(imp, m)) uncovered.delete(m);
  };
  // Essential prime implicants first (in minterm order for determinism).
  for (const m of [...minterms].sort((a, b) => a - b)) {
    if (!uncovered.has(m)) continue;
    const cov = coversOf(m);
    if (cov.length === 1) pick(cov[0]);
  }
  // Greedy cover for the rest: most coverage, then fewest literals.
  while (uncovered.size > 0) {
    let best: Implicant | null = null;
    let bestCount = -1;
    let bestLits = Infinity;
    for (const imp of primeList) {
      if (chosenKeys.has(`${imp.value}:${imp.dash}`)) continue;
      let count = 0;
      for (const m of uncovered) if (impCovers(imp, m)) count++;
      const lits = vars - popcount(imp.dash);
      if (count > bestCount || (count === bestCount && lits < bestLits)) {
        best = imp;
        bestCount = count;
        bestLits = lits;
      }
    }
    if (!best) break;
    pick(best);
  }
  const renderTerm = (imp: Implicant): string => {
    const parts: string[] = [];
    for (let i = 0; i < vars; i++) {
      if ((imp.dash >> i) & 1) continue;
      parts.push(((imp.value >> i) & 1) === 1 ? variableNames[i] : `~${variableNames[i]}`);
    }
    if (parts.length === 0) return '1';
    return parts.length > 1 ? `(${parts.join(' & ')})` : parts[0];
  };
  return chosen.map(renderTerm).join(' + ');
}

export function analyzeCircuit(
  project: ProjectData,
  circuitName: string,
  options: Record<string, string>,
): AnalyzeResult {
  const circuit = project.circuits.find((c) => c.name === circuitName);
  const empty: AnalyzeResult = { inputs: [], outputs: [], rows: [], expressions: [] };
  if (!circuit) return { ...empty, error: 'Circuit not found.' };
  const pinComps = (output: boolean): ComponentData[] =>
    circuit.comps.filter(
      (c) => c.lib === 0 && c.name === 'Pin' && attrBool(c.attrs, 'output', false) === output,
    );
  const pinLabel = (c: ComponentData, fallback: string): string => {
    const l = attrStr(c.attrs, 'label', '').trim();
    return l || fallback;
  };
  const inComps = pinComps(false);
  const outComps = pinComps(true);
  if (outComps.length === 0) return { ...empty, error: 'This circuit has no output pins to analyze.' };
  const inputs: AnalyzePin[] = inComps.map((c, i) => ({
    compId: c.id, label: pinLabel(c, `in${i + 1}`), width: widthOf(c.attrs),
  }));
  const outputs: AnalyzePin[] = outComps.map((c, i) => ({
    compId: c.id, label: pinLabel(c, `out${i + 1}`), width: widthOf(c.attrs),
  }));
  const totalBits = inputs.reduce((a, p) => a + p.width, 0);
  if (totalBits > 12) {
    return {
      inputs, outputs, rows: [], expressions: [],
      error: `Too many input bits (${totalBits}) to enumerate — Analyze Circuit supports at most 12.`,
    };
  }
  const offsets: number[] = [];
  {
    let acc = 0;
    for (const p of inputs) { offsets.push(acc); acc += p.width; }
  }
  const topo = buildTopology(circuit);
  const rows: AnalyzeResult['rows'] = [];
  const rowCount = 1 << totalBits;
  for (let r = 0; r < rowCount; r++) {
    const memory = newMemory();
    const inVals: number[] = [];
    inputs.forEach((p, i) => {
      const chunk = totalBits === 0 ? 0 : Math.floor(r / 2 ** offsets[i]) % 2 ** p.width;
      inVals.push(chunk);
      memory.comps[p.compId] = {
        intended: Value.createKnown(p.width, chunk),
        found: Value.createKnown(p.width, chunk),
      };
    });
    runSimulation(topo, memory, options, project);
    const outVals = outputs.map((p) => {
      const m = memory.comps[p.compId];
      const v = m?.found ?? m?.intended;
      if (!v || v.width === 0) return null;
      const n = v.toIntValue();
      return n < 0 ? null : n;
    });
    rows.push({ inputs: inVals, outputs: outVals });
  }
  // Minimized sum-of-products expressions (Quine–McCluskey) per output bit.
  // Unknown outputs (null rows) act as don't-cares.
  const varName = (pin: AnalyzePin, bit: number): string => {
    const base = pin.label.replace(/\s+/g, '_');
    return pin.width > 1 ? `${base}[${bit}]` : base;
  };
  const variableNames: string[] = [];
  inputs.forEach((ip) => {
    for (let ib = 0; ib < ip.width; ib++) variableNames.push(varName(ip, ib));
  });
  const expressions: { label: string; expr: string }[] = [];
  outputs.forEach((p, oi) => {
    for (let b = 0; b < p.width; b++) {
      const minterms: number[] = [];
      const dontCares: number[] = [];
      rows.forEach((row, r) => {
        const v = row.outputs[oi];
        if (v === null) dontCares.push(r);
        else if (((v >> b) & 1) === 1) minterms.push(r);
      });
      expressions.push({ label: varName(p, b), expr: minimizeSop(minterms, dontCares, variableNames) });
    }
  });
  return { inputs, outputs, rows, expressions };
}

// ---------------------------------------------------------------------------
// Poking (Poke tool interactions)
// ---------------------------------------------------------------------------

export type PokeToken =
  | { kind: 'button'; compId: string }
  | { kind: 'clock'; compId: string }
  | { kind: 'pin'; compId: string; bit: number }
  | { kind: 'seq'; compId: string }
  | { kind: 'joystick'; compId: string }
  | { kind: 'shiftreg'; compId: string; stage: number }
  | { kind: 'mem'; compId: string; addr: number }
  | { kind: 'focus'; compId: string }
  | { kind: 'kbd'; compId: string };

/** PinPoker.getBit: which bit of an input pin lies under a local point. */
export function pinBitAt(attrs: Record<string, AttrValue>, localX: number, localY: number): number {
  const width = widthOf(attrs);
  if (width === 1) return 0;
  const bds = pinBounds(facingOf(attrs), width);
  const i = Math.trunc((bds.x + bds.w - localX) / 10);
  const j = Math.trunc((bds.y + bds.h - localY) / 20);
  const bit = 8 * j + i;
  return bit < 0 || bit >= width ? -1 : bit;
}

/** Whether the Poke tool can engage this component kind. */
export function isPokeableKind(ct: CompTopo): boolean {
  switch (ct.def.kind) {
    case 'button':
    case 'clock':
    case 'pin':
    case 'flipflop':
    case 'register':
    case 'counter':
    case 'shift-register':
    case 'ram':
    case 'rom':
    case 'joystick':
    case 'keyboard':
      return true;
    default:
      return false;
  }
}

function flipFlopInsideCircle(localX: number, localY: number): boolean {
  const dx = localX - -20;
  const dy = localY - 10;
  return dx * dx + dy * dy < 64;
}

function shiftRegStageAt(ct: CompTopo, localX: number, localY: number): number {
  const attrs = ct.comp.attrs;
  const len = Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'length', 8))));
  if (!attrBool(attrs, 'parallel', true) || widthOf(attrs) > 4) return -1;
  const bds = ct.def.bounds(attrs);
  let y = bds.y;
  const label = attrStr(attrs, 'label', '');
  if (!label) y += Math.floor(bds.h / 2);
  else y += Math.floor((3 * bds.h) / 4);
  const dy = localY - y;
  if (dy <= -6 || dy >= 8) return -1;
  const x = localX - (bds.x + 15);
  if (x < 0 || x >= len * 10) return -1;
  return Math.floor(x / 10);
}

/** MemState.getAddressAt for local (bounds-relative) coordinates. */
export function memAddressAtPoint(
  attrs: Record<string, AttrValue>, scroll: number, x: number, y: number,
): number {
  const aw = memAddrBits(attrs);
  const dw = memDataBits(attrs);
  const cols = memDisplayColumns(aw, dw);
  const boxX = aw <= 12 ? 40 : 60;
  const boxW = aw <= 12 ? 80 : 65;
  if (x < boxX || x >= boxX + boxW || y <= 5 || y >= 5 + 4 * 15) return -1;
  const col = Math.floor((x - boxX) / Math.floor(boxW / cols));
  const row = Math.floor((y - 5) / 15);
  const ret = Math.floor(scroll / cols) * cols + cols * row + col;
  const last = 2 ** aw - 1;
  return ret <= last ? ret : last;
}

/** MemState.getBounds for an address (offset coords; addr<0 = scroll box). */
export function memEntryRect(
  attrs: Record<string, AttrValue>, scroll: number, addr: number,
): { x: number; y: number; w: number; h: number } {
  const aw = memAddrBits(attrs);
  const dw = memDataBits(attrs);
  const cols = memDisplayColumns(aw, dw);
  const bds = { x: -140, y: -40 };
  const boxX = bds.x + (aw <= 12 ? 40 : 60);
  const boxW = aw <= 12 ? 80 : 65;
  if (addr < 0) {
    const addrLen = Math.ceil(dw / 4);
    const width = 10 * addrLen;
    return { x: boxX - width, y: bds.y + 5, w: width, h: 15 };
  }
  const topRow = Math.floor(scroll / cols);
  const row = Math.floor(addr / cols);
  const col = addr - row * cols;
  return {
    x: boxX + Math.floor((boxW * col) / cols),
    y: bds.y + 5 + 15 * (row - topRow),
    w: Math.floor(boxW / cols),
    h: 15,
  };
}

function memScrollToShow(m: CompMemory, addr: number, cols: number, aw: number): void {
  const last = 2 ** aw - 1;
  if (addr < 0 || addr > last) return;
  const aligned = Math.floor(addr / cols) * cols;
  const curTop = Math.floor((m.memScroll ?? 0) / cols) * cols;
  if (aligned < curTop) {
    m.memScroll = aligned;
  } else if (aligned >= curTop + 4 * cols) {
    m.memScroll = Math.max(0, aligned - 3 * cols);
  }
}

/** Update joystick position from a local point (Joystick.Poker drag). */
export function updateJoystickDrag(
  ct: CompTopo, localX: number, localY: number, memory: SimMemory,
): boolean {
  const m = memFor(memory, ct.comp.id);
  let dx = Math.round(localX + 15);
  let dy = Math.round(localY - 5);
  dx = Math.max(-14, Math.min(14, dx));
  dy = Math.max(-14, Math.min(14, dy));
  const changed = m.joyX !== dx || m.joyY !== dy;
  m.joyX = dx;
  m.joyY = dy;
  return changed;
}

/** Handle a press with the Poke tool at local coordinates; returns a release token. */
export function pokePress(
  ct: CompTopo,
  localX: number,
  localY: number,
  memory: SimMemory,
): PokeToken | null {
  const def = ct.def;
  const attrs = ct.comp.attrs;
  if (!isPokeableKind(ct)) return null;
  const bds = def.bounds(attrs);
  if (!boundsContains(bds, localX, localY)) return null;
  const m = memFor(memory, ct.comp.id);

  if (def.kind === 'button') {
    m.pressed = true;
    return { kind: 'button', compId: ct.comp.id };
  }
  if (def.kind === 'clock') {
    return { kind: 'clock', compId: ct.comp.id };
  }
  if (def.kind === 'pin') {
    const bit = pinBitAt(attrs, localX, localY);
    return { kind: 'pin', compId: ct.comp.id, bit };
  }
  if (def.kind === 'flipflop') {
    if (!flipFlopInsideCircle(localX, localY)) return null;
    if (m.seqValue === undefined) m.seqValue = Value.FALSE;
    return { kind: 'seq', compId: ct.comp.id };
  }
  if (def.kind === 'joystick') {
    updateJoystickDrag(ct, localX, localY, memory);
    return { kind: 'joystick', compId: ct.comp.id };
  }
  if (def.kind === 'register' || def.kind === 'counter') {
    if (m.regInt === undefined) m.regInt = 0;
    return { kind: 'focus', compId: ct.comp.id };
  }
  if (def.kind === 'shift-register') {
    const stage = shiftRegStageAt(ct, localX, localY);
    if (stage < 0) return null;
    const w = widthOf(attrs);
    const len = Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'length', 8))));
    srEnsure(m, w, len);
    m.pokeStage = stage;
    return { kind: 'shiftreg', compId: ct.comp.id, stage };
  }
  if (def.kind === 'ram' || def.kind === 'rom') {
    if (m.memCurrent === undefined) m.memCurrent = -1;
    if (m.memScroll === undefined) m.memScroll = 0;
    const addr = memAddressAtPoint(attrs, m.memScroll, localX - bds.x, localY - bds.y);
    m.memCursor = addr;
    if (addr >= 0) {
      if (def.kind === 'ram') {
        if (!m.memMap) m.memMap = new Map();
        m.memPokeVal = memGet(m.memMap, addr);
      } else {
        const parsed = parseMemContents(attrStr(attrs, 'contents', ''));
        m.memPokeVal = parsed ? memGet(parsed.map, addr) : 0;
      }
    }
    return { kind: 'mem', compId: ct.comp.id, addr };
  }
  if (def.kind === 'keyboard') {
    kbdEnsure(m, Math.max(1, Math.min(256, Math.round(attrNum(attrs, 'buflen', 32)))));
    return { kind: 'kbd', compId: ct.comp.id };
  }
  return null;
}

/**
 * Release handler used by the canvas; `ct` must be the component that was
 * pressed. Returns true if simulation memory changed.
 */
export function releasePoke(
  ct: CompTopo,
  token: PokeToken,
  localX: number,
  localY: number,
  memory: SimMemory,
): boolean {
  if (token.compId !== ct.comp.id) return false;
  const attrs = ct.comp.attrs;
  const m = memFor(memory, token.compId);
  if (token.kind === 'button') {
    const was = m.pressed === true;
    m.pressed = false;
    return was;
  }
  if (token.kind === 'clock') {
    const bds = ct.def.bounds(attrs);
    if (!boundsContains(bds, localX, localY)) return false;
    if (m.sending === undefined) m.sending = Value.FALSE;
    if (m.clicks === undefined) m.clicks = 0;
    m.sending = m.sending.not();
    m.clicks += 1;
    return true;
  }
  if (token.kind === 'seq') {
    if (!flipFlopInsideCircle(localX, localY)) return false;
    if (m.seqValue === undefined) m.seqValue = Value.FALSE;
    m.seqValue = m.seqValue.not();
    return true;
  }
  if (token.kind === 'joystick') {
    const was = (m.joyX ?? 0) !== 0 || (m.joyY ?? 0) !== 0;
    m.joyX = 0;
    m.joyY = 0;
    return was;
  }
  if (token.kind === 'shiftreg') {
    const w = widthOf(attrs);
    const len = Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'length', 8))));
    srEnsure(m, w, len);
    if (w === 1) {
      const stage = shiftRegStageAt(ct, localX, localY);
      if (stage !== token.stage) return false;
      const idx = len - 1 - token.stage;
      const v = srGet(m, idx);
      srSet(m, idx, v === Value.FALSE ? Value.TRUE : Value.FALSE);
      return true;
    }
    return false;
  }
  if (token.kind === 'focus' || token.kind === 'kbd' || token.kind === 'mem') {
    return false;
  }
  if (token.kind === 'pin') {
    const width = widthOf(attrs);
    const bit = pinBitAt(attrs, localX, localY);
    if (bit !== token.bit || bit < 0) return false;
    if (attrBool(attrs, 'output', false)) return false;
    const tristate = attrBool(attrs, 'tristate', true);
    const st = pinEnsureState(m, attrs, width, tristate);
    const cur = st.intended.get(bit);
    let next: Value;
    if (cur === Value.FALSE) next = Value.TRUE;
    else if (cur === Value.TRUE) {
      const pull = attrStr(attrs, 'pull', 'none');
      next = tristate && pull === 'none' ? Value.UNKNOWN : Value.FALSE;
    } else next = Value.FALSE;
    m.intended = st.intended.set(bit, next);
    return true;
  }
  return false;
}

/**
 * Route a key press to the focused poke target (Register/Counter hex
 * pokers, Shift Register stages, RAM data/address pokers, Keyboard buffer).
 * `key` is KeyboardEvent.key. Returns true if simulation memory changed.
 * (ROM contents edits go through the project mutation path in AppState.)
 */
export function pokeKeyInput(
  ct: CompTopo,
  key: string,
  memory: SimMemory,
): boolean {
  const def = ct.def;
  const attrs = ct.comp.attrs;
  const m = memFor(memory, ct.comp.id);
  const hexDigit = key.length === 1 ? parseInt(key, 16) : NaN;
  const isHex = key.length === 1 && Number.isFinite(hexDigit) && /^[0-9a-fA-F]$/.test(key);

  if (def.kind === 'register' || def.kind === 'counter') {
    if (!isHex) return false;
    if (m.regInt === undefined) m.regInt = 0;
    const w = widthOf(attrs);
    m.regInt = ((m.regInt * 16 + hexDigit) & maskForWidth(w)) | 0;
    return true;
  }

  if (def.kind === 'shift-register') {
    const len = Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'length', 8))));
    const w = widthOf(attrs);
    srEnsure(m, w, len);
    if (m.pokeStage === undefined) return false;
    if (key === ' ') {
      if (m.pokeStage >= len - 1) return false;
      m.pokeStage++;
      return true;
    }
    if (key === 'Backspace') {
      if (m.pokeStage <= 0) return false;
      m.pokeStage--;
      return true;
    }
    if (!isHex) return false;
    if ((hexDigit & ~maskForWidth(w)) !== 0) return false;
    const idx = len - 1 - m.pokeStage;
    const v = Value.createKnown(w, hexDigit);
    if (srGet(m, idx).equals(v)) return false;
    srSet(m, idx, v);
    return true;
  }

  if (def.kind === 'ram') {
    const aw = memAddrBits(attrs);
    const dw = memDataBits(attrs);
    const cols = memDisplayColumns(aw, dw);
    const last = 2 ** aw - 1;
    if (!m.memMap) m.memMap = new Map();
    if (m.memScroll === undefined) m.memScroll = 0;
    if (m.memCursor === undefined || m.memCursor < 0) {
      // AddrPoker: edit scroll position.
      if (isHex) {
        m.memScroll = ((m.memScroll * 16 + hexDigit) & last) | 0;
        return true;
      }
      if (key === ' ') { m.memScroll += 3 * cols; return true; }
      if (key === 'Enter') { m.memScroll += cols; return true; }
      if (key === 'Backspace' || key === 'Delete') {
        m.memScroll = Math.max(0, m.memScroll - cols);
        return true;
      }
      return false;
    }
    // DataPoker
    const cursor = m.memCursor;
    if (isHex) {
      if (m.memPokeVal === undefined) m.memPokeVal = memGet(m.memMap, cursor);
      m.memPokeVal = m.memPokeVal * 16 + hexDigit;
      memSet(m.memMap, cursor, m.memPokeVal, dw);
      return true;
    }
    let next: number | null = null;
    if (key === ' ' || key === 'Tab') next = cursor + 1;
    else if (key === 'Enter') next = cursor + cols;
    else if (key === 'Backspace' || key === 'Delete') next = cursor - 1;
    if (next === null || next < 0 || next > last) return false;
    m.memCursor = next;
    memScrollToShow(m, next, cols, aw);
    m.memPokeVal = memGet(m.memMap, next);
    return true;
  }

  if (def.kind === 'keyboard') {
    const buflen = Math.max(1, Math.min(256, Math.round(attrNum(attrs, 'buflen', 32))));
    kbdEnsure(m, buflen);
    const buf = m.kbdBuf ?? '';
    const cursor = m.kbdCursor ?? 0;
    if (key === 'Delete') {
      if (cursor >= buf.length) return false;
      m.kbdBuf = buf.slice(0, cursor) + buf.slice(cursor + 1);
      return true;
    }
    if (key === 'ArrowLeft') {
      if (cursor <= 0) return false;
      m.kbdCursor = cursor - 1;
      return true;
    }
    if (key === 'ArrowRight') {
      if (cursor >= buf.length) return false;
      m.kbdCursor = cursor + 1;
      return true;
    }
    if (key === 'Home') {
      if (cursor === 0) return false;
      m.kbdCursor = 0;
      return true;
    }
    if (key === 'End') {
      if (cursor >= buf.length) return false;
      m.kbdCursor = buf.length;
      return true;
    }
    let ch: string | null = null;
    if (key === 'Backspace') ch = '\b';
    else if (key === 'Enter') ch = '\n';
    else if (key.length === 1) {
      const code = key.charCodeAt(0);
      const isControl = code < 32 || code === 127;
      if (!isControl || key === '\b' || key === '\n' || key === '\f') ch = key;
    }
    if (ch === null) return false;
    if (buf.length >= buflen) return false;
    m.kbdBuf = buf.slice(0, cursor) + ch + buf.slice(cursor);
    m.kbdCursor = cursor + 1;
    return true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// Wire normalization (splitting wires at attachment points)
// ---------------------------------------------------------------------------

function orientationKey(x1: number, y1: number, x2: number, y2: number): string {
  if (x1 === x2) {
    if (y1 > y2) [y1, y2] = [y2, y1];
  } else {
    if (x1 > x2) [x1, x2] = [x2, x1];
  }
  return `${x1},${y1}|${x2},${y2}`;
}

/** Split wires at component ports and wire endpoints lying in their interior. */
export function normalizeWires(circuit: CircuitData): WireData[] {
  const pts = new Map<string, SimplePoint>();
  for (const comp of circuit.comps) {
    const def = getCompDefOf(comp);
    if (!def) continue;
    let ports: PortDef[];
    try {
      ports = def.ports(comp.attrs);
    } catch {
      continue;
    }
    for (const pd of ports) {
      const x = comp.x + pd.dx;
      const y = comp.y + pd.dy;
      pts.set(locKey(x, y), { x, y });
    }
  }
  for (const w of circuit.wires) {
    if (!pts.has(locKey(w.x1, w.y1))) pts.set(locKey(w.x1, w.y1), { x: w.x1, y: w.y1 });
    if (!pts.has(locKey(w.x2, w.y2))) pts.set(locKey(w.x2, w.y2), { x: w.x2, y: w.y2 });
  }

  const out: WireData[] = [];
  const seen = new Set<string>();
  for (const w of circuit.wires) {
    if (w.x1 === w.x2 && w.y1 === w.y2) continue;
    const horizontal = w.y1 === w.y2;
    const cuts: SimplePoint[] = [];
    for (const p of pts.values()) {
      if (wireContainsInterior(w, p.x, p.y)) cuts.push(p);
    }
    // Include the two endpoints and sort along the segment.
    const start = horizontal
      ? { x: Math.min(w.x1, w.x2), y: w.y1 }
      : { x: w.x1, y: Math.min(w.y1, w.y2) };
    const end = horizontal
      ? { x: Math.max(w.x1, w.x2), y: w.y1 }
      : { x: w.x1, y: Math.max(w.y1, w.y2) };
    const chain = [start, ...cuts, end].sort((a, b) =>
      horizontal ? a.x - b.x : a.y - b.y,
    );
    let firstPiece = true;
    for (let i = 0; i + 1 < chain.length; i++) {
      const a = chain[i];
      const b = chain[i + 1];
      if (a.x === b.x && a.y === b.y) continue;
      const key = orientationKey(a.x, a.y, b.x, b.y);
      if (seen.has(key)) continue;
      seen.add(key);
      const id = firstPiece ? w.id : newId('w');
      firstPiece = false;
      const seg = makeWire(id, a.x, a.y, b.x, b.y);
      if (seg) out.push(seg);
    }
  }
  return out;
}

/** Returns a copy of the circuit with wires split/normalized. */
export function normalizeCircuit(circuit: CircuitData): CircuitData {
  return {
    ...circuit,
    wires: normalizeWires(circuit),
    comps: circuit.comps,
  };
}

/** Debug-friendly net summary (not used by the UI). */
export function netColor(state: SimState, netId: number): Rgb {
  return state.values[netId]?.getColor() ?? Value.NIL.getColor();
}

export { keyLoc };

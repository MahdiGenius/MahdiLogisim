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
  constantValue,
  facingOf,
  gateComputeOutput,
  gateInputs,
  getCompDefOf,
  pinBounds,
  pullGateOutput,
  pullResistorValue,
  repairBuffer,
  widthOf,
  type CompDef,
  type PortDef,
} from './library';
import {
  boundsContains,
  keyLoc,
  locKey,
  makeWire,
  newId,
  wireContainsInterior,
  wireContainsPoint,
  type AttrValue,
  type CircuitData,
  type ComponentData,
  type WireData,
} from './model';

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

export interface Topology {
  comps: CompTopo[];
  compById: Map<string, CompTopo>;
  nets: NetTopo[];
  pointNet: Map<string, number>;
  /** net id per wire index (in the circuit passed to buildTopology), or -1 */
  wireNet: number[];
  junctions: Junction[];
  hasWidthConflict: boolean;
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

  return { comps, compById, nets, pointNet, wireNet, junctions, hasWidthConflict: anyConflict };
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
      default:
        break;
    }
    drive.push(drives);
  }
  return drive;
}

function combineNets(topo: Topology, drive: (Value | null)[][]): Value[] {
  const values: Value[] = new Array(topo.nets.length);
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

/** Run (or re-run) the simulation to a fixed point. */
export function runSimulation(
  topo: Topology,
  memory: SimMemory,
  options: Record<string, string>,
): SimState {
  const gateError = (options.gateUndefined ?? 'ignore') === 'error';
  const helpers: EvalHelpers = { memory, gateError };
  let netValues: Value[] = topo.nets.map((n) =>
    n.hasThreads ? Value.createUnknown(n.width) : Value.NIL,
  );
  let drive: (Value | null)[][] = [];
  let iterations = 0;
  let oscillating = false;
  let converged = false;
  const seen = new Set<string>();

  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    iterations = iter + 1;
    drive = evaluateComponents(topo, netValues, helpers);
    const next = combineNets(topo, drive);
    let same = next.length === netValues.length;
    if (same) {
      for (let i = 0; i < next.length; i++) {
        if (!next[i].equals(netValues[i])) {
          same = false;
          break;
        }
      }
    }
    if (same) {
      converged = true;
      netValues = next;
      break;
    }
    const sig = next.map(valueSig).join('|');
    if (seen.has(sig)) {
      oscillating = true;
      netValues = next;
      break;
    }
    seen.add(sig);
    netValues = next;
  }
  if (!converged && !oscillating) oscillating = true;

  return { topo, values: netValues, memory, drive, oscillating, iterations };
}

/** Advance all clocks by one tick (updates memory.ticks and clock state). */
export function advanceTick(topo: Topology, memory: SimMemory): boolean {
  memory.ticks = (memory.ticks ?? 0) + 1;
  let changed = false;
  for (const ct of topo.comps) {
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
// Poking (Poke tool interactions)
// ---------------------------------------------------------------------------

export type PokeToken =
  | { kind: 'button'; compId: string }
  | { kind: 'clock'; compId: string }
  | { kind: 'pin'; compId: string; bit: number };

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

/** Handle a press with the Poke tool at local coordinates; returns a release token. */
export function pokePress(
  ct: CompTopo,
  localX: number,
  localY: number,
  memory: SimMemory,
): PokeToken | null {
  const def = ct.def;
  const attrs = ct.comp.attrs;
  if (def.kind !== 'button' && def.kind !== 'clock' && def.kind !== 'pin') return null;
  const bds = def.bounds(attrs);
  if (!boundsContains(bds, localX, localY)) return null;

  if (def.kind === 'button') {
    const m = memFor(memory, ct.comp.id);
    m.pressed = true;
    return { kind: 'button', compId: ct.comp.id };
  }
  if (def.kind === 'clock') {
    return { kind: 'clock', compId: ct.comp.id };
  }
  const bit = pinBitAt(attrs, localX, localY);
  return { kind: 'pin', compId: ct.comp.id, bit };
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

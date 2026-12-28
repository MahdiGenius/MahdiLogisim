// Logisim 2.7.2 .circ XML reader / writer for MahdiLogisim (Milestone 1).
//
// The writer emits files that real Logisim 2.7.2 can open: standard library
// declarations, project options, mappings/toolbar, circuit attributes and
// unsplit-normalized wires.  The reader accepts real Logisim 2.x files,
// keeping supported M1 components and gracefully skipping unsupported ones.

import {
  clampWidth,
  cloneProject,
  createEmptyProject,
  DEFAULT_FONT,
  DEFAULT_OPTIONS,
  dirFromString,
  formatLoc,
  intToBits,
  locKey,
  maskForWidth,
  newId,
  normalizeColor,
  parseColor,
  parseLoc,
  parseLogisimInt,
  type AttrValue,
  type CircuitData,
  type ComponentData,
  type Direction,
  type ProjectData,
  type WireData,
} from './model';
import {
  allCompDefs,
  attrStr,
  computeDistribution,
  constantValue,
  gateInputs,
  getCompDef,
  getCompDefOf,
  LIB_DESCS,
  LIB_SUBCIRCUIT,
  parseAppearanceSpec,
  refreshSubcircuitComp,
  type AppearanceSpec,
  type AttrDef,
  type CompDef,
} from './library';
import { normalizeWires } from './engine';

export const SOURCE_VERSION = '2.7.2';

export interface CircLoadResult {
  project: ProjectData;
  /** human-readable notices (skipped unsupported components, etc.) */
  warnings: string[];
  /** number of components skipped */
  skipped: number;
}

// ---------------------------------------------------------------------------
// Tiny XML reader (sufficient for Logisim's well-formed .circ documents)
// ---------------------------------------------------------------------------

interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: (XmlNode | string)[];
}

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (m, ent: string) => {
    if (ent === 'lt') return '<';
    if (ent === 'gt') return '>';
    if (ent === 'amp') return '&';
    if (ent === 'quot') return '"';
    if (ent === 'apos') return "'";
    if (ent.startsWith('#x')) {
      const cp = parseInt(ent.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    if (ent.startsWith('#')) {
      const cp = parseInt(ent.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    return m;
  });
}

function parseXml(text: string): XmlNode[] {
  const roots: XmlNode[] = [];
  const stack: XmlNode[] = [];
  const n = text.length;
  let i = 0;
  // strip UTF-8 BOM
  if (n > 0 && text.charCodeAt(0) === 0xfeff) i = 1;

  const pushText = (raw: string) => {
    if (stack.length === 0) return;
    const decoded = decodeXmlEntities(raw);
    if (decoded) stack[stack.length - 1].children.push(decoded);
  };

  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) {
      pushText(text.slice(i));
      break;
    }
    if (lt > i) pushText(text.slice(i, lt));

    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (text.startsWith('<?', lt)) {
      const end = text.indexOf('?>', lt + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9);
      const data = end < 0 ? text.slice(lt + 9) : text.slice(lt + 9, end);
      if (stack.length > 0) stack[stack.length - 1].children.push(data);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (text.startsWith('<!', lt)) {
      const end = text.indexOf('>', lt + 2);
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (text.startsWith('</', lt)) {
      const end = text.indexOf('>', lt + 2);
      const closeName = (end < 0 ? text.slice(lt + 2) : text.slice(lt + 2, end)).trim();
      i = end < 0 ? n : end + 1;
      // pop to matching open tag (tolerant of minor mismatches)
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].name === closeName) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    // Opening tag: scan to closing '>' respecting quoted attribute values.
    let j = lt + 1;
    let quote: string | null = null;
    while (j < n) {
      const ch = text[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= n) break;
    let inner = text.slice(lt + 1, j);
    i = j + 1;
    let selfClosing = false;
    if (/\/\s*$/.test(inner)) {
      selfClosing = true;
      inner = inner.replace(/\/\s*$/, '');
    }
    const nameMatch = /^\s*([^\s/>]+)/.exec(inner);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    const attrs: Record<string, string> = {};
    const attrRe = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m: RegExpExecArray | null;
    const attrText = inner.slice(nameMatch.index + nameMatch[0].length);
    while ((m = attrRe.exec(attrText)) !== null) {
      attrs[m[1]] = decodeXmlEntities(m[2] !== undefined ? m[2] : m[3] ?? '');
    }
    const node: XmlNode = { name, attrs, children: [] };
    if (stack.length === 0) roots.push(node);
    else stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return roots;
}

function childNodes(node: XmlNode, name?: string): XmlNode[] {
  const out: XmlNode[] = [];
  for (const c of node.children) {
    if (typeof c === 'string') continue;
    if (name === undefined || c.name === name) out.push(c);
  }
  return out;
}

function nodeText(node: XmlNode): string {
  let s = '';
  for (const c of node.children) if (typeof c === 'string') s += c;
  return s;
}

function attrOrText(node: XmlNode, key: string): string | undefined {
  if (key in node.attrs) return node.attrs[key];
  if (node.children.length > 0) return nodeText(node);
  return undefined;
}

/** Parse `<a name="...">value</a>` / `<a name="..." val="..."/>`. */
function readAttrNode(node: XmlNode): { name: string; raw: string } | null {
  const name = node.attrs.name;
  if (!name) return null;
  if ('val' in node.attrs) return { name, raw: node.attrs.val };
  return { name, raw: nodeText(node) };
}

// ---------------------------------------------------------------------------
// Attribute conversion
// ---------------------------------------------------------------------------

function isDirectionString(s: string): s is Direction {
  return s === 'east' || s === 'west' || s === 'north' || s === 'south';
}

function rawAttrToString(kind: AttrDef['kind'], value: AttrValue): string {
  switch (kind) {
    case 'hexint': {
      const n = typeof value === 'number' ? value : Number(value);
      const hex = hex32(Number.isFinite(n) ? n : 0);
      return `0x${hex}`;
    }
    case 'color':
      return normalizeColor(String(value), '#000000');
    case 'bool':
      return value ? 'true' : 'false';
    case 'bitwidth':
    case 'int': {
      const n = typeof value === 'number' ? value : Number(value);
      return String(Number.isFinite(n) ? Math.round(n) : 0);
    }
    default:
      return String(value ?? '');
  }
}

function hex32(value: number): string {
  return (value >>> 0).toString(16);
}

/** Convert one raw XML attribute string according to its AttrDef. */
export function parseAttrRaw(def: AttrDef, raw: string): AttrValue | undefined {
  switch (def.kind) {
    case 'direction':
      return isDirectionString(raw.trim()) ? raw.trim() : def.default;
    case 'iolabelloc': {
      const s = raw.trim();
      if (s === 'center' || s === 'east' || s === 'west' || s === 'north' || s === 'south') return s;
      return def.default;
    }
    case 'int': {
      const n = parseLogisimInt(raw);
      if (n === null) return def.default;
      let v = Math.round(n);
      if (def.min !== undefined) v = Math.max(def.min, v);
      if (def.max !== undefined) v = Math.min(def.max, v);
      return v;
    }
    case 'bitwidth': {
      const n = parseLogisimInt(raw);
      if (n === null) return def.default;
      const w = clampWidth(n);
      if (def.min !== undefined) return Math.max(def.min, w);
      if (def.max !== undefined) return Math.min(def.max, w);
      return w;
    }
    case 'bool': {
      const s = raw.trim().toLowerCase();
      return s === 'true' || s === '1';
    }
    case 'option': {
      const s = raw.trim();
      if (def.options && !def.options.some((o) => o.value === s)) return def.default;
      return s;
    }
    case 'font': {
      const s = raw.trim();
      return s || DEFAULT_FONT;
    }
    case 'color':
      return normalizeColor(raw, typeof def.default === 'string' ? def.default : '#000000');
    case 'hexint': {
      const n = parseLogisimInt(raw);
      if (n === null) return def.default;
      return n | 0;
    }
    case 'bitout': {
      const s = raw.trim();
      if (s === 'none') return 0;
      const n = parseLogisimInt(s);
      if (n === null) return def.default;
      return n + 1;
    }
    case 'multiline':
      return raw;
    case 'string':
    default:
      return raw;
  }
}

function serializeAttrValue(def: AttrDef, value: AttrValue): string {
  if (def.kind === 'color') {
    return normalizeColor(String(value), typeof def.default === 'string' ? def.default : '#000000');
  }
  if (def.kind === 'font') {
    const s = String(value ?? '').trim();
    return s || DEFAULT_FONT;
  }
  if (def.kind === 'bool') return value ? 'true' : 'false';
  if (def.kind === 'int' || def.kind === 'bitwidth' || def.kind === 'hexint') {
    const n = typeof value === 'number' ? value : Number(value);
    if (def.kind === 'hexint') return `0x${hex32(Number.isFinite(n) ? n : 0)}`;
    return String(Number.isFinite(n) ? Math.round(n) : 0);
  }
  if (def.kind === 'bitout') {
    const n = typeof value === 'number' ? Math.round(value) : Number(value);
    return !Number.isFinite(n) || n <= 0 ? 'none' : String(n - 1);
  }
  return String(value ?? '');
}

function attrIsDefault(def: AttrDef, value: AttrValue, defValue: AttrValue): boolean {
  const a = serializeAttrValue(def, value);
  const b = serializeAttrValue(def, defValue);
  if (a === b) return true;
  // numeric defaults may arrive as strings or numbers; compare numerically
  if (def.kind === 'int' || def.kind === 'bitwidth' || def.kind === 'hexint') {
    const na = Number(a);
    const nb = Number(b);
    return Number.isFinite(na) && Number.isFinite(nb) && na === nb;
  }
  return false;
}

function isDynamicBoolAttr(name: string): boolean {
  return /^negate\d+$/.test(name);
}

function parseComponentNode(
  node: XmlNode,
  warnings: Map<string, number>,
  libMap?: Map<number, number>,
): ComponentData | null {
  const libRaw = node.attrs.lib;
  const name = node.attrs.name;
  const locRaw = node.attrs.loc;
  if (!name || libRaw === undefined) return null;
  const fileLib = parseInt(libRaw, 10);
  if (!Number.isFinite(fileLib)) return null;
  // Library indices are file-local: resolve via the <lib desc=...> declarations.
  const lib = libMap?.get(fileLib) ?? fileLib;
  let def = lib >= 0 ? getCompDef(lib, name) : undefined;
  if (!def) {
    // Older files sometimes place a factory in a different declared library
    // (e.g. Pin inside #Base); fall back to a unique name match.
    const matches = allCompDefs().filter((d) => d.name === name);
    if (matches.length === 1) def = matches[0];
  }
  if (!def) {
    const key = `lib ${lib} "${name}"`;
    warnings.set(key, (warnings.get(key) ?? 0) + 1);
    return null;
  }
  const loc = parseLoc(locRaw ?? '');
  if (!loc) return null;

  const rawMap = new Map<string, string>();
  for (const aNode of childNodes(node, 'a')) {
    const a = readAttrNode(aNode);
    if (a) rawMap.set(a.name, a.raw);
  }

  const attrs: Record<string, AttrValue> = { ...def.defaults };
  for (const baseDef of def.baseAttrs) {
    if (!rawMap.has(baseDef.name)) continue;
    const parsed = parseAttrRaw(baseDef, rawMap.get(baseDef.name)!);
    if (parsed !== undefined) attrs[baseDef.name] = parsed;
  }
  // Gate input-count dynamic negation flags.
  if (def.gateAttrs) {
    const inputs = gateInputs(attrs);
    for (let i = 0; i < inputs; i++) {
      const key = `negate${i}`;
      if (!(key in attrs)) attrs[key] = false;
      if (rawMap.has(key)) {
        const s = rawMap.get(key)!.trim().toLowerCase();
        attrs[key] = s === 'true' || s === '1';
      }
    }
  }
  // Dynamic attributes beyond the base list (splitter bit routing, etc.).
  for (const dynDef of def.getAttrs(attrs)) {
    if (def.baseAttrs.some((b) => b.name === dynDef.name)) continue;
    if (dynDef.name.startsWith('negate')) continue;
    const raw = rawMap.get(dynDef.name);
    if (raw === undefined) continue;
    const parsed = parseAttrRaw(dynDef, raw);
    if (parsed !== undefined) attrs[dynDef.name] = parsed;
  }
  if (def.kind === 'splitter') {
    // Missing bit routes take the default distribution for the parsed
    // fanout/incoming (SplitterAttributes.configureDefaults on load).
    const fanout = Math.max(1, Math.min(32, Math.round(Number(attrs.fanout ?? 2)) || 2));
    const incoming = Math.max(1, Math.min(32, Math.round(Number(attrs.incoming ?? 2)) || 2));
    const dist = computeDistribution(fanout, incoming, 1);
    for (let i = 0; i < incoming; i++) {
      const key = `bit${i}`;
      if (!rawMap.has(key)) attrs[key] = dist[i];
      const v = attrs[key];
      const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : dist[i];
      attrs[key] = Math.max(0, Math.min(fanout, n));
    }
    for (let i = incoming; i < 32; i++) delete attrs[`bit${i}`];
  }
  // Any unexpected dynamic boolean attrs we already know about.
  for (const [k, raw] of rawMap) {
    if (isDynamicBoolAttr(k) && !(k in attrs)) {
      const s = raw.trim().toLowerCase();
      if (s === 'true' || s === '1') attrs[k] = true;
    }
  }

  return {
    id: newId('c'),
    lib: def.lib,
    name: lib === LIB_SUBCIRCUIT ? name : def.name,
    x: loc.x,
    y: loc.y,
    attrs,
  };
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

export function parseCirc(xmlText: string): CircLoadResult {
  const roots = parseXml(xmlText);
  let projectNode: XmlNode | undefined;
  for (const r of roots) {
    if (r.name === 'project') {
      projectNode = r;
      break;
    }
  }
  if (!projectNode) {
    for (const r of roots) {
      for (const c of r.children) {
        if (typeof c !== 'string' && c.name === 'project') {
          projectNode = c;
          break;
        }
      }
      if (projectNode) break;
    }
  }
  if (!projectNode) throw new Error('Not a Logisim project file (missing <project>)');

  const warnings = new Map<string, number>();
  const project: ProjectData = createEmptyProject('main');
  project.circuits = [];
  project.main = 'main';
  project.options = { ...DEFAULT_OPTIONS };

  // File-local library index -> our library index, from <lib> declarations.
  const libMap = new Map<number, number>();
  for (const child of childNodes(projectNode)) {
    if (child.name !== 'lib') continue;
    const idx = parseInt(child.attrs.name ?? '', 10);
    if (!Number.isFinite(idx)) continue;
    const desc = (child.attrs.desc ?? '').trim();
    const builtinIdx = (LIB_DESCS as readonly string[]).indexOf(desc);
    // Plain (non-#) descriptions are subcircuit libraries named by circuit.
    const isSubDesc =
      desc.length > 0 &&
      !desc.startsWith('#') &&
      !desc.includes(':') &&
      !desc.includes('/') &&
      !desc.includes('\\');
    libMap.set(idx, builtinIdx >= 0 ? builtinIdx : isSubDesc ? LIB_SUBCIRCUIT : -1);
  }

  for (const child of childNodes(projectNode)) {
    if (child.name === 'lib') continue;
    if (child.name === 'main') {
      const m = child.attrs.name?.trim();
      if (m) project.main = m;
      continue;
    }
    if (child.name === 'options') {
      for (const opt of childNodes(child, 'a')) {
        const a = readAttrNode(opt);
        if (a) project.options[a.name] = a.raw;
      }
      continue;
    }
    if (child.name === 'circuit') {
      const circuit = parseCircuitNode(child, warnings, libMap);
      if (circuit) project.circuits.push(circuit);
      continue;
    }
    // mappings / toolbar / future elements are safely ignored.
  }

  // Resolve subcircuit instance interfaces now that all circuits are known.
  for (const circuit of project.circuits) {
    for (const comp of circuit.comps) refreshSubcircuitComp(comp, project);
  }

  if (project.circuits.length === 0) {
    project.circuits.push({ name: project.main || 'main', wires: [], comps: [] });
  }
  if (!project.circuits.some((c) => c.name === project.main)) {
    project.main = project.circuits[0].name;
  }

  let skipped = 0;
  const warnList: string[] = [];
  for (const [key, count] of warnings) {
    skipped += count;
    warnList.push(`${count}× unsupported component ${key}`);
  }
  return { project: cloneProject(project), warnings: warnList, skipped };
}

// ---------------------------------------------------------------------------
// Circuit appearance (<appear>) parsing / generation
// ---------------------------------------------------------------------------

function xmlLines(node: XmlNode, depth: number): string[] {
  const ind = '  '.repeat(depth);
  const attrs = Object.entries(node.attrs)
    .map(([k, v]) => ` ${k}="${escAttr(v)}"`)
    .join('');
  const hasElement = node.children.some((c) => typeof c !== 'string');
  if (!hasElement) {
    const text = nodeText(node);
    if (!text) return [`${ind}<${node.name}${attrs}/>`];
    return [`${ind}<${node.name}${attrs}>${escText(text)}</${node.name}>`];
  }
  const lines = [`${ind}<${node.name}${attrs}>`];
  for (const c of node.children) {
    if (typeof c === 'string') {
      if (c.trim()) lines.push(`${'  '.repeat(depth + 1)}${escText(c.trim())}`);
    } else {
      lines.push(...xmlLines(c, depth + 1));
    }
  }
  lines.push(`${ind}</${node.name}>`);
  return lines;
}

function svgNum(node: XmlNode, key: string, fallback = 0): number {
  const n = Number(node.attrs[key]);
  return Number.isFinite(n) ? n : fallback;
}

/** Shift every coordinate pair in an SVG path `d` by (dx,dy). */
function shiftPathD(d: string, dx: number, dy: number): string {
  let parity = 0;
  return d.replace(/-?\d+(?:\.\d+)?/g, (m) => {
    const v = Number(m) + (parity++ % 2 === 0 ? dx : dy);
    return Number.isInteger(v) ? `${v}` : `${Math.round(v * 10) / 10}`;
  });
}

function parsePoints(text: string, ax: number, ay: number): [number, number][] {
  const nums = text.match(/-?\d+(?:\.\d+)?/g) ?? [];
  const pts: [number, number][] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    pts.push([Number(nums[i]) - ax, Number(nums[i + 1]) - ay]);
  }
  return pts;
}

/** Parse an <appear> element into an AppearanceSpec (anchor-relative). */
function appearanceSpecFromXml(node: XmlNode): AppearanceSpec | null {
  let ax = 100;
  let ay = 100;
  let facing: Direction = 'east';
  for (const el of childNodes(node)) {
    if (el.name === 'circ-origin') {
      ax = svgNum(el, 'x') + svgNum(el, 'width', 6) / 2;
      ay = svgNum(el, 'y') + svgNum(el, 'height', 6) / 2;
      facing = dirFromString(el.attrs.facing, 'east');
    }
  }
  const shapes: AppearanceSpec['shapes'] = [];
  for (const el of childNodes(node)) {
    const stroke = el.attrs.stroke;
    const fill = el.attrs.fill;
    const sw = el.attrs['stroke-width'] ? Number(el.attrs['stroke-width']) : undefined;
    switch (el.name) {
      case 'circ-origin':
        break;
      case 'circ-port':
        shapes.push({
          type: 'port',
          x: svgNum(el, 'x') + svgNum(el, 'width', 8) / 2 - ax,
          y: svgNum(el, 'y') + svgNum(el, 'height', 8) / 2 - ay,
          w: svgNum(el, 'width', 8),
          h: svgNum(el, 'height', 8),
          pinLoc: (el.attrs.pin ?? '').trim(),
        });
        break;
      case 'rect':
        shapes.push({
          type: 'rect', x: svgNum(el, 'x') - ax, y: svgNum(el, 'y') - ay,
          w: svgNum(el, 'width'), h: svgNum(el, 'height'), stroke, fill, sw,
        });
        break;
      case 'ellipse':
        shapes.push({
          type: 'oval', x: svgNum(el, 'x') - ax, y: svgNum(el, 'y') - ay,
          w: svgNum(el, 'width'), h: svgNum(el, 'height'), stroke, fill, sw,
        });
        break;
      case 'line':
        shapes.push({
          type: 'line', x: svgNum(el, 'x1') - ax, y: svgNum(el, 'y1') - ay, w: 0, h: 0,
          points: [
            [svgNum(el, 'x1') - ax, svgNum(el, 'y1') - ay],
            [svgNum(el, 'x2') - ax, svgNum(el, 'y2') - ay],
          ],
          stroke, fill, sw,
        });
        break;
      case 'polygon':
      case 'polyline':
        shapes.push({
          type: 'poly', x: 0, y: 0, w: 0, h: 0,
          points: parsePoints(el.attrs.points ?? '', ax, ay), stroke, fill, sw,
        });
        break;
      case 'path':
        shapes.push({
          type: 'path', x: 0, y: 0, w: 0, h: 0,
          d: shiftPathD(el.attrs.d ?? '', -ax, -ay), stroke, fill, sw,
        });
        break;
      case 'text':
        shapes.push({
          type: 'text', x: svgNum(el, 'x') - ax, y: svgNum(el, 'y') - ay, w: 0, h: 0,
          text: nodeText(el).trim(),
          fontSize: svgNum(el, 'font-size', 10) || 10,
          fontFamily: el.attrs['font-family'],
          textAnchor: el.attrs['text-anchor'] ?? 'start',
        });
        break;
      default:
        break;
    }
  }
  if (shapes.length === 0) return null;
  return { facing, shapes };
}

function fmtNum(n: number): string {
  return Number.isInteger(n) ? `${n}` : `${Math.round(n * 10) / 10}`;
}

/** Generate <appear> XML lines from a spec (anchor centered at 100,100). */
function appearanceSpecToXmlLines(spec: AppearanceSpec): string[] {
  const ind = '    ';
  const ind2 = '      ';
  const lines: string[] = [`${ind}<appear>`];
  lines.push(`${ind2}<circ-origin facing="${spec.facing}" height="6" width="6" x="97" y="97"/>`);
  const paintAttrs = (s: AppearanceSpec['shapes'][number]): string => {
    const parts: string[] = [];
    if (s.fill) parts.push(`fill="${escAttr(s.fill)}"`);
    if (s.stroke) parts.push(`stroke="${escAttr(s.stroke)}"`);
    if (s.sw) parts.push(`stroke-width="${fmtNum(s.sw)}"`);
    return parts.length ? ` ${parts.join(' ')}` : '';
  };
  for (const s of spec.shapes) {
    switch (s.type) {
      case 'rect':
        lines.push(`${ind2}<rect${paintAttrs(s)} height="${fmtNum(s.h)}" width="${fmtNum(s.w)}" x="${fmtNum(s.x + 100)}" y="${fmtNum(s.y + 100)}"/>`);
        break;
      case 'oval':
        lines.push(`${ind2}<ellipse${paintAttrs(s)} height="${fmtNum(s.h)}" width="${fmtNum(s.w)}" x="${fmtNum(s.x + 100)}" y="${fmtNum(s.y + 100)}"/>`);
        break;
      case 'line': {
        const p = s.points ?? [[s.x, s.y], [s.x + s.w, s.y + s.h]];
        lines.push(`${ind2}<line${paintAttrs(s)} x1="${fmtNum((p[0]?.[0] ?? 0) + 100)}" y1="${fmtNum((p[0]?.[1] ?? 0) + 100)}" x2="${fmtNum((p[1]?.[0] ?? 0) + 100)}" y2="${fmtNum((p[1]?.[1] ?? 0) + 100)}"/>`);
        break;
      }
      case 'poly': {
        const pts = (s.points ?? []).map(([x, y]) => `${fmtNum(x + 100)},${fmtNum(y + 100)}`).join(' ');
        lines.push(`${ind2}<polygon${paintAttrs(s)} points="${pts}"/>`);
        break;
      }
      case 'path':
        lines.push(`${ind2}<path d="${escAttr(shiftPathD(s.d ?? '', 100, 100))}"${paintAttrs(s)}/>`);
        break;
      case 'text':
        lines.push(
          `${ind2}<text${s.fontFamily ? ` font-family="${escAttr(s.fontFamily)}"` : ''} font-size="${fmtNum(s.fontSize ?? 10)}" text-anchor="${escAttr(s.textAnchor ?? 'start')}" x="${fmtNum(s.x + 100)}" y="${fmtNum(s.y + 100)}">${escText(s.text ?? '')}</text>`,
        );
        break;
      case 'port':
        lines.push(`${ind2}<circ-port height="8" pin="${escAttr(s.pinLoc ?? '')}" width="8" x="${fmtNum(s.x + 100 - 4)}" y="${fmtNum(s.y + 100 - 4)}"/>`);
        break;
    }
  }
  lines.push(`${ind}</appear>`);
  return lines;
}

function parseCircuitNode(
  node: XmlNode,
  warnings: Map<string, number>,
  libMap?: Map<number, number>,
): CircuitData | null {
  const name = node.attrs.name?.trim();
  if (!name) return null;
  const circuit: CircuitData = { name, wires: [], comps: [], attrs: {} };
  const wires: WireData[] = [];
  const comps: ComponentData[] = [];

  for (const child of childNodes(node)) {
    if (child.name === 'a') {
      const a = readAttrNode(child);
      if (a && a.name !== 'circuit') circuit.attrs![a.name] = a.raw;
      continue;
    }
    if (child.name === 'appear') {
      if (!circuit.attrs) circuit.attrs = {};
      circuit.attrs.__appearRaw = xmlLines(child, 2).join('\n');
      const spec = appearanceSpecFromXml(child);
      if (spec) circuit.attrs.__appearance = JSON.stringify(spec);
      continue;
    }
    if (child.name === 'wire') {
      const from = parseLoc(child.attrs.from ?? '');
      const to = parseLoc(child.attrs.to ?? '');
      if (!from || !to) continue;
      if (from.x === to.x && from.y === to.y) continue;
      // Normalize orientation to match Logisim's canonical wire storage.
      let x1 = from.x;
      let y1 = from.y;
      let x2 = to.x;
      let y2 = to.y;
      if (x1 === x2) {
        if (y1 > y2) [y1, y2] = [y2, y1];
      } else if (y1 === y2) {
        if (x1 > x2) [x1, x2] = [x2, x1];
      } else {
        // Diagonal wires cannot be represented in Logisim; skip them.
        continue;
      }
      wires.push({ id: newId('w'), x1, y1, x2, y2 });
      continue;
    }
    if (child.name === 'comp') {
      const comp = parseComponentNode(child, warnings, libMap);
      if (comp) comps.push(comp);
      continue;
    }
  }

  circuit.attrs = circuit.attrs && Object.keys(circuit.attrs).length > 0 ? circuit.attrs : undefined;
  // Normalize wires around all supported component ports and junctions.
  circuit.wires = normalizeWires({ name, wires, comps });
  circuit.comps = comps;
  // Drop an empty attrs map to keep shapes tidy.
  if (circuit.attrs && Object.keys(circuit.attrs).length === 0) circuit.attrs = undefined;
  return circuit;
}

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------

function escAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatAttrElement(indent: string, name: string, value: string): string {
  if (value.includes('\n')) {
    return `${indent}<a name="${escAttr(name)}">${escText(value)}</a>`;
  }
  return `${indent}<a name="${escAttr(name)}" val="${escAttr(value)}"/>`;
}

function componentAttrElements(comp: ComponentData): { name: string; value: string }[] {
  const def = getCompDefOf(comp);
  if (!def) return [];
  const out: { name: string; value: string }[] = [];
  const seen = new Set<string>();
  const attrDefs = def.getAttrs(comp.attrs);
  for (const ad of attrDefs) {
    seen.add(ad.name);
    const rawVal = comp.attrs[ad.name];
    const value: AttrValue = rawVal !== undefined ? rawVal : ad.default;
    const defVal: AttrValue = def.defaults[ad.name] !== undefined ? def.defaults[ad.name] : ad.default;
    if (attrIsDefault(ad, value, defVal)) continue;
    out.push({ name: ad.name, value: serializeAttrValue(ad, value) });
  }
  // Preserve any extra non-default attributes present on the component (e.g.
  // negate flags beyond the current input count should not normally exist).
  for (const [name, value] of Object.entries(comp.attrs)) {
    if (seen.has(name)) continue;
    if (isDynamicBoolAttr(name)) {
      const defVal = def.defaults[name] ?? false;
      if (value === defVal) continue;
      out.push({ name, value: value ? 'true' : 'false' });
    }
  }
  return out;
}

function emitCircuit(out: string[], circuit: CircuitData, subLibIndex: Map<string, number>): void {
  out.push(`  <circuit name="${escAttr(circuit.name)}">`);
  // Circuit-level attributes, matching Logisim's Circuit.save set.
  const attrs: Record<string, string> = {};
  if (circuit.attrs) {
    for (const [k, v] of Object.entries(circuit.attrs)) {
      attrs[k] = typeof v === 'string' ? v : String(v);
    }
  }
  out.push(formatAttrElement('    ', 'circuit', circuit.name));
  out.push(formatAttrElement('    ', 'clabel', attrs.clabel ?? ''));
  out.push(formatAttrElement('    ', 'clabelup', attrs.clabelup ?? 'east'));
  out.push(formatAttrElement('    ', 'clabelfont', attrs.clabelfont ?? DEFAULT_FONT));
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'circuit' || k === 'clabel' || k === 'clabelup' || k === 'clabelfont') continue;
    if (k === '__appearance' || k === '__appearRaw') continue;
    out.push(formatAttrElement('    ', k, v));
  }
  // Circuit appearance: generated from the custom spec when edited, otherwise
  // the original <appear> XML is preserved verbatim.
  const appearSpec = parseAppearanceSpec(attrs.__appearance);
  if (appearSpec && appearSpec.shapes.length > 0) {
    out.push(...appearanceSpecToXmlLines(appearSpec));
  } else if (typeof attrs.__appearRaw === 'string' && attrs.__appearRaw) {
    out.push(...attrs.__appearRaw.split('\n'));
  }

  // Wires are normalized so files open cleanly in real Logisim as well.
  const comps = circuit.comps;
  let wires: WireData[];
  try {
    wires = normalizeWires({ name: circuit.name, wires: circuit.wires, comps });
  } catch {
    wires = circuit.wires;
  }
  for (const w of wires) {
    out.push(`    <wire from="${formatLoc(w.x1, w.y1)}" to="${formatLoc(w.x2, w.y2)}"/>`);
  }

  for (const comp of comps) {
    const attrEls = componentAttrElements(comp);
    const fileLib = comp.lib === LIB_SUBCIRCUIT ? (subLibIndex.get(comp.name) ?? LIB_SUBCIRCUIT) : comp.lib;
    const open = `    <comp lib="${fileLib}" loc="${formatLoc(comp.x, comp.y)}" name="${escAttr(comp.name)}"`;
    if (attrEls.length === 0) {
      out.push(`${open}/>`);
    } else {
      out.push(`${open}>`);
      for (const a of attrEls) out.push(formatAttrElement('      ', a.name, a.value));
      out.push('    </comp>');
    }
  }
  out.push('  </circuit>');
}

/** Serialize a project as a Logisim 2.7.2 compatible .circ document. */
export function serializeCirc(project: ProjectData): string {
  const out: string[] = [];
  out.push('<?xml version="1.0" encoding="UTF-8" standalone="no"?>');
  out.push(`<project source="${SOURCE_VERSION}" version="1.0">`);
  out.push('This file is intended to be loaded by Logisim (http://www.cburch.com/logisim/).');
  for (let i = 0; i < LIB_DESCS.length; i++) {
    out.push(`  <lib desc="${escAttr(LIB_DESCS[i])}" name="${i}"/>`);
  }
  // Subcircuit libraries actually referenced by instances, in first-use order.
  const subLibIndex = new Map<string, number>();
  for (const circuit of project.circuits) {
    for (const comp of circuit.comps) {
      if (comp.lib === LIB_SUBCIRCUIT && !subLibIndex.has(comp.name)) {
        subLibIndex.set(comp.name, LIB_SUBCIRCUIT + subLibIndex.size);
      }
    }
  }
  for (const [name, idx] of subLibIndex) {
    out.push(`  <lib desc="${escAttr(name)}" name="${idx}"/>`);
  }
  out.push(`  <main name="${escAttr(project.main)}"/>`);

  out.push('  <options>');
  const optionOrder: string[] = [];
  for (const k of Object.keys(DEFAULT_OPTIONS)) optionOrder.push(k);
  for (const k of Object.keys(project.options)) if (!optionOrder.includes(k)) optionOrder.push(k);
  for (const k of optionOrder) {
    const v = project.options[k] ?? DEFAULT_OPTIONS[k] ?? '';
    out.push(formatAttrElement('    ', k, v));
  }
  out.push('  </options>');

  out.push('  <mappings>');
  out.push('    <tool lib="6" map="Button2" name="Menu Tool"/>');
  out.push('    <tool lib="6" map="Button3" name="Menu Tool"/>');
  out.push('    <tool lib="6" map="Ctrl Button1" name="Menu Tool"/>');
  out.push('  </mappings>');

  out.push('  <toolbar>');
  out.push('    <tool lib="6" name="Poke Tool"/>');
  out.push('    <tool lib="6" name="Edit Tool"/>');
  out.push('    <tool lib="6" name="Text Tool">');
  out.push('      <a name="text" val=""/>');
  out.push('      <a name="font" val="SansSerif plain 12"/>');
  out.push('      <a name="halign" val="center"/>');
  out.push('      <a name="valign" val="base"/>');
  out.push('    </tool>');
  out.push('    <sep/>');
  out.push('    <tool lib="0" name="Pin">');
  out.push('      <a name="tristate" val="false"/>');
  out.push('    </tool>');
  out.push('    <tool lib="0" name="Pin">');
  out.push('      <a name="facing" val="west"/>');
  out.push('      <a name="output" val="true"/>');
  out.push('      <a name="labelloc" val="east"/>');
  out.push('    </tool>');
  out.push('    <tool lib="1" name="NOT Gate"/>');
  out.push('    <tool lib="1" name="AND Gate"/>');
  out.push('    <tool lib="1" name="OR Gate"/>');
  out.push('  </toolbar>');

  for (const circuit of project.circuits) emitCircuit(out, circuit, subLibIndex);
  out.push('</project>');
  out.push('');
  return out.join('\n');
}

// Re-export small helpers that tests/UI may find handy.
export { allCompDefs, attrStr, constantValue, dirFromString, getCompDef, intToBits, locKey, maskForWidth, parseColor };

/** Ensure parsed project has unique circuit names (used when creating from file). */
export function validateProject(project: ProjectData): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  if (project.circuits.length === 0) problems.push('Project has no circuits');
  for (const c of project.circuits) {
    if (names.has(c.name)) problems.push(`Duplicate circuit name: ${c.name}`);
    names.add(c.name);
  }
  if (!names.has(project.main)) problems.push(`Main circuit "${project.main}" not found`);
  return problems;
}

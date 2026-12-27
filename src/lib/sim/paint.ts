// Canvas 2D circuit painter for MahdiLogisim (Milestone 1).
//
// Faithful port of Logisim 2.7.2's ComponentDrawContext / InstancePainter
// drawing semantics for the M1 component set: wires, junction dots, width
// incompatibility markers and all supported wiring / gates / I/O components.
// All coordinates are circuit coordinates; the caller sets up the world
// transform (zoom / pan / device pixel ratio) before calling paintCircuit.

import {
  BLACK,
  GRAY,
  NIL_COLOR,
  UNKNOWN_COLOR,
  WIDTH_ERROR_COLOR,
  WHITE,
  Value,
  cssColor,
  type Rgb,
} from './value';
import {
  DEFAULT_FONT,
  boundsContains,
  colorCssOf,
  darken,
  dirDegrees,
  dirRadians,
  averageGray,
  parseColor,
  rgbaCss,
  rotateBounds,
  translateDir,
  type AttrValue,
  type Bounds,
  type ComponentData,
  type Direction,
  type WireData,
} from './model';
import {
  H_CENTER,
  H_LEFT,
  H_RIGHT,
  V_BASELINE,
  V_BOTTOM,
  V_CENTER,
  V_CENTER_OVERALL,
  V_TOP,
  attrBool,
  attrNum,
  attrStr,
  constantBounds,
  facingOf,
  gateBounds,
  gateInputOffset,
  gateInputs,
  gateSizeOf,
  getCompDefOf,
  ledBounds,
  notGateSize,
  probeBoundsForLen,
  probeRadix,
  pullResistorBounds,
  pullResistorValue,
  widthOf,
  type CompDef,
  type GateMeta,
  type LabelLayout,
  type LayoutHint,
  type PortDef,
} from './library';
import {
  compMemory,
  type CompTopo,
  type SimMemory,
  type Topology,
} from './engine';

type Ctx = CanvasRenderingContext2D;

export interface PaintEnv {
  topo: Topology;
  values: Value[];
  memory: SimMemory;
  showState: boolean;
  selComps?: ReadonlySet<string>;
  selWires?: ReadonlySet<string>;
  /** components being dragged: drawn as ghosts at the target location */
  ghostMoves?: ReadonlyMap<string, { x: number; y: number }>;
  hiddenWires?: ReadonlySet<number>;
}

const GHOST_CSS = cssColor(GRAY);
const DEFAULT_FONT_CSS = '12px "SansSerif", Arial, sans-serif';

// ---------------------------------------------------------------------------
// Text helpers (emulating GraphicsUtil.drawText)
// ---------------------------------------------------------------------------

const fontCssCache = new Map<string, string>();
function cssForFont(font: string): string {
  let s = fontCssCache.get(font);
  if (!s) {
    s = fontCssFromStandard(font);
    fontCssCache.set(font, s);
  }
  return s;
}

function fontCssFromStandard(font: string): string {
  const m = /^\s*(.+?)\s+(plain|italic|bold|bolditalic)\s+(\d+(?:\.\d+)?)\s*$/i.exec(font);
  if (!m) return DEFAULT_FONT_CSS;
  const family = m[1];
  const style = m[2].toLowerCase();
  const size = Math.max(1, parseFloat(m[3]));
  const stack = /sansserif|dialog/i.test(family)
    ? 'Arial, "Segoe UI", Helvetica, sans-serif'
    : /serif/i.test(family)
      ? '"Times New Roman", Times, Georgia, serif'
      : /mono|courier/i.test(family)
        ? '"Courier New", Consolas, monospace'
        : `"${family.replace(/"/g, '')}", sans-serif`;
  const italic = style === 'italic' || style === 'bolditalic' ? 'italic ' : '';
  const bold = style === 'bold' || style === 'bolditalic' ? 'bold ' : '';
  return `${italic}${bold}${size}px ${stack}`;
}

interface FontMetrics {
  asc: number;
  desc: number;
}
const metricsCache = new Map<string, FontMetrics>();

function metricsOf(ctx: Ctx, cssFont: string): FontMetrics {
  let m = metricsCache.get(cssFont);
  if (!m) {
    const prev = ctx.font;
    ctx.font = cssFont;
    const tm = ctx.measureText('Mg');
    const anyTm = tm as TextMetrics & { fontBoundingBoxAscent?: number; fontBoundingBoxDescent?: number };
    const fa = anyTm.fontBoundingBoxAscent;
    const fd = anyTm.fontBoundingBoxDescent;
    if (typeof fa === 'number' && typeof fd === 'number' && Number.isFinite(fa) && Number.isFinite(fd) && fa > 0) {
      m = { asc: Math.round(fa), desc: Math.round(fd) };
    } else {
      m = {
        asc: Math.round(tm.actualBoundingBoxAscent > 0 ? tm.actualBoundingBoxAscent : 10),
        desc: Math.round(tm.actualBoundingBoxDescent > 0 ? tm.actualBoundingBoxDescent : 3),
      };
    }
    ctx.font = prev;
    metricsCache.set(cssFont, m);
  }
  return m;
}

function drawTextRaw(
  ctx: Ctx,
  text: string,
  x: number,
  y: number,
  halign: number,
  valign: number,
  font: string,
  colorCss: string,
): void {
  if (!text) return;
  const fontCssStr = cssForFont(font);
  ctx.font = fontCssStr;
  const fm = metricsOf(ctx, fontCssStr);
  const tw = Math.round(ctx.measureText(text).width);
  let bx = x;
  if (halign === H_CENTER) bx = x - Math.trunc(tw / 2);
  else if (halign === H_RIGHT) bx = x - tw;
  let by: number;
  switch (valign) {
    case V_TOP:
      by = y + fm.asc;
      break;
    case V_CENTER:
      by = y + fm.asc - Math.trunc(fm.asc / 2);
      break;
    case V_CENTER_OVERALL:
      by = y + fm.asc - Math.trunc((fm.asc + fm.desc) / 2);
      break;
    case V_BOTTOM:
      by = y - fm.desc;
      break;
    case V_BASELINE:
    default:
      by = y;
      break;
  }
  ctx.fillStyle = colorCss;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, bx, by);
}

function drawCenteredText(
  ctx: Ctx,
  text: string,
  x: number,
  y: number,
  font = DEFAULT_FONT,
  colorCss = '#000',
): void {
  drawTextRaw(ctx, text, x, y, H_CENTER, V_CENTER, font, colorCss);
}

function drawLabelLayout(ctx: Ctx, lay: LabelLayout): void {
  drawTextRaw(ctx, lay.text, lay.x, lay.y, lay.halign, lay.valign, lay.font, colorCssOf(lay.color, '#000000'));
}

// ---------------------------------------------------------------------------
// Primitive shape helpers
// ---------------------------------------------------------------------------

function fillOval(ctx: Ctx, x: number, y: number, w: number, h: number): void {
  ctx.beginPath();
  ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
  ctx.fill();
}

function strokeOval(ctx: Ctx, x: number, y: number, w: number, h: number): void {
  ctx.beginPath();
  ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
  ctx.stroke();
}

function fillCircle(ctx: Ctx, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
}

function roundRectPath(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function strokeRoundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.stroke();
}

function strokePolyline(ctx: Ctx, pts: number[][]): void {
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
}

function closedPolygonPath(ctx: Ctx, xs: number[], ys: number[]): void {
  ctx.beginPath();
  ctx.moveTo(xs[0], ys[0]);
  for (let i = 1; i < xs.length; i++) ctx.lineTo(xs[i], ys[i]);
  ctx.closePath();
}

function fillPolygon(ctx: Ctx, xs: number[], ys: number[]): void {
  closedPolygonPath(ctx, xs, ys);
  ctx.fill();
}

function strokePolygon(ctx: Ctx, xs: number[], ys: number[]): void {
  closedPolygonPath(ctx, xs, ys);
  ctx.stroke();
}

function drawLine(ctx: Ctx, x1: number, y1: number, x2: number, y2: number): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

/** GraphicsUtil.drawCenteredArc (Java: 0° at 3 o'clock, positive = CCW visually). */
function drawCenteredArc(ctx: Ctx, cx: number, cy: number, r: number, startDeg: number, distDeg: number): void {
  const a0 = (-startDeg * Math.PI) / 180;
  const a1 = (-(startDeg + distDeg) * Math.PI) / 180;
  ctx.beginPath();
  ctx.arc(cx, cy, r, a0, a1, distDeg > 0);
  ctx.stroke();
}

/** ComponentDrawContext.drawDongle (in current color). */
function drawDongle(ctx: Ctx, x: number, y: number, colorCss?: string): void {
  if (colorCss) ctx.strokeStyle = colorCss;
  ctx.lineWidth = 2;
  strokeOval(ctx, x - 4, y - 4, 9, 9);
}

function attrRgba(attrs: Record<string, AttrValue>, name: string, fallback: string) {
  return parseColor(attrs[name], fallback);
}

// ---------------------------------------------------------------------------
// Layout hints and world bounds helpers
// ---------------------------------------------------------------------------

export function layoutHintFor(comp: ComponentData, memory: SimMemory): LayoutHint | undefined {
  const def = getCompDefOf(comp);
  if (!def || def.kind !== 'probe') return undefined;
  const cur = compMemory(memory, comp.id)?.curValue;
  return { width: Math.max(1, cur?.width ?? 1) };
}

export function componentOffsetBounds(comp: ComponentData, memory: SimMemory): Bounds | null {
  const def = getCompDefOf(comp);
  if (!def) return null;
  try {
    return def.bounds(comp.attrs, layoutHintFor(comp, memory));
  } catch {
    return null;
  }
}

/** Component bounds in world (circuit) coordinates. */
export function componentBounds(comp: ComponentData, memory: SimMemory): Bounds | null {
  const b = componentOffsetBounds(comp, memory);
  if (!b) return null;
  return { x: comp.x + b.x, y: comp.y + b.y, w: b.w, h: b.h };
}

/** World coordinates of a component's ports. */
export function componentPortLocations(comp: ComponentData): { x: number; y: number }[] {
  const def = getCompDefOf(comp);
  if (!def) return [];
  try {
    return def.ports(comp.attrs).map((p) => ({ x: comp.x + p.dx, y: comp.y + p.dy }));
  } catch {
    return [];
  }
}

/** Whether a world point is inside the component's offset bounds. */
export function componentContains(comp: ComponentData, memory: SimMemory, x: number, y: number): boolean {
  const b = componentOffsetBounds(comp, memory);
  if (!b) return false;
  return boundsContains(b, x - comp.x, y - comp.y);
}

// ---------------------------------------------------------------------------
// Input line length computation for shaped OR/NOR/XOR/XNOR (PainterShaped)
// ---------------------------------------------------------------------------

interface Quad {
  x0: number;
  y0: number;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
}

function shieldBaseQuad(width: number): Quad {
  if (width < 40) return { x0: -30, y0: -15, cx: -22, cy: 0, x1: -30, y1: 15 };
  if (width < 60) return { x0: -50, y0: -25, cx: -37, cy: 0, x1: -50, y1: 25 };
  return { x0: -70, y0: -35, cx: -50, cy: 0, x1: -70, y1: 35 };
}

function shieldQuads(width: number, height: number): Quad[] {
  const base = shieldBaseQuad(width);
  if (height <= width) return [base];
  const wingHeight = Math.trunc((height - width) / 2);
  const dx = Math.min(20, Math.trunc(wingHeight / 4));
  return [
    {
      x0: -width,
      y0: Math.trunc(-height / 2),
      cx: -width + dx,
      cy: Math.trunc(-(width + height) / 4),
      x1: -width,
      y1: Math.trunc(-width / 2),
    },
    {
      x0: base.x0,
      y0: base.y0,
      cx: base.cx,
      cy: base.cy,
      x1: base.x1,
      y1: base.y1,
    },
    {
      x0: base.x1,
      y0: base.y1,
      cx: -width + dx,
      cy: Math.trunc((width + height) / 4),
      x1: -width,
      y1: Math.trunc(height / 2),
    },
  ];
}

function strokeShield(ctx: Ctx, xlate: number, width: number, height: number): void {
  ctx.lineWidth = 2;
  ctx.save();
  ctx.translate(xlate, 0);
  const quads = shieldQuads(width, height);
  ctx.beginPath();
  ctx.moveTo(quads[0].x0, quads[0].y0);
  for (const q of quads) ctx.quadraticCurveTo(q.cx, q.cy, q.x1, q.y1);
  ctx.stroke();
  ctx.restore();
}

function flattenShield(width: number, height: number, steps = 128): number[][] {
  const quads = shieldQuads(width, height);
  const pts: number[][] = [];
  for (const q of quads) {
    for (let i = 0; i <= steps; i++) {
      if (pts.length > 0 && i === 0) continue;
      const t = i / steps;
      const mt = 1 - t;
      const x = mt * mt * q.x0 + 2 * mt * t * q.cx + t * t * q.x1;
      const y = mt * mt * q.y0 + 2 * mt * t * q.cy + t * t * q.y1;
      pts.push([x, y]);
    }
  }
  return pts;
}

function pointInPolygon(x: number, y: number, pts: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const yi = pts[i][1];
    const xj = pts[j][0];
    const yj = pts[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const OR_CANON_META: GateMeta = { type: 'or', bonusWidth: 0, negateOutput: false, paintInputLines: true };
const inputLenCache = new Map<string, number[]>();

function inputLineLengths(attrs: Record<string, AttrValue>): number[] {
  const inputs = gateInputs(attrs);
  const size = gateSizeOf(attrs);
  let negMask = 0;
  for (let i = 0; i < inputs; i++) if (attrBool(attrs, `negate${i}`, false)) negMask |= 1 << i;
  const key = `${inputs}:${size}:${negMask}`;
  const cached = inputLenCache.get(key);
  if (cached) return cached;

  const eastAttrs: Record<string, AttrValue> = { ...attrs, facing: 'east' };
  const loc0 = gateInputOffset(eastAttrs, OR_CANON_META, 0);
  const locn = gateInputOffset(eastAttrs, OR_CANON_META, inputs - 1);
  let totalHeight = 10 + Math.abs(loc0.x - locn.x) + Math.abs(loc0.y - locn.y);
  const width = size;
  if (totalHeight < width) totalHeight = width;
  const poly = flattenShield(width, totalHeight);

  const lengths: number[] = new Array(inputs);
  for (let i = 0; i < inputs; i++) {
    const loc = gateInputOffset(eastAttrs, OR_CANON_META, i);
    let px = loc.x + 1;
    const py = loc.y;
    let iters = 0;
    while (iters < 15 && pointInPolygon(px, py, poly)) {
      iters++;
      px += 1;
    }
    if (iters >= 15) iters = 0;
    lengths[i] = iters;
  }
  inputLenCache.set(key, lengths);
  return lengths;
}

// ---------------------------------------------------------------------------
// Port dots (ComponentDrawContext.drawPins)
// ---------------------------------------------------------------------------

function portValue(ct: CompTopo, env: PaintEnv, index: number): Value {
  const p = ct.ports[index];
  if (!p) return Value.UNKNOWN;
  return env.values[p.net] ?? Value.NIL;
}

function drawPortDots(ctx: Ctx, ct: CompTopo, env: PaintEnv): void {
  for (const p of ct.ports) {
    const v = env.values[p.net] ?? Value.NIL;
    ctx.fillStyle = cssColor(env.showState ? v.getColor() : BLACK);
    fillCircle(ctx, p.dx, p.dy, 2);
  }
}

// ---------------------------------------------------------------------------
// Pin / Probe / Clock / Constant / Power / Ground / PullResistor / LED / Button
// ---------------------------------------------------------------------------

function pinLabelLayout(comp: ComponentData, bds: Bounds): LabelLayout | null {
  const attrs = comp.attrs;
  const text = attrStr(attrs, 'label', '');
  if (!text) return null;
  const facing = facingOf(attrs);
  const labelLoc = (() => {
    const s = attrStr(attrs, 'labelloc', 'west');
    return s === 'east' || s === 'west' || s === 'north' || s === 'south' ? (s as Direction) : 'west';
  })();
  let x: number;
  let y: number;
  let halign: number;
  let valign: number;
  if (labelLoc === 'north') {
    halign = H_CENTER;
    valign = V_BOTTOM;
    x = bds.x + Math.trunc(bds.w / 2);
    y = bds.y - 2;
    if (facing === labelLoc) {
      halign = H_LEFT;
      x += 2;
    }
  } else if (labelLoc === 'south') {
    halign = H_CENTER;
    valign = V_TOP;
    x = bds.x + Math.trunc(bds.w / 2);
    y = bds.y + bds.h + 2;
    if (facing === labelLoc) {
      halign = H_LEFT;
      x += 2;
    }
  } else if (labelLoc === 'east') {
    halign = H_LEFT;
    valign = V_CENTER;
    x = bds.x + bds.w + 2;
    y = bds.y + Math.trunc(bds.h / 2);
    if (facing === labelLoc) {
      valign = V_BOTTOM;
      y -= 2;
    }
  } else {
    halign = H_RIGHT;
    valign = V_CENTER;
    x = bds.x - 2;
    y = bds.y + Math.trunc(bds.h / 2);
    if (facing === labelLoc) {
      valign = V_BOTTOM;
      y -= 2;
    }
  }
  return {
    text,
    x,
    y,
    halign,
    valign,
    font: attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT,
    color: '#000000',
  };
}

function paintProbeValue(ctx: Ctx, bds: Bounds, value: Value, radix: string): void {
  if (radix === '2') {
    const wid = value.width;
    if (wid === 0) {
      const cx = bds.x + Math.trunc(bds.w / 2);
      const cy = bds.y + Math.trunc(bds.h / 2);
      ctx.lineWidth = 2;
      drawLine(ctx, cx - 4, cy, cx + 4, cy);
      return;
    }
    let x0 = bds.x + bds.w - 5;
    const compWidth = wid * 10;
    if (compWidth < bds.w - 3) x0 = bds.x + Math.trunc((bds.w + compWidth) / 2) - 5;
    let cx = x0;
    let cy = bds.y + bds.h - 12;
    let cur = 0;
    for (let k = 0; k < wid; k++) {
      drawCenteredText(ctx, value.get(k).toDisplayString(), cx, cy);
      cur++;
      if (cur === 8) {
        cur = 0;
        cx = x0;
        cy -= 20;
      } else {
        cx -= 10;
      }
    }
  } else {
    let text: string;
    switch (radix) {
      case '8':
        text = value.toOctalString();
        break;
      case '16':
        text = value.toHexString();
        break;
      case '10signed':
        text = value.toDecimalString(true);
        break;
      case '10unsigned':
        text = value.toDecimalString(false);
        break;
      default:
        text = value.toDisplayString();
        break;
    }
    drawCenteredText(ctx, text, bds.x + Math.trunc(bds.w / 2), bds.y + Math.trunc(bds.h / 2));
  }
}

function paintPin(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const width = widthOf(attrs);
  const output = attrBool(attrs, 'output', false);
  const bds = probeBoundsForLen(facingOf(attrs), width);
  ctx.strokeStyle = ghost ? ghostColor : '#000';
  ctx.fillStyle = ghost ? ghostColor : '#000';
  ctx.lineWidth = 2;
  if (ghost) {
    if (output) {
      if (width === 1) strokeOval(ctx, bds.x + 1, bds.y + 1, bds.w - 1, bds.h - 1);
      else strokeRoundRect(ctx, bds.x + 1, bds.y + 1, bds.w - 1, bds.h - 1, 3);
    } else {
      ctx.strokeRect(bds.x + 1, bds.y + 1, bds.w - 1, bds.h - 1);
    }
    return;
  }
  if (output) {
    if (width === 1) strokeOval(ctx, bds.x + 1, bds.y + 1, bds.w - 1, bds.h - 1);
    else strokeRoundRect(ctx, bds.x + 1, bds.y + 1, bds.w - 1, bds.h - 1, 3);
  } else {
    ctx.strokeRect(bds.x + 1, bds.y + 1, bds.w - 1, bds.h - 1);
  }
  const lab = pinLabelLayout(comp, bds);
  if (lab) drawLabelLayout(ctx, lab);

  if (!env.showState) {
    drawCenteredText(ctx, `x${width}`, bds.x + Math.trunc(bds.w / 2), bds.y + Math.trunc(bds.h / 2), DEFAULT_FONT, '#000');
  } else {
    const m = compMemory(env.memory, comp.id);
    const tristate = attrBool(attrs, 'tristate', true);
    const initial = Value.repeat(tristate ? Value.UNKNOWN : Value.FALSE, width);
    const intended = m?.intended ?? initial;
    const found = m?.found ?? intended;
    ctx.fillStyle = '#000';
    if (width <= 1) {
      ctx.fillStyle = cssColor(found.getColor());
      fillOval(ctx, bds.x + 4, bds.y + 4, 13, 13);
      if (width === 1) {
        drawCenteredText(ctx, intended.toDisplayString(), bds.x + 11, bds.y + 9, DEFAULT_FONT, '#ffffff');
      }
    } else {
      paintProbeValue(ctx, bds, intended, '2');
    }
  }
  drawPortDots(ctx, ct, env);
}

function paintProbe(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const cur = compMemory(env.memory, comp.id)?.curValue ?? Value.NIL;
  const hintWidth = Math.max(1, cur.width);
  const bds = probeBoundsForLen(facingOf(attrs), hintWidth === 1 ? 1 : probeRadixLen(attrs, hintWidth));

  if (ghost) {
    ctx.strokeStyle = ghostColor;
    ctx.lineWidth = 1;
    strokeOval(ctx, bds.x + 1, bds.y + 1, bds.w - 1, bds.h - 1);
    return;
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(bds.x + 5, bds.y + 5, bds.w - 10, bds.h - 10);
  ctx.strokeStyle = cssColor(GRAY);
  ctx.lineWidth = 1;
  if (cur.width <= 1) strokeOval(ctx, bds.x + 1, bds.y + 1, bds.w - 2, bds.h - 2);
  else strokeRoundRect(ctx, bds.x + 1, bds.y + 1, bds.w - 2, bds.h - 2, 3);

  const lab = probeLabelLayoutLocal(comp, bds);
  if (lab) {
    ctx.fillStyle = '#000';
    drawLabelLayout(ctx, lab);
  }

  ctx.fillStyle = '#000';
  if (!env.showState) {
    if (cur.width > 0) {
      drawCenteredText(ctx, `x${cur.width}`, bds.x + Math.trunc(bds.w / 2), bds.y + Math.trunc(bds.h / 2), DEFAULT_FONT, '#000');
    }
  } else {
    paintProbeValue(ctx, bds, cur, probeRadix(attrs));
  }
  drawPortDots(ctx, ct, env);
}

function probeRadixLen(attrs: Record<string, AttrValue>, width: number): number {
  const radix = probeRadix(attrs);
  if (radix === '2') return width;
  if (radix === '8') return Math.max(1, Math.trunc((width + 2) / 3));
  if (radix === '16') return Math.max(1, Math.trunc((width + 3) / 4));
  if (radix === '10signed') {
    if (width >= 2 && width <= 4) return 2;
    if (width >= 5 && width <= 7) return 3;
    if (width >= 8 && width <= 10) return 4;
    if (width >= 11 && width <= 14) return 5;
    if (width >= 15 && width <= 17) return 6;
    if (width >= 18 && width <= 20) return 7;
    if (width >= 21 && width <= 24) return 8;
    if (width >= 25 && width <= 27) return 9;
    if (width >= 28 && width <= 30) return 10;
    if (width >= 31 && width <= 32) return 11;
    return 1;
  }
  if (width >= 4 && width <= 6) return 2;
  if (width >= 7 && width <= 9) return 3;
  if (width >= 10 && width <= 13) return 4;
  if (width >= 14 && width <= 16) return 5;
  if (width >= 17 && width <= 19) return 6;
  if (width >= 20 && width <= 23) return 7;
  if (width >= 24 && width <= 26) return 8;
  if (width >= 27 && width <= 29) return 9;
  if (width >= 30 && width <= 32) return 10;
  return 1;
}

function probeLabelLayoutLocal(comp: ComponentData, bds: Bounds): LabelLayout | null {
  const attrs = comp.attrs;
  const text = attrStr(attrs, 'label', '');
  if (!text) return null;
  const facing = facingOf(attrs);
  const ls = attrStr(attrs, 'labelloc', 'west');
  const labelLoc: Direction = ls === 'east' || ls === 'south' || ls === 'north' ? ls : 'west';
  let x: number;
  let y: number;
  let halign: number;
  let valign: number;
  if (labelLoc === 'north') {
    halign = H_CENTER;
    valign = V_BOTTOM;
    x = bds.x + Math.trunc(bds.w / 2);
    y = bds.y - 2;
    if (facing === labelLoc) {
      halign = H_LEFT;
      x += 2;
    }
  } else if (labelLoc === 'south') {
    halign = H_CENTER;
    valign = V_TOP;
    x = bds.x + Math.trunc(bds.w / 2);
    y = bds.y + bds.h + 2;
    if (facing === labelLoc) {
      halign = H_LEFT;
      x += 2;
    }
  } else if (labelLoc === 'east') {
    halign = H_LEFT;
    valign = V_CENTER;
    x = bds.x + bds.w + 2;
    y = bds.y + Math.trunc(bds.h / 2);
    if (facing === labelLoc) {
      valign = V_BOTTOM;
      y -= 2;
    }
  } else {
    halign = H_RIGHT;
    valign = V_CENTER;
    x = bds.x - 2;
    y = bds.y + Math.trunc(bds.h / 2);
    if (facing === labelLoc) {
      valign = V_BOTTOM;
      y -= 2;
    }
  }
  return {
    text,
    x,
    y,
    halign,
    valign,
    font: attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT,
    color: '#000000',
  };
}

function paintClock(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const bds = probeBoundsForLen(facingOf(attrs), 1);
  if (ghost) {
    ctx.strokeStyle = ghostColor;
    ctx.lineWidth = 2;
    ctx.strokeRect(bds.x, bds.y, bds.w, bds.h);
    return;
  }
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 2;
  ctx.strokeRect(bds.x, bds.y, bds.w, bds.h);
  const lab = probeLabelLayoutLocal(comp, bds);
  if (lab) {
    ctx.fillStyle = '#000';
    drawLabelLayout(ctx, lab);
  }
  let drawUp: boolean;
  if (env.showState) {
    const sending = compMemory(env.memory, comp.id)?.sending ?? Value.FALSE;
    ctx.strokeStyle = cssColor(sending.getColor());
    drawUp = sending === Value.TRUE;
  } else {
    ctx.strokeStyle = '#000';
    drawUp = true;
  }
  const x = bds.x + 10;
  const y = bds.y + 10;
  const xs = [x - 6, x - 6, x, x, x + 6, x + 6];
  const ys = drawUp ? [y, y - 4, y - 4, y + 4, y + 4, y] : [y, y + 4, y + 4, y - 4, y - 4, y];
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(xs[0], ys[0]);
  for (let i = 1; i < xs.length; i++) ctx.lineTo(xs[i], ys[i]);
  ctx.stroke();
  drawPortDots(ctx, ct, env);
}

function paintConstant(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const width = widthOf(attrs);
  const raw = attrNum(attrs, 'value', 1) | 0;
  const bds = constantBounds(attrs);
  if (ghost) {
    ctx.fillStyle = ghostColor;
    fillOval(ctx, -2, -2, 5, 5);
    const vStr = (raw >>> 0).toString(16);
    drawCenteredText(ctx, vStr, bds.x + Math.trunc(bds.w / 2), bds.y + Math.trunc(bds.h / 2), DEFAULT_FONT, ghostColor);
    return;
  }
  ctx.fillStyle = 'rgb(230,230,230)';
  ctx.fillRect(bds.x, bds.y, bds.w, bds.h);
  const v = Value.createKnown(width, raw);
  if (width === 1) {
    ctx.fillStyle = cssColor(v.getColor());
    drawCenteredText(
      ctx,
      v.toString(),
      bds.x + Math.trunc(bds.w / 2),
      bds.y + Math.trunc(bds.h / 2) - 2,
      DEFAULT_FONT,
      cssColor(v.getColor()),
    );
  } else {
    drawCenteredText(
      ctx,
      v.toHexString(),
      bds.x + Math.trunc(bds.w / 2),
      bds.y + Math.trunc(bds.h / 2) - 2,
      DEFAULT_FONT,
      '#000',
    );
  }
  drawPortDots(ctx, ct, env);
}

function paintPowerGround(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string, isGround: boolean): void {
  const attrs = comp.attrs;
  const facing = facingOf(attrs, isGround ? 'south' : 'north');
  const width = widthOf(attrs);
  const degrees = (0 - dirDegrees(facing) + 360) % 360;
  ctx.save();
  ctx.rotate((degrees * Math.PI) / 180);

  ctx.lineWidth = 3;
  if (!ghost && env.showState) {
    const v = portValue(ct, env, 0);
    ctx.strokeStyle = cssColor(v.getColor());
  } else {
    ctx.strokeStyle = ghost ? ghostColor : '#000';
  }
  drawLine(ctx, 0, 0, 5, 0);

  ctx.lineWidth = 1;
  if (!ghost) {
    const rep = Value.repeat(isGround ? Value.FALSE : Value.TRUE, width);
    ctx.strokeStyle = cssColor(rep.getColor());
    ctx.fillStyle = cssColor(rep.getColor());
  } else {
    ctx.strokeStyle = ghostColor;
    ctx.fillStyle = ghostColor;
  }
  if (isGround) {
    drawLine(ctx, 6, -8, 6, 8);
    drawLine(ctx, 9, -5, 9, 5);
    drawLine(ctx, 12, -2, 12, 2);
  } else {
    strokePolygon(ctx, [6, 14, 6], [-8, 0, 8]);
  }
  ctx.restore();
  if (!ghost) drawPortDots(ctx, ct, env);
}

function paintPullBase(
  ctx: Ctx,
  attrs: Record<string, AttrValue>,
  pull: Value,
  inColor: Rgb | null,
  outColor: Rgb | null,
  baseCss: string,
): void {
  const facing = facingOf(attrs, 'south');
  ctx.strokeStyle = baseCss;
  ctx.lineWidth = 3;
  let cur = baseCss;
  if (inColor) cur = cssColor(inColor);
  const text = pull.toDisplayString();
  if (facing === 'east') drawTextRaw(ctx, text, -32, 0, H_RIGHT, V_CENTER, DEFAULT_FONT, cur);
  else if (facing === 'west') drawTextRaw(ctx, text, 32, 0, H_LEFT, V_CENTER, DEFAULT_FONT, cur);
  else if (facing === 'north') drawTextRaw(ctx, text, 0, 32, H_CENTER, V_TOP, DEFAULT_FONT, cur);
  else drawTextRaw(ctx, text, 0, -32, H_CENTER, V_BASELINE, DEFAULT_FONT, cur);

  const rotate = dirRadians('south') - dirRadians(facing);
  ctx.save();
  ctx.strokeStyle = cur;
  ctx.lineWidth = 3;
  if (rotate !== 0) ctx.rotate(rotate);
  drawLine(ctx, 0, -30, 0, -26);
  drawLine(ctx, -6, -30, 6, -30);
  if (outColor) {
    ctx.strokeStyle = cssColor(outColor);
    drawLine(ctx, 0, -4, 0, 0);
  }
  ctx.strokeStyle = baseCss;
  ctx.lineWidth = 2;
  strokePolyline(ctx, [
    [0, -25],
    [-5, -23],
    [5, -19],
    [-5, -15],
    [5, -11],
    [-5, -7],
    [0, -5],
  ]);
  ctx.restore();
}

function paintPullResistor(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const pull = pullResistorValue(attrs);
  if (ghost) {
    paintPullBase(ctx, attrs, pull, null, null, ghostColor);
    return;
  }
  const actual = portValue(ct, env, 0);
  if (env.showState) {
    paintPullBase(ctx, attrs, pull, pull.getColor(), actual.getColor(), '#000');
  } else {
    paintPullBase(ctx, attrs, pull, null, null, '#000');
  }
  drawPortDots(ctx, ct, env);
}

function paintLed(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const bds = ledBounds(attrs);
  if (ghost) {
    ctx.strokeStyle = ghostColor;
    ctx.lineWidth = 2;
    strokeOval(ctx, bds.x + 1, bds.y + 1, bds.w - 2, bds.h - 2);
    return;
  }
  const ex = bds.x + 1;
  const ey = bds.y + 1;
  const ew = bds.w - 2;
  const eh = bds.h - 2;
  if (env.showState) {
    const val = compMemory(env.memory, comp.id)?.ledValue ?? Value.FALSE;
    const on = attrRgba(attrs, 'color', '#f00000');
    const off = attrRgba(attrs, 'offcolor', '#404040');
    const active = attrBool(attrs, 'active', true);
    const desired = active ? Value.TRUE : Value.FALSE;
    ctx.fillStyle = rgbaCss(val === desired ? on : off);
    fillOval(ctx, ex, ey, ew, eh);
  }
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 2;
  strokeOval(ctx, ex, ey, ew, eh);
  ctx.lineWidth = 1;
  const lab = ioLabel(comp, bds, false);
  if (lab) drawLabelLayout(ctx, lab);
  drawPortDots(ctx, ct, env);
}

function ioLabel(comp: ComponentData, bds: Bounds, isButton: boolean): LabelLayout | null {
  const attrs = comp.attrs;
  const text = attrStr(attrs, 'label', '');
  if (!text) return null;
  const facing = facingOf(attrs, isButton ? 'east' : 'west');
  const labelLoc = attrStr(attrs, 'labelloc', 'center');
  let x = bds.x + Math.trunc(bds.w / 2);
  let y = bds.y + Math.trunc(bds.h / 2);
  let halign = H_CENTER;
  let valign = V_CENTER;
  if (isButton && labelLoc === 'center') {
    x = bds.x + Math.trunc((bds.w - 3) / 2);
    y = bds.y + Math.trunc((bds.h - 3) / 2);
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
  return {
    text,
    x,
    y,
    halign,
    valign,
    font: attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT,
    color: attrStr(attrs, 'labelcolor', '#000000') || '#000000',
  };
}

function buttonContains(attrs: Record<string, AttrValue>, lx: number, ly: number): Bounds {
  return rotateBounds({ x: -20, y: -10, w: 20, h: 20 }, 'east', facingOf(attrs, 'east'), 0, 0);
}

function paintButton(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const bds = buttonContains(attrs, 0, 0);
  if (ghost) {
    ctx.strokeStyle = ghostColor;
    ctx.lineWidth = 2;
    ctx.strokeRect(bds.x, bds.y, bds.w, bds.h);
    return;
  }
  let x = bds.x;
  let y = bds.y;
  const w = bds.w;
  const h = bds.h;
  const val: Value = env.showState && compMemory(env.memory, comp.id)?.pressed ? Value.TRUE : Value.FALSE;
  const color = attrRgba(attrs, 'color', '#ffffff');
  const labelLoc = attrStr(attrs, 'labelloc', 'center');
  const facing = facingOf(attrs, 'east');
  let depress = 0;
  ctx.lineWidth = 1;
  if (val === Value.TRUE) {
    x += 3;
    y += 3;
    depress = labelLoc === 'center' || labelLoc === 'north' || labelLoc === 'west' ? 3 : 0;
    if (facing === 'north' || facing === 'west') {
      ctx.strokeStyle = cssColor(Value.TRUE.getColor());
      ctx.lineWidth = 3;
      if (facing === 'north') drawLine(ctx, 0, 0, 0, 10);
      else drawLine(ctx, 0, 0, 10, 0);
      ctx.lineWidth = 1;
    }
    ctx.fillStyle = rgbaCss(color);
    ctx.fillRect(x, y, w - 3, h - 3);
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w - 3, h - 3);
  } else {
    depress = 0;
    const xp = [x, x + w - 3, x + w, x + w, x + 3, x];
    const yp = [y, y, y + 3, y + h, y + h, y + h - 3];
    ctx.fillStyle = rgbaCss(darken(color, 0.7));
    fillPolygon(ctx, xp, yp);
    ctx.fillStyle = rgbaCss(color);
    ctx.fillRect(x, y, w - 3, h - 3);
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w - 3, h - 3);
    drawLine(ctx, x + w - 3, y + h - 3, x + w, y + h);
    strokePolygon(ctx, xp, yp);
  }
  ctx.save();
  ctx.translate(depress, depress);
  const lab = ioLabel(comp, bds, true);
  if (lab) drawLabelLayout(ctx, lab);
  ctx.restore();
  drawPortDots(ctx, ct, env);
}

// ---------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------

function paintAnd(ctx: Ctx, width: number, height: number): void {
  ctx.lineWidth = 2;
  const xp = [-Math.trunc(width / 2), -width + 1, -width + 1, -Math.trunc(width / 2)];
  const yp = [-Math.trunc(width / 2), -Math.trunc(width / 2), Math.trunc(width / 2), Math.trunc(width / 2)];
  drawCenteredArc(ctx, -Math.trunc(width / 2), 0, width / 2, -90, 180);
  strokePolyline(ctx, [
    [xp[0], yp[0]],
    [xp[1], yp[1]],
    [xp[2], yp[2]],
    [xp[3], yp[3]],
  ]);
  if (height > width) {
    drawLine(ctx, -width + 1, Math.trunc(-height / 2), -width + 1, Math.trunc(height / 2));
  }
}

function paintOr(ctx: Ctx, width: number, height: number): void {
  ctx.lineWidth = 2;
  const base = shieldBaseQuad(width);
  const ctrl = width < 40 ? -10 : width < 60 ? -20 : -25;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(ctrl, base.y0, base.x0, base.y0);
  ctx.quadraticCurveTo(base.cx, base.cy, base.x1, base.y1);
  ctx.quadraticCurveTo(ctrl, base.y1, 0, 0);
  ctx.stroke();
  if (height > width) strokeShield(ctx, 0, width, height);
}

function paintXor(ctx: Ctx, width: number, height: number): void {
  paintOr(ctx, width - 10, width - 10);
  strokeShield(ctx, -10, width - 10, height);
}

function rectGateLabelDraw(ctx: Ctx, x: number, y: number, w: number, h: number, label: string, colorCss: string): void {
  ctx.strokeStyle = colorCss;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
  if (label) {
    const cssFont = cssForFont(DEFAULT_FONT);
    ctx.font = cssFont;
    const fm = metricsOf(ctx, cssFont);
    const lwid = Math.round(ctx.measureText(label).width);
    let bx: number;
    let by: number;
    if (h > 20) {
      bx = x + Math.trunc((w - lwid) / 2);
      by = y + 2 + fm.asc;
    } else {
      bx = x + Math.trunc((w - lwid) / 2);
      by = y + Math.trunc((h + fm.asc) / 2) - 1;
    }
    ctx.fillStyle = colorCss;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(label, bx, by);
  }
}

function paintGateShape(
  ctx: Ctx,
  meta: GateMeta,
  name: string,
  attrs: Record<string, AttrValue>,
  width: number,
  height: number,
  colorCss: string,
): void {
  if (name === 'Odd Parity') {
    rectGateLabelDraw(ctx, -width, Math.trunc(-height / 2), width, height, '2k+1', colorCss);
    return;
  }
  if (name === 'Even Parity') {
    rectGateLabelDraw(ctx, -width, Math.trunc(-height / 2), width, height, '2k', colorCss);
    return;
  }
  ctx.strokeStyle = colorCss;
  switch (meta.type) {
    case 'and':
    case 'nand':
      paintAnd(ctx, width, height);
      break;
    case 'or':
    case 'nor':
      paintOr(ctx, width, height);
      break;
    case 'xor':
    case 'xnor':
      paintXor(ctx, width, height);
      break;
    default:
      break;
  }
}

function paintGateInputLines(
  ctx: Ctx,
  comp: ComponentData,
  ct: CompTopo,
  env: PaintEnv,
  meta: GateMeta,
  ghost: boolean,
  baseCss: string,
): void {
  const attrs = comp.attrs;
  const facing = facingOf(attrs);
  const inputs = gateInputs(attrs);
  const lengths = inputLineLengths(attrs);
  if (ghost) {
    for (let i = 0; i < inputs; i++) {
      if (!attrBool(attrs, `negate${i}`, false)) continue;
      const off = gateInputOffset(attrs, meta, i);
      const cen = translateDir(off.x, off.y, facing, lengths[i] + 5);
      ctx.strokeStyle = baseCss;
      drawDongle(ctx, cen.x, cen.y);
    }
    return;
  }
  for (let i = 0; i < inputs; i++) {
    const off = gateInputOffset(attrs, meta, i);
    const src = { x: off.x, y: off.y };
    const len = lengths[i];
    if (len !== 0) {
      let colorCss = baseCss;
      if (env.showState) {
        colorCss = cssColor(portValue(ct, env, i + 1).getColor());
      }
      const dst = translateDir(src.x, src.y, facing, len);
      ctx.strokeStyle = colorCss;
      ctx.lineWidth = 3;
      drawLine(ctx, src.x, src.y, dst.x, dst.y);
    }
    if (attrBool(attrs, `negate${i}`, false)) {
      const cen = translateDir(src.x, src.y, facing, len + 5);
      ctx.strokeStyle = baseCss;
      drawDongle(ctx, cen.x, cen.y);
    }
  }
}

function paintGate(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const def = ct.def;
  const meta = def.gate;
  if (!meta) return;
  const attrs = comp.attrs;
  const facing = facingOf(attrs);
  const bds = gateBounds(attrs, meta);
  let width = bds.w;
  let height = bds.h;
  if (facing === 'north' || facing === 'south') {
    const t = width;
    width = height;
    height = t;
  }
  let negated = 0;
  const inputs = gateInputs(attrs);
  for (let i = 0; i < inputs; i++) if (attrBool(attrs, `negate${i}`, false)) negated++;
  if (negated !== 0) width -= 10;

  const baseCss = ghost ? ghostColor : '#000';
  ctx.save();
  if (meta.paintInputLines) {
    paintGateInputLines(ctx, comp, ct, env, meta, ghost, baseCss);
  } else if (negated !== 0) {
    for (let i = 0; i < inputs; i++) {
      if (!attrBool(attrs, `negate${i}`, false)) continue;
      const off = gateInputOffset(attrs, meta, i);
      const cen = translateDir(off.x, off.y, facing, 5);
      ctx.strokeStyle = baseCss;
      drawDongle(ctx, cen.x, cen.y);
    }
  }
  ctx.strokeStyle = baseCss;
  ctx.fillStyle = baseCss;
  const rot = -dirRadians(facing);
  if (rot !== 0) ctx.rotate(rot);
  if (meta.negateOutput) {
    ctx.save();
    ctx.translate(-10, 0);
    paintGateShape(ctx, meta, comp.name, attrs, width - 10, height, baseCss);
    ctx.strokeStyle = baseCss;
    drawDongle(ctx, 5, 0);
    ctx.restore();
  } else {
    paintGateShape(ctx, meta, comp.name, attrs, width, height, baseCss);
  }
  ctx.restore();

  if (!ghost) {
    drawPortDots(ctx, ct, env);
    const text = attrStr(attrs, 'label', '');
    if (text) {
      const axis = Math.trunc(gateSizeOf(attrs) / 2) + (meta.negateOutput ? 10 : 0);
      let x = 0;
      let y = 0;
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
      drawCenteredText(ctx, text, x, y, attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT, '#000');
    }
  }
}

function paintNotBase(ctx: Ctx, attrs: Record<string, AttrValue>, colorCss: string): void {
  const facing = facingOf(attrs);
  const narrow = notGateSize(attrs) === 20;
  ctx.save();
  const rot = -dirRadians(facing);
  if (rot !== 0) ctx.rotate(rot);
  ctx.strokeStyle = colorCss;
  ctx.lineWidth = 2;
  if (narrow) {
    strokePolyline(ctx, [
      [-6, 0],
      [-19, -6],
      [-19, 6],
      [-6, 0],
    ]);
    strokeOval(ctx, -6, -3, 6, 6);
  } else {
    strokePolyline(ctx, [
      [-10, 0],
      [-29, -7],
      [-29, 7],
      [-10, 0],
    ]);
    strokeOval(ctx, -9, -4, 9, 9);
  }
  ctx.restore();
}

function paintBufferBase(ctx: Ctx, attrs: Record<string, AttrValue>, colorCss: string): void {
  const facing = facingOf(attrs);
  ctx.save();
  const rot = -dirRadians(facing);
  if (rot !== 0) ctx.rotate(rot);
  ctx.strokeStyle = colorCss;
  ctx.lineWidth = 2;
  strokePolyline(ctx, [
    [0, 0],
    [-19, -7],
    [-19, 7],
    [0, 0],
  ]);
  ctx.restore();
}

function notLabelLayout(comp: ComponentData, bds: Bounds): LabelLayout | null {
  const attrs = comp.attrs;
  const text = attrStr(attrs, 'label', '');
  if (!text) return null;
  const facing = facingOf(attrs);
  let x: number;
  let y: number;
  let halign: number;
  if (facing === 'north' || facing === 'south') {
    x = bds.x + Math.trunc(bds.w / 2) + 2;
    y = bds.y - 2;
    halign = H_LEFT;
  } else {
    y = bds.y;
    x = bds.x + Math.trunc(bds.w / 2);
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

function paintNot(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const def = ct.def;
  const attrs = comp.attrs;
  const bds = def.bounds(attrs);
  if (ghost) {
    paintNotBase(ctx, attrs, ghostColor);
    return;
  }
  paintNotBase(ctx, attrs, '#000');
  drawPortDots(ctx, ct, env);
  const lab = notLabelLayout(comp, bds);
  if (lab) drawLabelLayout(ctx, lab);
}

function paintBuffer(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const def = ct.def;
  const attrs = comp.attrs;
  const bds = def.bounds(attrs);
  if (ghost) {
    paintBufferBase(ctx, attrs, ghostColor);
    return;
  }
  paintBufferBase(ctx, attrs, '#000');
  drawPortDots(ctx, ct, env);
  const lab = notLabelLayout(comp, bds);
  if (lab) drawLabelLayout(ctx, lab);
}

// ---------------------------------------------------------------------------
// Ghost painting (placement preview / drag ghost)
// ---------------------------------------------------------------------------

function paintGhostLocal(ctx: Ctx, def: CompDef, attrs: Record<string, AttrValue>, ghostColor: string): void {
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  ctx.setLineDash([]);
  switch (def.kind) {
    case 'pin': {
      const fakeComp: ComponentData = { id: '', lib: def.lib, name: def.name, x: 0, y: 0, attrs };
      const ctFake = { comp: fakeComp, compIndex: 0, def, ports: [] } as unknown as CompTopo;
      const emptyEnv: PaintEnv = { topo: null as unknown as Topology, values: [], memory: { comps: {}, ticks: 0 }, showState: false };
      paintPin(ctx, fakeComp, ctFake, emptyEnv, true, ghostColor);
      return;
    }
    case 'probe': {
      const fakeComp: ComponentData = { id: '', lib: def.lib, name: def.name, x: 0, y: 0, attrs };
      const ctFake = { comp: fakeComp, compIndex: 0, def, ports: [] } as unknown as CompTopo;
      const emptyEnv: PaintEnv = { topo: null as unknown as Topology, values: [], memory: { comps: {}, ticks: 0 }, showState: false };
      paintProbe(ctx, fakeComp, ctFake, emptyEnv, true, ghostColor);
      return;
    }
    case 'clock': {
      const bds = def.bounds(attrs);
      ctx.strokeStyle = ghostColor;
      ctx.lineWidth = 2;
      ctx.strokeRect(bds.x, bds.y, bds.w, bds.h);
      return;
    }
    case 'constant': {
      const raw = attrNum(attrs, 'value', 1) | 0;
      const bds = def.bounds(attrs);
      ctx.fillStyle = ghostColor;
      fillOval(ctx, -2, -2, 5, 5);
      drawCenteredText(ctx, (raw >>> 0).toString(16), bds.x + Math.trunc(bds.w / 2), bds.y + Math.trunc(bds.h / 2), DEFAULT_FONT, ghostColor);
      return;
    }
    case 'power':
    case 'ground': {
      const facing = facingOf(attrs, def.kind === 'ground' ? 'south' : 'north');
      const degrees = (0 - dirDegrees(facing) + 360) % 360;
      ctx.save();
      ctx.rotate((degrees * Math.PI) / 180);
      ctx.strokeStyle = ghostColor;
      ctx.fillStyle = ghostColor;
      ctx.lineWidth = 3;
      drawLine(ctx, 0, 0, 5, 0);
      ctx.lineWidth = 1;
      if (def.kind === 'ground') {
        drawLine(ctx, 6, -8, 6, 8);
        drawLine(ctx, 9, -5, 9, 5);
        drawLine(ctx, 12, -2, 12, 2);
      } else {
        strokePolygon(ctx, [6, 14, 6], [-8, 0, 8]);
      }
      ctx.restore();
      return;
    }
    case 'pull': {
      const fakeComp: ComponentData = { id: '', lib: def.lib, name: def.name, x: 0, y: 0, attrs };
      const ctFake = { comp: fakeComp, compIndex: 0, def, ports: [] } as unknown as CompTopo;
      const emptyEnv: PaintEnv = { topo: null as unknown as Topology, values: [], memory: { comps: {}, ticks: 0 }, showState: false };
      paintPullResistor(ctx, fakeComp, ctFake, emptyEnv, true, ghostColor);
      return;
    }
    case 'led': {
      const bds = ledBounds(attrs);
      ctx.strokeStyle = ghostColor;
      ctx.lineWidth = 2;
      strokeOval(ctx, bds.x + 1, bds.y + 1, bds.w - 2, bds.h - 2);
      return;
    }
    case 'button': {
      const bds = def.bounds(attrs);
      ctx.strokeStyle = ghostColor;
      ctx.lineWidth = 2;
      ctx.strokeRect(bds.x, bds.y, bds.w, bds.h);
      return;
    }
    case 'gate': {
      const fakeComp: ComponentData = { id: '', lib: def.lib, name: def.name, x: 0, y: 0, attrs };
      const ctFake = { comp: fakeComp, compIndex: 0, def, ports: [] } as unknown as CompTopo;
      const emptyEnv: PaintEnv = { topo: null as unknown as Topology, values: [], memory: { comps: {}, ticks: 0 }, showState: false };
      paintGate(ctx, fakeComp, ctFake, emptyEnv, true, ghostColor);
      return;
    }
    case 'not': {
      paintNotBase(ctx, attrs, ghostColor);
      return;
    }
    case 'buffer': {
      paintBufferBase(ctx, attrs, ghostColor);
      return;
    }
    default: {
      const bds = def.bounds(attrs);
      ctx.strokeStyle = ghostColor;
      ctx.lineWidth = 2;
      ctx.strokeRect(bds.x, bds.y, bds.w, bds.h);
      return;
    }
  }
}

export function paintGhostAt(
  ctx: Ctx,
  def: CompDef,
  attrs: Record<string, AttrValue>,
  x: number,
  y: number,
  colorCss: string = GHOST_CSS,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = colorCss;
  ctx.fillStyle = colorCss;
  ctx.font = DEFAULT_FONT_CSS;
  paintGhostLocal(ctx, def, attrs, colorCss);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Wires / junctions / width conflicts
// ---------------------------------------------------------------------------

function wireColorCss(topo: Topology, env: PaintEnv, netId: number): string {
  if (netId < 0) {
    return env.showState ? cssColor(NIL_COLOR) : '#000';
  }
  const net = topo.nets[netId];
  if (net && net.widthConflict) return cssColor(WIDTH_ERROR_COLOR);
  if (!env.showState) return '#000';
  if (topo.hasWidthConflict) return cssColor(NIL_COLOR);
  return cssColor(env.values[netId]?.getColor() ?? NIL_COLOR);
}

function paintWires(ctx: Ctx, circuit: { wires: WireData[] }, env: PaintEnv): void {
  const sel = env.selWires;
  const selectedWires: WireData[] = [];
  ctx.lineCap = 'butt';
  for (let wi = 0; wi < circuit.wires.length; wi++) {
    if (env.hiddenWires?.has(wi)) continue;
    const w = circuit.wires[wi];
    const netId = env.topo.wireNet[wi] ?? -1;
    const isSel = !!sel && sel.has(w.id);
    if (isSel) selectedWires.push(w);
    ctx.strokeStyle = wireColorCss(env.topo, env, netId);
    ctx.lineWidth = isSel ? 5 : 3;
    ctx.beginPath();
    ctx.moveTo(w.x1, w.y1);
    ctx.lineTo(w.x2, w.y2);
    ctx.stroke();
  }

  // Junction dots.
  for (const j of env.topo.junctions) {
    if (j.net < 0) continue;
    const net = env.topo.nets[j.net];
    if (!net) continue;
    ctx.fillStyle = wireColorCss(env.topo, env, j.net);
    let highlighted = false;
    if (selectedWires.length > 0) {
      for (const w of selectedWires) {
        if (isPointOnWire(w, j.x, j.y)) {
          highlighted = true;
          break;
        }
      }
    }
    const r = highlighted ? 5 : 4;
    fillCircle(ctx, j.x, j.y, r);
  }
}

function isPointOnWire(w: WireData, x: number, y: number): boolean {
  if (w.x1 === w.x2) {
    return x === w.x1 && y >= Math.min(w.y1, w.y2) && y <= Math.max(w.y1, w.y2);
  }
  if (w.y1 === w.y2) {
    return y === w.y1 && x >= Math.min(w.x1, w.x2) && x <= Math.max(w.x1, w.x2);
  }
  return false;
}

function paintWidthErrors(ctx: Ctx, env: PaintEnv): void {
  const topo = env.topo;
  if (!topo.hasWidthConflict) return;
  // Group explicit-width ports by point location.
  const byPoint = new Map<string, { x: number; y: number; widths: number[] }>();
  for (const ct of topo.comps) {
    for (let i = 0; i < ct.ports.length; i++) {
      const port = ct.ports[i];
      const pd = ct.def.ports(ct.comp.attrs)[i];
      if (!pd || pd.width == null) continue;
      const key = `${port.x},${port.y}`;
      let e = byPoint.get(key);
      if (!e) {
        e = { x: port.x, y: port.y, widths: [] };
        byPoint.set(key, e);
      }
      e.widths.push(pd.width);
    }
  }
  ctx.strokeStyle = cssColor(WIDTH_ERROR_COLOR);
  ctx.fillStyle = cssColor(WIDTH_ERROR_COLOR);
  ctx.lineWidth = 2;
  for (const e of byPoint.values()) {
    if (e.widths.length < 2) continue;
    const first = e.widths[0];
    const conflictWidths = [first];
    for (let i = 1; i < e.widths.length; i++) {
      if (e.widths[i] !== first) conflictWidths.push(e.widths[i]);
    }
    if (conflictWidths.length < 2) continue;
    strokeOval(ctx, e.x - 4, e.y - 4, 8, 8);
    const caption = conflictWidths.join('/');
    const cssFont = cssForFont(DEFAULT_FONT);
    ctx.font = cssFont;
    const fm = metricsOf(ctx, cssFont);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(caption, e.x + 5, e.y + 2 + fm.asc);
  }
}

// ---------------------------------------------------------------------------
// Circuit painting
// ---------------------------------------------------------------------------

function paintComponent(ctx: Ctx, ct: CompTopo, env: PaintEnv): void {
  const comp = ct.comp;
  const def = ct.def;
  ctx.save();
  ctx.translate(comp.x, comp.y);
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  ctx.setLineDash([]);
  switch (def.kind) {
    case 'pin':
      paintPin(ctx, comp, ct, env, false, '#000');
      break;
    case 'probe':
      paintProbe(ctx, comp, ct, env, false, '#000');
      break;
    case 'clock':
      paintClock(ctx, comp, ct, env, false, '#000');
      break;
    case 'constant':
      paintConstant(ctx, comp, ct, env, false, '#000');
      break;
    case 'power':
      paintPowerGround(ctx, comp, ct, env, false, '#000', false);
      break;
    case 'ground':
      paintPowerGround(ctx, comp, ct, env, false, '#000', true);
      break;
    case 'pull':
      paintPullResistor(ctx, comp, ct, env, false, '#000');
      break;
    case 'led':
      paintLed(ctx, comp, ct, env, false, '#000');
      break;
    case 'button':
      paintButton(ctx, comp, ct, env, false, '#000');
      break;
    case 'gate':
      paintGate(ctx, comp, ct, env, false, '#000');
      break;
    case 'not':
      paintNot(ctx, comp, ct, env, false, '#000');
      break;
    case 'buffer':
      paintBuffer(ctx, comp, ct, env, false, '#000');
      break;
    default:
      break;
  }
  ctx.restore();
}

export interface CircuitLike {
  wires: WireData[];
  comps: ComponentData[];
}

/** Paint the whole circuit (wires, junctions, components, drag ghosts). */
export function paintCircuit(ctx: Ctx, circuit: CircuitLike, env: PaintEnv): void {
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  paintWires(ctx, circuit, env);
  paintWidthErrors(ctx, env);
  for (const ct of env.topo.comps) {
    if (env.ghostMoves?.has(ct.comp.id)) continue;
    paintComponent(ctx, ct, env);
  }
  if (env.ghostMoves) {
    for (const [id, target] of env.ghostMoves) {
      const ct = env.topo.compById.get(id);
      if (!ct) continue;
      paintGhostAt(ctx, ct.def, ct.comp.attrs, target.x, target.y, GHOST_CSS);
    }
  }
  ctx.restore();
}

/** Draw selection handles for selected components and wires (world coords). */
export function drawSelectionHandles(ctx: Ctx, circuit: CircuitLike, env: PaintEnv): void {
  const drawHandle = (x: number, y: number) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - 3, y - 3, 7, 7);
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1;
    ctx.strokeRect(x - 3, y - 3, 7, 7);
  };
  ctx.save();
  ctx.setLineDash([]);
  if (env.selComps && env.selComps.size > 0) {
    for (const ct of env.topo.comps) {
      const id = ct.comp.id;
      if (!env.selComps.has(id) || env.ghostMoves?.has(id)) continue;
      const b = componentBounds(ct.comp, env.memory);
      if (!b) continue;
      const left = b.x;
      const right = b.x + b.w;
      const top = b.y;
      const bot = b.y + b.h;
      drawHandle(right, top);
      drawHandle(left, bot);
      drawHandle(right, bot);
      drawHandle(left, top);
    }
  }
  if (env.selWires && env.selWires.size > 0) {
    for (let wi = 0; wi < circuit.wires.length; wi++) {
      if (env.hiddenWires?.has(wi)) continue;
      const w = circuit.wires[wi];
      if (!env.selWires.has(w.id)) continue;
      drawHandle(w.x2, w.y1);
      drawHandle(w.x1, w.y2);
      drawHandle(w.x2, w.y2);
      drawHandle(w.x1, w.y1);
    }
  }
  ctx.restore();
}

/** Selected component bounds (world coords) for marquee / context helpers. */
export function selectionBounds(circuit: CircuitLike, env: PaintEnv): Bounds | null {
  let res: Bounds | null = null;
  const add = (b: Bounds) => {
    if (!res) res = { ...b };
    else {
      const x0 = Math.min(res.x, b.x);
      const y0 = Math.min(res.y, b.y);
      const x1 = Math.max(res.x + res.w, b.x + b.w);
      const y1 = Math.max(res.y + res.h, b.y + b.h);
      res = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
  };
  if (env.selComps) {
    for (const ct of env.topo.comps) {
      if (!env.selComps.has(ct.comp.id)) continue;
      const b = componentBounds(ct.comp, env.memory);
      if (b) add(b);
    }
  }
  if (env.selWires) {
    for (const w of circuit.wires) {
      if (!env.selWires.has(w.id)) continue;
      add({
        x: Math.min(w.x1, w.x2),
        y: Math.min(w.y1, w.y2),
        w: Math.max(1, Math.abs(w.x2 - w.x1)),
        h: Math.max(1, Math.abs(w.y2 - w.y1)),
      });
    }
  }
  return res;
}

// Keep imported constants referenced for consumers that re-export colors.
export { BLACK, WHITE, UNKNOWN_COLOR, averageGray, colorCssOf };

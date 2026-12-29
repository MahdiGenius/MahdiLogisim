// Canvas 2D circuit painter for MahdiLogisim (Milestone 1).
//
// Faithful port of Logisim 2.7.2's ComponentDrawContext / InstancePainter
// drawing semantics for the M1 component set: wires, junction dots, width
// incompatibility markers and all supported wiring / gates / I/O components.
// All coordinates are circuit coordinates; the caller sets up the world
// transform (zoom / pan / device pixel ratio) before calling paintCircuit.

import {
  BLACK,
  ERROR_COLOR,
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
  oppositeDir,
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
  SEVEN_SEGMENTS,
  V_BASELINE,
  V_BOTTOM,
  V_CENTER,
  V_CENTER_OVERALL,
  V_TOP,
  attrBool,
  attrNum,
  attrStr,
  constantBounds,
  controlledBounds,
  dotMatrixCols,
  dotMatrixRows,
  facingOf,
  gateBounds,
  gateInputOffset,
  gateInputs,
  gateSizeOf,
  getCompDefOf,
  hexDigitSummary,
  ledBounds,
  memAddrBits,
  memDataBits,
  memDisplayColumns,
  notGateSize,
  probeBoundsForLen,
  probeRadix,
  pullResistorBounds,
  pullResistorValue,
  effectiveAppearance,
  splitterInfo,
  splitterParams,
  widthOf,
  type AppearanceSpec,
  type AppearShape,
  type CompDef,
  type GateMeta,
  type LabelLayout,
  type LayoutHint,
  type PortDef,
} from './library';
import {
  compMemory,
  dotCellValue,
  memEntryRect,
  transistorOutput,
  transmissionOutput,
  type CompTopo,
  type SimMemory,
  type Topology,
} from './engine';
import { memGet, parseMemContents, toHexString, type MemMap } from './mem';

type Ctx = CanvasRenderingContext2D;

export interface PaintEnv {
  topo: Topology;
  values: Value[];
  memory: SimMemory;
  showState: boolean;
  /** current zoom scale (1 = 100%); port dots grow slightly at low zoom for touch */
  zoomScale?: number;
  selComps?: ReadonlySet<string>;
  selWires?: ReadonlySet<string>;
  /** components hidden while being edited inline (text editor overlay) */
  hiddenComps?: ReadonlySet<string>;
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
  const def = getCompDefOf(comp);
  const lx = x - comp.x;
  const ly = y - comp.y;
  if (def?.contains) {
    try {
      return def.contains(comp.attrs, lx, ly, layoutHintFor(comp, memory));
    } catch {
      return false;
    }
  }
  const b = componentOffsetBounds(comp, memory);
  if (!b) return false;
  return boundsContains(b, lx, ly);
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
  const zs = env.zoomScale ?? 1;
  const r = zs < 1 ? Math.min(5, 2.2 / zs) : 2;
  for (const p of ct.ports) {
    const v = env.values[p.net] ?? Value.NIL;
    ctx.fillStyle = cssColor(env.showState ? v.getColor() : BLACK);
    fillCircle(ctx, p.dx, p.dy, r);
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
// Milestone 2 painters (Wiring extras, Controlled, Plexers, Arithmetic,
// Memory, I/O) — ports of the Logisim 2.7.2 paintInstance methods.
// ---------------------------------------------------------------------------

function portColorCss(ct: CompTopo, env: PaintEnv, index: number, ghost: boolean, ghostColor: string): string {
  if (ghost) return ghostColor;
  if (!env.showState) return '#000';
  return cssColor(portValue(ct, env, index).getColor());
}

function strokeRectBounds(ctx: Ctx, bds: Bounds, colorCss: string, lw = 1): void {
  ctx.strokeStyle = colorCss;
  ctx.lineWidth = lw;
  ctx.strokeRect(bds.x, bds.y, bds.w, bds.h);
}

/** painter.drawPort(index, text, labelDir): port dongle + nearby label text. */
function drawPortLabel(
  ctx: Ctx, x: number, y: number, text: string, dir: Direction, colorCss = '#000',
): void {
  drawDongle(ctx, x, y, colorCss);
  if (!text) return;
  if (dir === 'north') drawTextRaw(ctx, text, x, y - 3, H_CENTER, V_BOTTOM, DEFAULT_FONT, colorCss);
  else if (dir === 'south') drawTextRaw(ctx, text, x, y + 3, H_CENTER, V_TOP, DEFAULT_FONT, colorCss);
  else if (dir === 'west') drawTextRaw(ctx, text, x - 3, y, H_RIGHT, V_CENTER, DEFAULT_FONT, colorCss);
  else drawTextRaw(ctx, text, x + 3, y, H_LEFT, V_CENTER, DEFAULT_FONT, colorCss);
}

/** painter.drawClock(port, dir): small triangle pointing in `dir`. */
function drawClockMark(ctx: Ctx, x: number, y: number, dir: Direction, colorCss = '#000'): void {
  ctx.fillStyle = colorCss;
  ctx.strokeStyle = colorCss;
  ctx.lineWidth = 1;
  let pts: number[][];
  if (dir === 'north') pts = [[x - 5, y], [x + 5, y], [x, y - 8]];
  else if (dir === 'south') pts = [[x - 5, y], [x + 5, y], [x, y + 8]];
  else if (dir === 'west') pts = [[x, y - 5], [x, y + 5], [x - 8, y]];
  else pts = [[x, y - 5], [x, y + 5], [x + 8, y]];
  fillPolygon(ctx, [pts[0][0], pts[1][0], pts[2][0]], [pts[0][1], pts[1][1], pts[2][1]]);
}

function paintSplitter(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const info = splitterInfo(attrs);
  const p = splitterParams(attrs);
  const facing = facingOf(attrs);
  const base = ghost ? ghostColor : '#000';
  const SPINE_WIDTH = 5;
  const SPINE_DOT = 7;
  const endColor = (i: number): string => {
    if (ghost) return ghostColor;
    if (!env.showState) return '#000';
    return cssColor(portValue(ct, env, i + 1).getColor());
  };
  if (attrStr(attrs, 'appear', 'left') === 'legacy') {
    ctx.strokeStyle = base;
    if (facing === 'north' || facing === 'south') {
      const ySpine = Math.trunc((0 + p.end0Y) / 2);
      ctx.lineWidth = 3;
      drawLine(ctx, 0, 0, 0, ySpine);
      let xi = p.end0X;
      let yi = p.end0Y;
      for (let i = 0; i < info.fanout; i++) {
        ctx.strokeStyle = endColor(i);
        ctx.lineWidth = 3;
        const xSpine = xi + (xi === 0 ? 0 : xi < 0 ? 10 : -10);
        drawLine(ctx, xi, yi, xSpine, ySpine);
        xi += p.ddx;
        yi += p.ddy;
      }
      ctx.fillStyle = base;
      ctx.strokeStyle = base;
      if (info.fanout > 3) {
        ctx.lineWidth = SPINE_WIDTH;
        drawLine(ctx, p.end0X + p.ddx, ySpine, p.end0X + (info.fanout - 2) * p.ddx, ySpine);
      } else {
        fillOval(ctx, -Math.trunc(SPINE_DOT / 2), ySpine - Math.trunc(SPINE_DOT / 2), SPINE_DOT, SPINE_DOT);
      }
    } else {
      const xSpine = Math.trunc((0 + p.end0X) / 2);
      ctx.lineWidth = 3;
      drawLine(ctx, 0, 0, xSpine, 0);
      let xi = p.end0X;
      let yi = p.end0Y;
      for (let i = 0; i < info.fanout; i++) {
        ctx.strokeStyle = endColor(i);
        ctx.lineWidth = 3;
        const ySpine = yi + (yi === 0 ? 0 : yi < 0 ? 10 : -10);
        drawLine(ctx, xi, yi, xSpine, ySpine);
        xi += p.ddx;
        yi += p.ddy;
      }
      ctx.fillStyle = base;
      ctx.strokeStyle = base;
      if (info.fanout >= 3) {
        ctx.lineWidth = SPINE_WIDTH;
        drawLine(ctx, xSpine, p.end0Y + p.ddy, xSpine, p.end0Y + (info.fanout - 2) * p.ddy);
      } else {
        fillOval(ctx, xSpine - Math.trunc(SPINE_DOT / 2), -Math.trunc(SPINE_DOT / 2), SPINE_DOT, SPINE_DOT);
      }
    }
    ctx.lineWidth = 1;
    if (!ghost) drawPortDots(ctx, ct, env);
    return;
  }
  // drawLines
  ctx.lineWidth = 3;
  let x = p.end0X;
  let y = p.end0Y;
  for (let i = 0; i < info.fanout; i++) {
    ctx.strokeStyle = endColor(i);
    drawLine(ctx, x, y, x + p.endSpineDx, y + p.endSpineDy);
    x += p.ddx;
    y += p.ddy;
  }
  ctx.lineWidth = SPINE_WIDTH;
  ctx.strokeStyle = base;
  ctx.fillStyle = base;
  const spine0x = p.spine0X;
  const spine0y = p.spine0Y;
  const spine1x = p.spine1X;
  const spine1y = p.spine1Y;
  if (spine0x === spine1x && spine0y === spine1y) {
    let sx0 = p.end0X + p.endSpineDx;
    let sy0 = p.end0Y + p.endSpineDy;
    let sx1 = sx0 + (info.fanout - 1) * p.ddx;
    let sy1 = sy0 + (info.fanout - 1) * p.ddy;
    if (p.ddx === 0) {
      if (sy0 < sy1) { sy0++; sy1--; } else { sy0--; sy1++; }
      drawLine(ctx, Math.trunc(p.spine1X / 4), 0, sx0, 0);
    } else {
      if (sx0 < sx1) { sx0++; sx1--; } else { sx0--; sx1++; }
      drawLine(ctx, 0, Math.trunc(p.spine1Y / 4), 0, sy0);
    }
    if (info.fanout <= 1) {
      fillOval(ctx, sx0 - Math.trunc(SPINE_DOT / 2), sy0 - Math.trunc(SPINE_DOT / 2), SPINE_DOT, SPINE_DOT);
    } else {
      drawLine(ctx, sx0, sy0, sx1, sy1);
    }
  } else {
    strokePolyline(ctx, [
      [spine0x, spine0y],
      [spine1x, spine1y],
      [Math.trunc(p.spine1X / 4), Math.trunc(p.spine1Y / 4)],
    ]);
  }
  ctx.lineWidth = 1;
  // drawLabels
  const ends: (string | null)[] = new Array(info.fanout + 1).fill(null);
  let curEnd = -1;
  let cur0 = 0;
  for (let i = 0; i <= info.incoming; i++) {
    const bit = i === info.incoming ? -1 : info.bitEnd[i];
    if (bit !== curEnd) {
      const cur1 = i - 1;
      let toAdd: string | null = null;
      if (curEnd > 0) toAdd = cur0 === cur1 ? `${cur0}` : `${cur0}-${cur1}`;
      if (toAdd !== null) {
        const old = ends[curEnd];
        ends[curEnd] = old === null ? toAdd : `${old},${toAdd}`;
      }
      curEnd = bit;
      cur0 = i;
    }
  }
  let lx = p.end0X + p.endSpineDx;
  let ly = p.end0Y + p.endSpineDy;
  let ldx = p.ddx;
  let ldy = p.ddy;
  if (p.textAngle !== 0) {
    const t = -lx; lx = ly; ly = t;
    const t2 = -ldx; ldx = ldy; ldy = t2;
  }
  lx += (p.halign === H_RIGHT ? -1 : 1) * (Math.trunc(SPINE_WIDTH / 2) + 1);
  ly += p.valign === V_TOP ? 0 : -3;
  for (let i = 0; i < info.fanout; i++) {
    const text = ends[i + 1];
    if (text !== null) {
      drawTextRaw(ctx, text, lx, ly, p.halign, p.valign, 'SansSerif plain 7', base);
    }
    lx += ldx;
    ly += ldy;
  }
  if (!ghost) drawPortDots(ctx, ct, env);
}

function paintTunnel(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  const facing = facingOf(attrs, 'west');
  const color = ghost ? ghostColor : '#000';
  const x0 = bds.x, y0 = bds.y, x1 = x0 + bds.w, y1 = y0 + bds.h;
  const mw = 10; // ARROW_MAX_WIDTH / 2
  let xp: number[];
  let yp: number[];
  if (facing === 'north') {
    const yb = y0 + 4;
    if (x1 - x0 <= 20) { xp = [x0, 0, x1, x1, x0]; yp = [yb, y0, yb, y1, y1]; }
    else { xp = [x0, -mw, 0, mw, x1, x1, x0]; yp = [yb, yb, y0, yb, yb, y1, y1]; }
  } else if (facing === 'south') {
    const yb = y1 - 4;
    if (x1 - x0 <= 20) { xp = [x0, x1, x1, 0, x0]; yp = [y0, y0, yb, y1, yb]; }
    else { xp = [x0, x1, x1, mw, 0, -mw, x0]; yp = [y0, y0, yb, y1, yb, yb, yb]; }
  } else if (facing === 'east') {
    const xb = x1 - 4;
    if (y1 - y0 <= 20) { xp = [x0, xb, x1, xb, x0]; yp = [y0, y0, 0, y1, y1]; }
    else { xp = [x0, xb, xb, x1, xb, xb, x0]; yp = [y0, y0, -mw, 0, mw, y1, y1]; }
  } else {
    const xb = x0 + 4;
    if (y1 - y0 <= 20) { xp = [xb, x1, x1, xb, x0]; yp = [y0, y0, y1, y1, 0]; }
    else { xp = [xb, x1, x1, xb, xb, x0, xb]; yp = [y0, y0, y1, y1, mw, 0, -mw]; }
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  strokePolygon(ctx, xp, yp);
  ctx.lineWidth = 1;
  const text = attrStr(attrs, 'label', '');
  if (text) {
    drawTextRaw(
      ctx, text, x0 + Math.trunc(bds.w / 2), y0 + Math.trunc(bds.h / 2),
      H_CENTER, V_CENTER_OVERALL,
      attrStr(attrs, 'labelfont', DEFAULT_FONT) || DEFAULT_FONT, color,
    );
  }
  if (!ghost) drawPortDots(ctx, ct, env);
}

function paintTransistor(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const facing = facingOf(attrs);
  const isP = attrStr(attrs, 'type', 'p') === 'p';
  const flip = (facing === 'south' || facing === 'west') === (attrStr(attrs, 'gate', 'tl') === 'tl');
  const m = flip ? 1 : -1;
  let gateC = ghost ? ghostColor : '#000';
  let inputC = gateC;
  let outputC = gateC;
  let platformC = gateC;
  if (!ghost && env.showState) {
    gateC = cssColor(portValue(ct, env, 2).getColor());
    inputC = cssColor(portValue(ct, env, 1).getColor());
    outputC = cssColor(portValue(ct, env, 0).getColor());
    const out = transistorOutput(isP, portValue(ct, env, 1), portValue(ct, env, 2), widthOf(attrs));
    platformC = cssColor(out.isUnknown() ? UNKNOWN_COLOR : out.getColor());
  }
  ctx.save();
  const rot = -dirRadians(facing);
  if (rot !== 0) ctx.rotate(rot);
  ctx.lineWidth = 3;
  ctx.strokeStyle = outputC;
  drawLine(ctx, 0, 0, -11, 0);
  drawLine(ctx, -11, m * 7, -11, 0);
  ctx.strokeStyle = inputC;
  drawLine(ctx, -40, 0, -29, 0);
  drawLine(ctx, -29, m * 7, -29, 0);
  ctx.strokeStyle = gateC;
  if (isP) {
    drawLine(ctx, -20, m * 20, -20, m * 15);
    ctx.lineWidth = 1;
    strokeOval(ctx, -22, m * 12 - 2, 4, 4);
  } else {
    drawLine(ctx, -20, m * 20, -20, m * 11);
    ctx.lineWidth = 1;
  }
  drawLine(ctx, -10, m * 10, -30, m * 10);
  ctx.strokeStyle = platformC;
  drawLine(ctx, -9, m * 8, -31, m * 8);
  drawLine(ctx, -21, m * 6, -18, m * 3);
  drawLine(ctx, -21, 0, -18, m * 3);
  ctx.restore();
  ctx.lineWidth = 1;
  if (!ghost) drawPortDots(ctx, ct, env);
}

function paintTransmission(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  const facing = facingOf(attrs);
  const flip = (facing === 'south' || facing === 'west') === (attrStr(attrs, 'gate', 'tl') === 'tl');
  let gate0C = ghost ? ghostColor : '#000';
  let gate1C = gate0C;
  let inputC = gate0C;
  let outputC = gate0C;
  let platformC = gate0C;
  if (!ghost && env.showState) {
    gate0C = cssColor(portValue(ct, env, 2).getColor());
    gate1C = gate0C; // Java: gate1 color mistakenly read from GATE0 (kept)
    inputC = cssColor(portValue(ct, env, 1).getColor());
    outputC = cssColor(portValue(ct, env, 0).getColor());
    platformC = cssColor(transmissionOutput(portValue(ct, env, 1), portValue(ct, env, 2), portValue(ct, env, 3), widthOf(attrs)).getColor());
  }
  const degrees = dirDegrees('west') - dirDegrees(facing) + (flip ? 180 : 0);
  const cx = bds.x + bds.w / 2;
  const cy = bds.y + bds.h / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.translate(-bds.w / 2, -bds.h / 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = flip ? inputC : outputC;
  drawLine(ctx, 0, 20, 11, 20);
  drawLine(ctx, 11, 13, 11, 27);
  ctx.strokeStyle = flip ? outputC : inputC;
  drawLine(ctx, 29, 20, 40, 20);
  drawLine(ctx, 29, 13, 29, 27);
  ctx.strokeStyle = gate0C;
  drawLine(ctx, 20, 35, 20, 40);
  ctx.lineWidth = 1;
  strokeOval(ctx, 18, 30, 4, 4);
  drawLine(ctx, 10, 30, 30, 30);
  ctx.lineWidth = 3;
  ctx.strokeStyle = gate1C;
  drawLine(ctx, 20, 9, 20, 0);
  ctx.lineWidth = 1;
  drawLine(ctx, 10, 10, 30, 10);
  ctx.strokeStyle = platformC;
  drawLine(ctx, 9, 12, 31, 12);
  drawLine(ctx, 9, 28, 31, 28);
  if (flip) {
    drawLine(ctx, 18, 17, 21, 20);
    drawLine(ctx, 18, 23, 21, 20);
  } else {
    drawLine(ctx, 22, 17, 19, 20);
    drawLine(ctx, 22, 23, 19, 20);
  }
  ctx.restore();
  ctx.lineWidth = 1;
  if (!ghost) drawPortDots(ctx, ct, env);
}

function paintBitExtender(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  const color = ghost ? ghostColor : '#000';
  strokeRectBounds(ctx, bds, color, 1);
  const type = attrStr(attrs, 'type', 'zero');
  const s0 = type === 'one' ? '1' : type === 'sign' ? 'sign' : type === 'input' ? 'input' : '0';
  const asc = metricsOf(ctx, DEFAULT_FONT_CSS).asc;
  const x = bds.x + Math.trunc(bds.w / 2);
  const y0 = bds.y + Math.trunc((bds.h / 2 + asc) / 2);
  const y1 = bds.y + Math.trunc((3 * bds.h) / 2 + asc) / 2;
  drawTextRaw(ctx, s0, x, y0, H_CENTER, V_BASELINE, DEFAULT_FONT, color);
  drawTextRaw(ctx, 'extend', x, y1, H_CENTER, V_BASELINE, DEFAULT_FONT, color);
  if (!ghost) {
    drawPortLabel(ctx, 0, 0, `${clampWidthNum(attrs.out_width, 16)}`, 'west', '#000');
    drawPortLabel(ctx, -40, 0, `${clampWidthNum(attrs.in_width, 8)}`, 'east', '#000');
    drawPortDots(ctx, ct, env);
  }
}

function clampWidthNum(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.max(1, Math.min(32, Math.round(n))) : fallback;
}

function paintControlled(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const isInverter = ct.def.name === 'Controlled Inverter';
  const facing = facingOf(attrs);
  const bds = controlledBounds(attrs, isInverter);
  const base = ghost ? ghostColor : '#000';
  // Control line stub (line width 3, colored by control port state).
  const defPorts = ct.def.ports(attrs);
  const port2 = ct.ports[2] ?? defPorts[2];
  const leftHanded = attrStr(attrs, 'control', 'right') === 'left';
  const pt1 = translateDir(port2.dx, port2.dy, facing, 0, leftHanded ? 6 : -6);
  ctx.strokeStyle = ghost ? ghostColor : env.showState ? cssColor(portValue(ct, env, 2).getColor()) : '#000';
  ctx.lineWidth = 3;
  drawLine(ctx, port2.dx, port2.dy, pt1.x, pt1.y);
  ctx.lineWidth = 1;
  ctx.strokeStyle = base;
  if (isInverter) {
    paintNotBase(ctx, attrs, base);
  } else {
    paintBufferBase(ctx, attrs, base);
  }
  if (!ghost) {
    drawPortDots(ctx, ct, env);
    const lab = ct.def.label(attrs, undefined);
    if (lab) drawLabelLayout(ctx, lab);
  }
  void bds;
}

function drawTrapezoid(ctx: Ctx, bds: Bounds, facing: Direction, lean: number, colorCss: string): void {
  const x0 = bds.x, x1 = x0 + bds.w, y0 = bds.y, y1 = y0 + bds.h;
  const xp = [x0, x1, x1, x0];
  const yp = [y0, y0, y1, y1];
  if (facing === 'west') { yp[0] += lean; yp[3] -= lean; }
  else if (facing === 'north') { xp[0] += lean; xp[1] -= lean; }
  else if (facing === 'south') { xp[2] -= lean; xp[3] += lean; }
  else { yp[1] += lean; yp[2] -= lean; }
  ctx.strokeStyle = colorCss;
  ctx.lineWidth = 2;
  strokePolygon(ctx, xp, yp);
  ctx.lineWidth = 1;
}

function drawSelectCircle(ctx: Ctx, bds: Bounds, selX: number, selY: number, colorCss: string): void {
  const locDelta = Math.max(bds.w, bds.h) <= 50 ? 8 : 6;
  let cx = selX;
  let cy = selY;
  if (bds.h >= bds.w) {
    cy = selY < bds.y + Math.trunc(bds.h / 2) ? selY + locDelta : selY - locDelta;
  } else {
    cx = selX < bds.x + Math.trunc(bds.w / 2) ? selX + locDelta : selX - locDelta;
  }
  ctx.fillStyle = colorCss;
  fillOval(ctx, cx - 3, cy - 3, 6, 6);
}

function portLocOf(ct: CompTopo, index: number): { dx: number; dy: number } {
  const p = ct.ports[index];
  if (p) return p;
  const pd = ct.def.ports(ct.comp.attrs)[index];
  return pd ? { dx: pd.dx, dy: pd.dy } : { dx: 0, dy: 0 };
}

function paintPlexerCommon(
  ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string,
  opts: {
    text: string;
    trapezoidFacing: Direction;
    lean: number;
    zeroPos: { x: number; y: number; halign: number } | null;
    thickWires: (dx: number, dy: number) => void;
  },
): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  const color = ghost ? ghostColor : '#000';
  if (ghost) {
    drawTrapezoid(ctx, bds, opts.trapezoidFacing, opts.lean, ghostColor);
    return;
  }
  // thick select/enable stubs are drawn by the caller-specific callback first
  const selW = clampWidthNum(attrs.select, 1);
  const vertical = facingOf(attrs) === 'north' || facingOf(attrs) === 'south';
  const selMult = attrStr(attrs, 'selloc', 'bl') === 'bl' ? 1 : -1;
  void vertical;
  void selMult;
  void selW;
  opts.thickWires(selMult, vertical ? 1 : 0);
  const selIdx = ct.def.kind === 'decoder'
    ? 1 << clampWidthNum(attrs.select, 1)
    : (1 << clampWidthNum(attrs.select, 1));
  const selLoc = portLocOf(ct, selIdx);
  drawSelectCircle(ctx, bds, selLoc.dx, selLoc.dy, '#d3d3d3');
  if (opts.zeroPos) {
    drawTextRaw(ctx, '0', opts.zeroPos.x, opts.zeroPos.y, opts.zeroPos.halign, V_BASELINE, DEFAULT_FONT, '#808080');
  }
  drawTrapezoid(ctx, bds, opts.trapezoidFacing, opts.lean, '#000');
  drawCenteredText(ctx, opts.text, bds.x + Math.trunc(bds.w / 2), bds.y + Math.trunc(bds.h / 2), DEFAULT_FONT, '#000');
  void color;
  drawPortDots(ctx, ct, env);
}

function paintMultiplexer(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const facing = facingOf(attrs);
  const bds = ct.def.bounds(attrs);
  const inputs = 1 << clampWidthNum(attrs.select, 1);
  const enable = attrBool(attrs, 'enable', true);
  const selMult = attrStr(attrs, 'selloc', 'bl') === 'bl' ? 1 : -1;
  const vertical = facing !== 'north' && facing !== 'south';
  const dx = vertical ? 0 : -selMult;
  const dy = vertical ? selMult : 0;
  let zeroPos: { x: number; y: number; halign: number };
  if (facing === 'west') zeroPos = { x: bds.x + bds.w - 3, y: bds.y + 15, halign: H_RIGHT };
  else if (facing === 'north') zeroPos = { x: bds.x + 10, y: bds.y + bds.h - 2, halign: H_CENTER };
  else if (facing === 'south') zeroPos = { x: bds.x + 10, y: bds.y + 12, halign: H_CENTER };
  else zeroPos = { x: bds.x + 3, y: bds.y + 15, halign: H_LEFT };
  paintPlexerCommon(ctx, comp, ct, env, ghost, ghostColor, {
    text: 'MUX',
    trapezoidFacing: facing,
    lean: clampWidthNum(attrs.select, 1) === 1 ? 10 : 20,
    zeroPos,
    thickWires: () => {
      if (ghost) return;
      ctx.lineWidth = 3;
      if (inputs === 2) {
        const pt = portLocOf(ct, inputs);
        ctx.strokeStyle = env.showState ? cssColor(portValue(ct, env, inputs).getColor()) : '#000';
        drawLine(ctx, pt.dx - 2 * dx, pt.dy - 2 * dy, pt.dx, pt.dy);
      }
      if (enable) {
        const en = portLocOf(ct, inputs + 1);
        ctx.strokeStyle = env.showState ? cssColor(portValue(ct, env, inputs + 1).getColor()) : '#000';
        const len = inputs === 2 ? 6 : 4;
        drawLine(ctx, en.dx - len * dx, en.dy - len * dy, en.dx, en.dy);
      }
      ctx.lineWidth = 1;
    },
  });
}

function paintDemultiplexer(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const facing = facingOf(attrs);
  const bds = ct.def.bounds(attrs);
  const outputs = 1 << clampWidthNum(attrs.select, 1);
  const enable = attrBool(attrs, 'enable', true);
  const selMult = attrStr(attrs, 'selloc', 'bl') === 'bl' ? 1 : -1;
  const vertical = facing === 'north' || facing === 'south';
  const dx = vertical ? selMult : 0;
  const dy = vertical ? 0 : -selMult;
  let zeroPos: { x: number; y: number; halign: number };
  if (facing === 'west') zeroPos = { x: bds.x + 3, y: bds.y + 15, halign: H_LEFT };
  else if (facing === 'north') zeroPos = { x: bds.x + 10, y: bds.y + bds.h - 2, halign: H_CENTER };
  else if (facing === 'south') zeroPos = { x: bds.x + 10, y: bds.y + 12, halign: H_CENTER };
  else zeroPos = { x: bds.x + bds.w - 3, y: bds.y + 15, halign: H_RIGHT };
  paintPlexerCommon(ctx, comp, ct, env, ghost, ghostColor, {
    text: 'DMX',
    trapezoidFacing: oppositeDir(facing),
    lean: clampWidthNum(attrs.select, 1) === 1 ? 10 : 20,
    zeroPos,
    thickWires: () => {
      if (ghost) return;
      ctx.lineWidth = 3;
      if (outputs === 2) {
        const sel = portLocOf(ct, outputs);
        ctx.strokeStyle = env.showState ? cssColor(portValue(ct, env, outputs).getColor()) : '#000';
        drawLine(ctx, sel.dx, sel.dy, sel.dx + 2 * dx, sel.dy + 2 * dy);
      }
      if (enable) {
        const en = portLocOf(ct, outputs + 1);
        ctx.strokeStyle = env.showState ? cssColor(portValue(ct, env, outputs + 1).getColor()) : '#000';
        const len = outputs === 2 ? 6 : 4;
        drawLine(ctx, en.dx, en.dy, en.dx + len * dx, en.dy + len * dy);
      }
      ctx.lineWidth = 1;
    },
  });
}

function paintDecoder(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const facing = facingOf(attrs);
  const bds = ct.def.bounds(attrs);
  const outputs = 1 << clampWidthNum(attrs.select, 1);
  const enable = attrBool(attrs, 'enable', true);
  const selMult = attrStr(attrs, 'selloc', 'bl') === 'tr' ? -1 : 1;
  const vertical = facing === 'north' || facing === 'south';
  const dx = vertical ? selMult : 0;
  const dy = vertical ? 0 : -selMult;
  let zeroPos: { x: number; y: number; halign: number };
  if (facing === 'west') zeroPos = { x: bds.x + 3, y: bds.y + 15, halign: H_LEFT };
  else if (facing === 'north') zeroPos = { x: bds.x + 10, y: bds.y + 15, halign: H_CENTER };
  else if (facing === 'south') zeroPos = { x: bds.x + 10, y: bds.y + bds.h - 3, halign: H_CENTER };
  else zeroPos = { x: bds.x + bds.w - 3, y: bds.y + 15, halign: H_RIGHT };
  paintPlexerCommon(ctx, comp, ct, env, ghost, ghostColor, {
    text: 'Decd',
    trapezoidFacing: oppositeDir(facing),
    lean: outputs === 2 ? 10 : 20,
    zeroPos,
    thickWires: () => {
      if (ghost) return;
      ctx.lineWidth = 3;
      if (outputs === 2) {
        const pt = portLocOf(ct, outputs);
        ctx.strokeStyle = env.showState ? cssColor(portValue(ct, env, outputs).getColor()) : '#000';
        drawLine(ctx, pt.dx, pt.dy, pt.dx + 2 * dx, pt.dy + 2 * dy);
      }
      if (enable) {
        const en = portLocOf(ct, outputs + 1);
        ctx.strokeStyle = env.showState ? cssColor(portValue(ct, env, outputs + 1).getColor()) : '#000';
        const len = outputs === 2 ? 6 : 4;
        drawLine(ctx, en.dx, en.dy, en.dx + len * dx, en.dy + len * dy);
      }
      ctx.lineWidth = 1;
    },
  });
}

function paintPriorityEncoder(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  const facing = facingOf(attrs);
  const color = ghost ? ghostColor : '#000';
  strokeRectBounds(ctx, bds, color, 1);
  if (ghost) return;
  let x0: number, y0: number, halign: number;
  if (facing === 'west') { x0 = bds.x + bds.w - 3; y0 = bds.y + 15; halign = H_RIGHT; }
  else if (facing === 'north') { x0 = bds.x + 10; y0 = bds.y + bds.h - 2; halign = H_CENTER; }
  else if (facing === 'south') { x0 = bds.x + 10; y0 = bds.y + 12; halign = H_CENTER; }
  else { x0 = bds.x + 3; y0 = bds.y + 15; halign = H_LEFT; }
  drawTextRaw(ctx, '0', x0, y0, halign, V_BASELINE, DEFAULT_FONT, '#808080');
  drawCenteredText(ctx, 'Pri', bds.x + Math.trunc(bds.w / 2), bds.y + Math.trunc(bds.h / 2), DEFAULT_FONT, '#000');
  drawPortDots(ctx, ct, env);
}

function paintBitSelector(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const bds = ct.def.bounds(comp.attrs);
  drawTrapezoid(ctx, bds, facingOf(comp.attrs), 9, ghost ? ghostColor : '#000');
  if (ghost) return;
  drawCenteredText(ctx, 'Sel', bds.x + Math.trunc(bds.w / 2), bds.y + Math.trunc(bds.h / 2), DEFAULT_FONT, '#000');
  drawPortDots(ctx, ct, env);
}

function paintArith(
  ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string,
): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  const color = ghost ? ghostColor : '#000';
  strokeRectBounds(ctx, bds, color, 1);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  switch (ct.def.kind) {
    case 'adder':
      drawLine(ctx, -15, 0, -5, 0);
      drawLine(ctx, -10, -5, -10, 5);
      break;
    case 'subtractor':
      drawLine(ctx, -15, 0, -5, 0);
      break;
    case 'multiplier':
      drawLine(ctx, -15, -5, -5, 5);
      drawLine(ctx, -15, 5, -5, -5);
      break;
    case 'divider':
      fillOval(ctx, -12, -7, 4, 4);
      drawLine(ctx, -15, 0, -5, 0);
      fillOval(ctx, -12, 3, 4, 4);
      break;
    case 'bit-adder':
      drawLine(ctx, -12, -5, -12, 5);
      drawLine(ctx, -8, -5, -8, 5);
      drawLine(ctx, -15, -2, -5, -2);
      drawLine(ctx, -15, 2, -5, 2);
      break;
    case 'shifter': {
      const shiftType = attrStr(attrs, 'shift', 'll');
      const x = -15;
      const y = 0;
      const arrow = (ax: number, d: number) => {
        fillPolygon(ctx, [ax + d, ax, ax + d], [y + d, y, y - d]);
      };
      if (shiftType === 'lr') {
        ctx.fillRect(x, y - 1, 8, 3);
        arrow(x + 10, -4);
      } else if (shiftType === 'ar') {
        ctx.fillRect(x, y - 1, 2, 3);
        ctx.fillRect(x + 3, y - 1, 5, 3);
        arrow(x + 10, -4);
      } else if (shiftType === 'rr') {
        ctx.fillRect(x, y - 1, 5, 3);
        ctx.fillRect(x + 8, y - 7, 2, 8);
        ctx.fillRect(x, y - 7, 2, 8);
        ctx.fillRect(x, y - 7, 10, 2);
        arrow(x + 8, -4);
      } else if (shiftType === 'rl') {
        ctx.fillRect(x + 6, y - 1, 4, 3);
        ctx.fillRect(x + 8, y - 7, 2, 8);
        ctx.fillRect(x, y - 7, 2, 8);
        ctx.fillRect(x, y - 7, 10, 2);
        arrow(x + 3, 4);
      } else {
        ctx.fillRect(x + 2, y - 1, 8, 3);
        arrow(x, 4);
      }
      break;
    }
    default:
      break;
  }
  ctx.lineWidth = 1;
  if (!ghost) {
    drawPortDots(ctx, ct, env);
    const labelColor = '#000';
    if (ct.def.kind === 'adder' || ct.def.kind === 'multiplier') {
      drawPortLabel(ctx, -20, -20, 'c in', 'north', labelColor);
      drawPortLabel(ctx, -20, 20, 'c out', 'south', labelColor);
    } else if (ct.def.kind === 'subtractor') {
      drawPortLabel(ctx, -20, -20, 'b in', 'north', labelColor);
      drawPortLabel(ctx, -20, 20, 'b out', 'south', labelColor);
    } else if (ct.def.kind === 'divider') {
      drawPortLabel(ctx, -20, -20, 'upper', 'north', labelColor);
      drawPortLabel(ctx, -20, 20, 'rem', 'south', labelColor);
    } else if (ct.def.kind === 'negator') {
      drawTextRaw(ctx, '-x', -3, 0, H_RIGHT, V_CENTER, DEFAULT_FONT, labelColor);
    } else if (ct.def.kind === 'comparator') {
      drawTextRaw(ctx, '>', -3, -10, H_RIGHT, V_CENTER, DEFAULT_FONT, labelColor);
      drawTextRaw(ctx, '=', -3, 0, H_RIGHT, V_CENTER, DEFAULT_FONT, labelColor);
      drawTextRaw(ctx, '<', -3, 10, H_RIGHT, V_CENTER, DEFAULT_FONT, labelColor);
    } else if (ct.def.kind === 'bit-finder') {
      const type = attrStr(attrs, 'type', 'low1');
      const mid = type === 'high0' || type === 'high1' ? 'high' : 'low';
      const bot = type === 'low0' || type === 'high0' ? '0' : '1';
      const cx = bds.x + Math.trunc(bds.w / 2);
      drawCenteredText(ctx, 'find', cx, bds.y + 8, DEFAULT_FONT, labelColor);
      drawCenteredText(ctx, mid, cx, bds.y + 20, DEFAULT_FONT, labelColor);
      drawCenteredText(ctx, bot, cx, bds.y + 32, DEFAULT_FONT, labelColor);
    }
  }
}

function regLikeState(
  ctx: Ctx, bds: Bounds, value: number, width: number, showState: boolean, color: string,
): { a: string; b: string | null } {
  void ctx;
  if (showState) {
    const str = toHexString(width, value);
    if (str.length <= 4) return { a: str, b: null };
    const split = str.length - 4;
    return { a: str.slice(0, split), b: str.slice(split) };
  }
  void color;
  return { a: '', b: null };
}

function paintRegisterLike(
  ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string,
): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  const color = ghost ? ghostColor : '#000';
  strokeRectBounds(ctx, bds, color, 1);
  if (ghost) return;
  const lab = ct.def.label(attrs, undefined);
  if (lab) drawLabelLayout(ctx, lab);
  const mem = compMemory(env.memory, comp.id);
  const w = widthOf(attrs);
  const kind = ct.def.kind;
  let a: string;
  let b: string | null = null;
  if (kind === 'random') {
    if (env.showState) {
      const r = regLikeState(ctx, bds, mem?.rand?.value ?? 0, w, true, color);
      a = r.a;
      b = r.b;
    } else {
      a = '';
    }
    drawPortLabel(ctx, 0, 0, 'Q', 'west', '#000');
    drawPortDots(ctx, ct, env);
    drawClockMark(ctx, -30, -10, 'east', '#000');
  } else {
    const val = mem?.regInt ?? 0;
    if (env.showState) {
      const r = regLikeState(ctx, bds, val, w, true, color);
      a = r.a;
      b = r.b;
      drawPortLabel(ctx, -30, 0, 'D', 'east', '#000');
      drawPortLabel(ctx, 0, 0, 'Q', 'west', '#000');
    } else {
      a = kind === 'counter' ? 'ctr' : 'reg';
      b = `(${w}b)`;
    }
    drawPortDots(ctx, ct, env);
    drawPortLabel(ctx, -10, 20, '0', 'south', '#808080');
    if (kind === 'register') drawPortLabel(ctx, -30, 10, 'en', 'east', '#808080');
    else drawPortLabel(ctx, -30, 10, 'ct', 'east', '#808080');
    drawClockMark(ctx, -20, 20, 'north', '#000');
  }
  if (a) {
    if (b === null) {
      drawTextRaw(ctx, a, bds.x + 15, bds.y + 4, H_CENTER, V_TOP, DEFAULT_FONT, '#000');
    } else {
      drawTextRaw(ctx, a, bds.x + 15, bds.y + 3, H_CENTER, V_TOP, DEFAULT_FONT, '#000');
      drawTextRaw(ctx, b, bds.x + 15, bds.y + 15, H_CENTER, V_TOP, DEFAULT_FONT, '#000');
    }
  }
}

function paintFlipFlop(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  const color = ghost ? ghostColor : '#000';
  strokeRectBounds(ctx, bds, color, 1);
  if (ghost) return;
  const lab = ct.def.label(attrs, undefined);
  if (lab) drawLabelLayout(ctx, lab);
  const n = ct.ports.length - 6;
  if (env.showState) {
    const mem = compMemory(env.memory, comp.id);
    const cur = mem?.seqValue ?? Value.FALSE;
    ctx.fillStyle = cssColor(cur.getColor());
    fillOval(ctx, -26, 4, 13, 13);
    drawCenteredText(ctx, cur.toDisplayString(), -19, 9, DEFAULT_FONT, '#fff');
  }
  drawPortLabel(ctx, -10, 30, '0', 'south', '#808080');
  drawPortLabel(ctx, -30, 30, '1', 'south', '#808080');
  drawPortLabel(ctx, -20, 30, 'en', 'south', '#808080');
  const names = ct.def.name === 'D Flip-Flop' ? ['D']
    : ct.def.name === 'T Flip-Flop' ? ['T']
    : ct.def.name === 'J-K Flip-Flop' ? ['J', 'K'] : ['S', 'R'];
  for (let i = 0; i < n; i++) {
    const p = ct.ports[i];
    if (p) drawPortLabel(ctx, p.dx, p.dy, names[i] ?? '', 'east', '#000');
  }
  const clockPort = ct.ports[n];
  if (clockPort) drawClockMark(ctx, clockPort.dx, clockPort.dy, 'east', '#000');
  drawPortLabel(ctx, 0, 0, 'Q', 'west', '#000');
  drawPortDots(ctx, ct, env);
}

function paintShiftRegister(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  const color = ghost ? ghostColor : '#000';
  strokeRectBounds(ctx, bds, color, 1);
  if (ghost) return;
  const lab = ct.def.label(attrs, undefined);
  if (lab) drawLabelLayout(ctx, lab);
  const parallel = attrBool(attrs, 'parallel', true);
  const w = widthOf(attrs);
  const len = Math.max(1, Math.min(32, Math.round(attrNum(attrs, 'length', 8))));
  const mem = compMemory(env.memory, comp.id);
  if (parallel && !env.showState) {
    const cx = bds.x + Math.trunc(bds.w / 2);
    if (!attrStr(attrs, 'label', '')) {
      drawCenteredText(ctx, 'shift reg', cx, bds.y + Math.trunc(bds.h / 4), DEFAULT_FONT, '#000');
    }
    drawCenteredText(ctx, `${len}x${w}`, cx, bds.y + Math.trunc((3 * bds.h) / 4), DEFAULT_FONT, '#000');
  }
  if (parallel && env.showState && w <= 4) {
    const vals = mem?.shiftVals;
    const pos = mem?.shiftPos ?? 0;
    let y = bds.y;
    if (!attrStr(attrs, 'label', '')) y += Math.trunc(bds.h / 2);
    else y += Math.trunc((3 * bds.h) / 4);
    let x = bds.x + 20;
    for (let i = 0; i < len; i++) {
      let s = '0'.repeat(Math.max(1, Math.ceil(w / 4)));
      if (vals && vals.length === len) {
        let idx = pos + (len - 1 - i);
        if (idx >= len) idx -= len;
        s = vals[idx].toHexString();
      }
      drawCenteredText(ctx, s, x, y, DEFAULT_FONT, '#000');
      x += 10;
    }
    const stage = mem?.pokeStage;
    if (stage !== undefined && stage >= 0 && stage < len) {
      ctx.strokeStyle = '#ff0000';
      ctx.lineWidth = 1;
      ctx.strokeRect(bds.x + 15 + stage * 10, y - 6, 10, 13);
    }
  }
  drawPortDots(ctx, ct, env);
  drawClockMark(ctx, 0, 10, 'east', '#000');
}

function memSizeLabel(aw: number, isRom: boolean): string {
  const bytes = 2 ** aw;
  const suffix = isRom ? 'ROM' : 'RAM';
  if (aw >= 20) return `${bytes >> 20}MB ${suffix}`;
  if (aw >= 10) return `${bytes >> 10}KB ${suffix}`;
  return `${bytes}B ${suffix}`;
}

function paintMem(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  const isRom = ct.def.kind === 'rom';
  const color = ghost ? ghostColor : '#000';
  strokeRectBounds(ctx, bds, color, 1);
  if (ghost) return;
  const aw = memAddrBits(attrs);
  const dw = memDataBits(attrs);
  const mem = compMemory(env.memory, comp.id);
  if (env.showState) {
    const cols = memDisplayColumns(aw, dw);
    const boxX = bds.x + (aw <= 12 ? 40 : 60);
    const boxY = bds.y + 5;
    const boxW = aw <= 12 ? 80 : 65;
    const boxH = 60;
    strokeRectBounds(ctx, { x: boxX, y: boxY, w: boxW, h: boxH }, '#000', 1);
    const entryW = Math.floor(boxW / cols);
    const scroll = mem?.memScroll ?? 0;
    const last = 2 ** aw - 1;
    let map: MemMap = mem?.memMap ?? new Map();
    if (isRom) {
      const parsed = parseMemContents(attrStr(attrs, 'contents', ''));
      map = parsed?.map ?? new Map();
    }
    const current = mem?.memCurrent ?? -1;
    for (let row = 0; row < 4; row++) {
      let addr = Math.floor(scroll / cols) * cols + cols * row;
      const x0 = boxX;
      const y = boxY + 15 * row;
      if (addr <= last) {
        drawTextRaw(ctx, toHexString(aw, addr), x0 - 2, y + 12, H_RIGHT, V_BASELINE, DEFAULT_FONT, '#808080');
      }
      let x = x0;
      for (let col = 0; col < cols && addr <= last; col++) {
        const val = memGet(map, addr);
        const text = toHexString(dw, val);
        if (addr === current) {
          ctx.fillStyle = '#000';
          ctx.fillRect(x, y, entryW, 15);
          drawTextRaw(ctx, text, x + Math.trunc(entryW / 2), y + 12, H_CENTER, V_BASELINE, DEFAULT_FONT, '#fff');
        } else {
          drawTextRaw(ctx, text, x + Math.trunc(entryW / 2), y + 12, H_CENTER, V_BASELINE, DEFAULT_FONT, '#000');
        }
        addr++;
        x += entryW;
      }
    }
    const cursor = mem?.memCursor ?? -1;
    if (cursor >= 0) {
      const r = memEntryRect(attrs, scroll, cursor);
      ctx.strokeStyle = '#ff0000';
      ctx.lineWidth = 1;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    }
  } else {
    drawCenteredText(
      ctx, memSizeLabel(aw, isRom),
      bds.x + Math.trunc(bds.w / 2), bds.y + Math.trunc(bds.h / 2), DEFAULT_FONT, '#000',
    );
  }
  drawPortLabel(ctx, 0, 0, 'D', 'west', '#000');
  drawPortLabel(ctx, -140, 0, 'A', 'east', '#000');
  drawPortLabel(ctx, -90, 40, 'sel', 'south', '#808080');
  drawPortDots(ctx, ct, env);
  if (!isRom) {
    drawPortLabel(ctx, -50, 40, 'ld', 'south', '#808080');
    drawPortLabel(ctx, -30, 40, 'clr', 'south', '#808080');
    if (attrStr(attrs, 'bus', 'combined') !== 'asynch') drawClockMark(ctx, -70, 40, 'north', '#000');
    if (attrStr(attrs, 'bus', 'combined') === 'separate') {
      drawPortLabel(ctx, -110, 40, 'str', 'south', '#808080');
      drawPortLabel(ctx, -140, 20, 'D', 'east', '#000');
    }
  }
}

function paintJoystick(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  ctx.strokeStyle = ghost ? ghostColor : '#000';
  ctx.lineWidth = ghost ? 2 : 1;
  strokeRoundRect(ctx, -30, -10, 30, 30, 8);
  if (ghost) return;
  strokeRoundRect(ctx, -28, -8, 26, 26, 4);
  const mem = compMemory(env.memory, comp.id);
  const bx = -15 + (mem?.joyX ?? 0);
  const by = 5 + (mem?.joyY ?? 0);
  const ball = attrRgba(attrs, 'color', '#ff0000');
  ctx.fillStyle = env.showState ? rgbaCss(ball) : rgbaCss(averageGray(ball));
  fillOval(ctx, bx - 4, by - 4, 8, 8);
  ctx.strokeStyle = '#000';
  strokeOval(ctx, bx - 4, by - 4, 8, 8);
  drawPortDots(ctx, ct, env);
}

function paintKeyboard(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  const color = ghost ? ghostColor : '#000';
  drawClockMark(ctx, 0, 0, 'east', color);
  strokeRectBounds(ctx, bds, color, 1);
  if (ghost) return;
  drawPortDots(ctx, ct, env);
  const mono = '12px "Courier New", Consolas, monospace';
  const mem = compMemory(env.memory, comp.id);
  if (env.showState) {
    const raw = mem?.kbdBuf ?? '';
    let str = '';
    for (const ch of raw) {
      const code = ch.charCodeAt(0);
      str += code < 32 || code === 127 ? ' ' : ch;
    }
    const cursor = Math.min(mem?.kbdCursor ?? str.length, str.length);
    ctx.font = mono;
    const fm = metricsOf(ctx, mono);
    const cw = Math.max(1, ctx.measureText('m').width);
    const maxChars = Math.max(1, Math.floor((145 - 16) / cw));
    let start = 0;
    if (str.length > maxChars) {
      start = Math.max(0, Math.min(cursor, str.length - maxChars));
      if (cursor >= start + maxChars) start = cursor - maxChars + 1;
    }
    const shown = str.slice(start, start + maxChars);
    const x0 = bds.x + 8;
    const ys = bds.y + Math.trunc((25 + fm.asc) / 2);
    ctx.fillStyle = '#000';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(shown, x0, ys);
    const cx = x0 + Math.round(cw * Math.max(0, cursor - start));
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1;
    drawLine(ctx, cx, ys - fm.asc, cx, ys);
  } else {
    const buflen = Math.max(1, Math.round(attrNum(attrs, 'buflen', 32)));
    const text = `keyboard (buffer cap. ${buflen})`;
    ctx.font = DEFAULT_FONT_CSS;
    const fm = metricsOf(ctx, DEFAULT_FONT_CSS);
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = '#000';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, bds.x + Math.trunc((145 - tw) / 2), bds.y + Math.trunc((25 + fm.asc) / 2));
  }
}

function paintSevenBase(
  ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string,
): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  if (ghost) {
    strokeRectBounds(ctx, bds, ghostColor, 2);
    return;
  }
  const bg = attrRgba(attrs, 'bg', '#ffffff00');
  if (bg.a > 0) {
    ctx.fillStyle = rgbaCss(bg);
    ctx.fillRect(bds.x, bds.y, bds.w, bds.h);
  }
  strokeRectBounds(ctx, bds, '#000', 1);
  let summary: number;
  if (!env.showState) {
    summary = 0;
  } else if (ct.def.kind === 'hex-digit') {
    const mem = compMemory(env.memory, comp.id);
    summary = mem?.segSummary ?? hexDigitSummary(portValue(ct, env, 0).toIntValue(), portValue(ct, env, 1) === Value.TRUE);
  } else {
    summary = 0;
    for (let i = 0; i < 8; i++) if (portValue(ct, env, i) === Value.TRUE) summary |= 1 << i;
  }
  const active = ct.def.kind === 'seven-segment' ? attrBool(attrs, 'active', true) : true;
  const desired = active ? 1 : 0;
  const on = attrRgba(attrs, 'color', '#f00000');
  const off = attrRgba(attrs, 'offcolor', '#dcdcdc');
  const x = bds.x + 5;
  const y = bds.y;
  for (let i = 0; i <= 7; i++) {
    let css: string;
    if (!env.showState) css = '#404040';
    else css = rgbaCss(((summary >> i) & 1) === desired ? on : off);
    ctx.fillStyle = css;
    if (i < 7) {
      const seg = SEVEN_SEGMENTS[i];
      ctx.fillRect(x + seg.x, y + seg.y, seg.w, seg.h);
    } else {
      fillOval(ctx, x + 28, y + 48, 5, 5);
    }
  }
  drawPortDots(ctx, ct, env);
}

function paintDotMatrix(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  const rows = dotMatrixRows(attrs);
  const cols = dotMatrixCols(attrs);
  const mem = compMemory(env.memory, comp.id) ?? { comps: {}, ticks: 0 } as never;
  const memObj = (compMemory(env.memory, comp.id) ?? {}) as { dotGrid?: Value[]; dotPersist?: number[] };
  void mem;
  const square = attrStr(attrs, 'dotshape', 'square') !== 'circle';
  const on = attrRgba(attrs, 'color', '#00ff00');
  const off = attrRgba(attrs, 'offcolor', '#404040');
  const tick = env.memory.ticks ?? 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = bds.x + 10 * i;
      const y = bds.y + 10 * j;
      if (env.showState && !ghost) {
        const val = dotCellValue(memObj as never, j, i, cols, tick);
        if (val === Value.TRUE) ctx.fillStyle = rgbaCss(on);
        else if (val === Value.FALSE) ctx.fillStyle = rgbaCss(off);
        else ctx.fillStyle = cssColor(ERROR_COLOR);
        if (square) ctx.fillRect(x, y, 10, 10);
        else fillOval(ctx, x + 1, y + 1, 8, 8);
      } else {
        ctx.fillStyle = ghost ? ghostColor : '#808080';
        fillOval(ctx, x + 1, y + 1, 8, 8);
      }
    }
  }
  ctx.strokeStyle = ghost ? ghostColor : '#000';
  ctx.lineWidth = 2;
  ctx.strokeRect(bds.x, bds.y, bds.w, bds.h);
  ctx.lineWidth = 1;
  if (!ghost) drawPortDots(ctx, ct, env);
}

function paintTty(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const bds = ct.def.bounds(attrs);
  const color = ghost ? ghostColor : '#000';
  if (!ghost) drawClockMark(ctx, 0, 0, 'east', '#000');
  if (ghost) {
    ctx.strokeStyle = ghostColor;
    ctx.lineWidth = 2;
    strokeRoundRect(ctx, bds.x, bds.y, bds.w, bds.h, Math.min(10, bds.w / 2));
    return;
  }
  const bg = attrRgba(attrs, 'bg', '#00000040');
  if (bg.a > 0) {
    ctx.fillStyle = rgbaCss(bg);
    roundRectPath(ctx, bds.x, bds.y, bds.w, bds.h, 10);
    ctx.fill();
  }
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 2;
  strokeRoundRect(ctx, bds.x, bds.y, bds.w, bds.h, 10);
  ctx.lineWidth = 1;
  drawPortDots(ctx, ct, env);
  const rows = Math.max(1, Math.min(48, Math.round(attrNum(attrs, 'rows', 8))));
  const cols = Math.max(1, Math.min(120, Math.round(attrNum(attrs, 'cols', 32))));
  const mono = '12px "Courier New", Consolas, monospace';
  if (env.showState) {
    const mem = compMemory(env.memory, comp.id);
    const committed = mem?.ttyCommitted ?? [];
    const lastRow = mem?.ttyLastRow ?? '';
    const curRow = Math.min(mem?.ttyRow ?? 0, rows - 1);
    ctx.font = mono;
    const fm = metricsOf(ctx, mono);
    const textColor = rgbaCss(attrRgba(attrs, 'color', '#000000'));
    const x = bds.x + 5;
    let y = bds.y + 5 + Math.trunc((15 + fm.asc) / 2);
    ctx.fillStyle = textColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    for (let i = 0; i < rows; i++) {
      const rowText = i < curRow ? (committed[i] ?? '') : i === curRow ? lastRow : '';
      ctx.fillText(rowText, x, y);
      if (i === curRow) {
        const x0 = x + ctx.measureText(rowText).width;
        ctx.strokeStyle = textColor;
        drawLine(ctx, x0, y - fm.asc, x0, y);
      }
      y += 15;
    }
  } else {
    let text = `TTY (${rows} rows, ${cols} cols)`;
    ctx.font = DEFAULT_FONT_CSS;
    const fm = metricsOf(ctx, DEFAULT_FONT_CSS);
    let tw = ctx.measureText(text).width;
    if (tw + 5 > bds.w) {
      text = 'TTY';
      tw = ctx.measureText(text).width;
    }
    ctx.fillStyle = '#000';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, bds.x + Math.trunc((bds.w - tw) / 2), bds.y + Math.trunc((bds.h + fm.asc) / 2));
  }
  void color;
  void cols;
}

/** Bounding box of one appearance shape (anchor-relative). */
export function appearShapeBBox(s: AppearShape): Bounds {
  switch (s.type) {
    case 'rect':
    case 'oval':
      return {
        x: Math.min(s.x, s.x + s.w), y: Math.min(s.y, s.y + s.h),
        w: Math.abs(s.w), h: Math.abs(s.h),
      };
    case 'port':
      return { x: s.x - 4, y: s.y - 4, w: 8, h: 8 };
    case 'text': {
      const fs = s.fontSize ?? 10;
      const tw = (s.text ?? '').length * fs * 0.6;
      const x = s.textAnchor === 'end' ? s.x - tw : s.textAnchor === 'center' ? s.x - tw / 2 : s.x;
      return { x, y: s.y - fs, w: tw, h: fs * 1.2 };
    }
    case 'line':
    case 'poly': {
      const pts = s.points ?? [[s.x, s.y]];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of pts) {
        x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]);
        x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
      }
      return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
    }
    case 'path': {
      const nums = (s.d ?? '').match(/-?\d+(?:\.\d+)?/g) ?? [];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i + 1 < nums.length; i += 2) {
        x0 = Math.min(x0, Number(nums[i])); y0 = Math.min(y0, Number(nums[i + 1]));
        x1 = Math.max(x1, Number(nums[i])); y1 = Math.max(y1, Number(nums[i + 1]));
      }
      if (!Number.isFinite(x0)) return { x: s.x, y: s.y, w: 1, h: 1 };
      return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
    }
  }
}

function execSvgPath(ctx: Ctx, d: string): void {
  const tokens = d.match(/[MLQCHVZmlqchvz]|-?\d+(?:\.\d+)?/g) ?? [];
  ctx.beginPath();
  let cmd = 'M';
  let i = 0;
  let first = true;
  const num = (): number => Number(tokens[i++] ?? 0);
  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[MLQCHVZmlqchvz]$/.test(t)) {
      cmd = t.toUpperCase();
      i++;
      if (cmd === 'Z') {
        ctx.closePath();
        continue;
      }
    }
    if (cmd === 'M') {
      const x = num();
      const y = num();
      if (first) { ctx.moveTo(x, y); first = false; }
      else ctx.lineTo(x, y);
    } else if (cmd === 'L') {
      ctx.lineTo(num(), num());
    } else if (cmd === 'Q') {
      const cx = num(), cy = num(), x = num(), y = num();
      ctx.quadraticCurveTo(cx, cy, x, y);
    } else if (cmd === 'C') {
      const c1x = num(), c1y = num(), c2x = num(), c2y = num(), x = num(), y = num();
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, x, y);
    } else if (cmd === 'H') {
      ctx.lineTo(num(), 0);
    } else if (cmd === 'V') {
      ctx.lineTo(0, num());
    } else {
      break;
    }
  }
}

function appearStrokeCss(s: AppearShape, ghost: boolean, ghostColor: string): string {
  if (ghost) return ghostColor;
  if (!s.stroke || s.stroke === 'none') return '#000';
  return colorCssOf(s.stroke, '#000000');
}

function paintAppearShape(ctx: Ctx, s: AppearShape, ghost: boolean, ghostColor: string): void {
  const strokeCss = appearStrokeCss(s, ghost, ghostColor);
  const hasFill = !!s.fill && s.fill !== 'none';
  ctx.lineWidth = s.sw ?? 1;
  ctx.strokeStyle = strokeCss;
  if (hasFill && !ghost) ctx.fillStyle = colorCssOf(s.fill!, '#000000');
  switch (s.type) {
    case 'rect':
      if (hasFill && !ghost) ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.strokeRect(s.x, s.y, s.w, s.h);
      break;
    case 'oval':
      if (hasFill && !ghost) fillOval(ctx, s.x, s.y, s.w, s.h);
      strokeOval(ctx, s.x, s.y, s.w, s.h);
      break;
    case 'line': {
      const pts = s.points ?? [[s.x, s.y], [s.x + s.w, s.y + s.h]];
      strokePolyline(ctx, pts);
      break;
    }
    case 'poly': {
      const pts = s.points ?? [];
      if (pts.length < 2) break;
      if (hasFill && !ghost) fillPolygon(ctx, pts.map((p) => p[0]), pts.map((p) => p[1]));
      strokePolygon(ctx, pts.map((p) => p[0]), pts.map((p) => p[1]));
      break;
    }
    case 'path':
      execSvgPath(ctx, s.d ?? '');
      if (hasFill && !ghost) ctx.fill();
      ctx.stroke();
      break;
    case 'text': {
      const fs = s.fontSize ?? 10;
      const fam = s.fontFamily ?? 'SansSerif';
      const halign = s.textAnchor === 'end' ? H_RIGHT : s.textAnchor === 'center' ? H_CENTER : H_LEFT;
      drawTextRaw(ctx, s.text ?? '', s.x, s.y, halign, V_BASELINE, `${fam} plain ${fs}`, ghost ? ghostColor : '#000');
      break;
    }
    case 'port':
      ctx.fillStyle = ghost ? ghostColor : '#ffffff';
      ctx.fillRect(s.x - 4, s.y - 4, 8, 8);
      ctx.strokeRect(s.x - 4, s.y - 4, 8, 8);
      break;
  }
  ctx.lineWidth = 1;
}

/** Paint an appearance spec (used by instance painting and the editor). */
export function paintAppearanceSpec(
  ctx: Ctx, spec: AppearanceSpec, ghost: boolean, ghostColor: string, selectedIndex = -1,
): void {
  spec.shapes.forEach((s, i) => {
    paintAppearShape(ctx, s, ghost, ghostColor);
    if (i === selectedIndex) {
      const b = appearShapeBBox(s);
      ctx.strokeStyle = '#ff0000';
      ctx.lineWidth = 1;
      ctx.strokeRect(b.x - 1, b.y - 1, b.w + 2, b.h + 2);
      if (s.type !== 'port') {
        const hs = 6;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#ff0000';
        for (const [cx, cy] of [
          [b.x, b.y],
          [b.x + b.w, b.y],
          [b.x, b.y + b.h],
          [b.x + b.w, b.y + b.h],
        ]) {
          ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
          ctx.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
        }
      }
    }
  });
}

function paintSubcircuit(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  const attrs = comp.attrs;
  const spec = effectiveAppearance(attrs);
  const facing = facingOf(attrs);
  ctx.save();
  const rot = -(dirRadians(facing) - dirRadians(spec.facing));
  if (rot !== 0) ctx.rotate(rot);
  paintAppearanceSpec(ctx, spec, ghost, ghostColor);
  ctx.restore();
  if (ghost) return;
  // Shared circuit label drawn centered in the box (CircuitAttributes clabel).
  const shared = attrStr(attrs, '__subLabel', '');
  if (shared) {
    const bds = ct.def.bounds(attrs);
    const lines = shared.replace(/\\n/g, '\n').split('\n');
    const font = attrStr(attrs, '__subLabelFont', DEFAULT_FONT) || DEFAULT_FONT;
    const fm = metricsOf(ctx, cssForFont(font));
    const lineH = fm.asc + fm.desc;
    const cx = bds.x + Math.trunc(bds.w / 2);
    let y = bds.y + Math.trunc(bds.h / 2) - Math.trunc(((lines.length - 1) * lineH) / 2);
    for (const line of lines) {
      drawTextRaw(ctx, line, cx, y, H_CENTER, V_CENTER, font, '#000');
      y += lineH;
    }
  }
  const lab = ct.def.label(attrs, undefined);
  if (lab) drawLabelLayout(ctx, lab);
  drawPortDots(ctx, ct, env);
}

function paintTextLabel(ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string): void {
  void env;
  const attrs = comp.attrs;
  const text = attrStr(attrs, 'text', '');
  const bds = ct.def.bounds(attrs);
  if (ghost) {
    ctx.strokeStyle = ghostColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(bds.x, bds.y, bds.w, Math.max(1, bds.h));
    return;
  }
  if (!text) return;
  const font = attrStr(attrs, 'font', DEFAULT_FONT) || DEFAULT_FONT;
  const css = cssForFont(font);
  const fm = metricsOf(ctx, css);
  const lineH = fm.asc + fm.desc;
  const halignStr = attrStr(attrs, 'halign', 'center');
  const halign = halignStr === 'start' ? H_LEFT : halignStr === 'end' ? H_RIGHT : H_CENTER;
  const valign = attrStr(attrs, 'valign', 'base');
  const lines = text.split('\n');
  let y = 0;
  if (valign === 'top') y = fm.asc;
  else if (valign === 'bottom') y = -(lines.length - 1) * lineH;
  else if (valign === 'center') y = -Math.trunc(((lines.length - 1) * lineH) / 2) + Math.trunc(fm.asc / 2);
  else y = 0;
  for (const line of lines) {
    drawTextRaw(ctx, line, 0, y, halign, V_BASELINE, font, '#000');
    y += lineH;
  }
  void ct;
}

/** Dispatch for Milestone 2 component painters. */
function paintM2Component(
  ctx: Ctx, comp: ComponentData, ct: CompTopo, env: PaintEnv, ghost: boolean, ghostColor: string,
): void {
  switch (ct.def.kind) {
    case 'splitter': paintSplitter(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'tunnel': paintTunnel(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'transistor': paintTransistor(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'transmission': paintTransmission(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'bitextender': paintBitExtender(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'controlled': paintControlled(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'multiplexer': paintMultiplexer(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'demultiplexer': paintDemultiplexer(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'decoder': paintDecoder(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'priority-encoder': paintPriorityEncoder(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'bit-selector': paintBitSelector(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'adder':
    case 'subtractor':
    case 'multiplier':
    case 'divider':
    case 'negator':
    case 'comparator':
    case 'shifter':
    case 'bit-adder':
    case 'bit-finder':
      paintArith(ctx, comp, ct, env, ghost, ghostColor);
      break;
    case 'flipflop': paintFlipFlop(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'register':
    case 'counter':
    case 'random':
      paintRegisterLike(ctx, comp, ct, env, ghost, ghostColor);
      break;
    case 'shift-register': paintShiftRegister(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'ram':
    case 'rom': paintMem(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'joystick': paintJoystick(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'keyboard': paintKeyboard(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'seven-segment':
    case 'hex-digit': paintSevenBase(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'dot-matrix': paintDotMatrix(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'tty': paintTty(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'subcircuit': paintSubcircuit(ctx, comp, ct, env, ghost, ghostColor); break;
    case 'textlabel': paintTextLabel(ctx, comp, ct, env, ghost, ghostColor); break;
    default: break;
  }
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
      const fakeComp: ComponentData = { id: '', lib: def.lib, name: def.name, x: 0, y: 0, attrs };
      const ctFake = { comp: fakeComp, compIndex: 0, def, ports: [] } as unknown as CompTopo;
      const emptyEnv: PaintEnv = { topo: null as unknown as Topology, values: [], memory: { comps: {}, ticks: 0 }, showState: false };
      paintM2Component(ctx, fakeComp, ctFake, emptyEnv, true, ghostColor);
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
      paintM2Component(ctx, comp, ct, env, false, '#000');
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
    if (env.hiddenComps?.has(ct.comp.id)) continue;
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

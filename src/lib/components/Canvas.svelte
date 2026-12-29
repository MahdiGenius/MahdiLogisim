<script lang="ts">
  import { onMount } from 'svelte';
  import { app, MAX_ZOOM, MIN_ZOOM } from '../state.svelte';
  import {
    LIB_SUBCIRCUIT,
    SUBCIRCUIT_DEF,
    TOOL_PLACEMENTS,
    attrBool,
    attrStr,
    defaultAppearanceSpec,
    gateInputs,
    getCompDef,
    getCompDefOf,
    interfacePinsOf,
    parseAppearanceSpec,
    subcircuitInstanceAttrs,
    type AppearanceSpec,
    type AppearShape,
    type CompDef,
    type ToolId,
    type ToolPlacement,
  } from '../sim/library';
  import { buildTopology } from '../sim/engine';
  import {
    boundsExpand,
    boundsIntersect,
    fontCss,
    parseFont,
    wireBounds,
    wireNear,
    type AttrValue,
    type ComponentData,
    type WireData,
  } from '../sim/model';
  import {
    appearShapeBBox,
    componentBounds,
    componentContains,
    componentPortLocations,
    drawSelectionHandles,
    paintAppearanceSpec,
    paintCircuit,
    paintGhostAt,
    type PaintEnv,
  } from '../sim/paint';

  let host: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let menuEl: HTMLDivElement | undefined = $state();
  let ctx: CanvasRenderingContext2D | null = null;

  let cssW = $state(0);
  let cssH = $state(0);
  let dpr = $state(1);
  let raf = 0;

  type Pt = { x: number; y: number };
  type Seg = { x1: number; y1: number; x2: number; y2: number };

  // ---------------------------------------------------------------------------
  // Interaction visuals (reactive so the canvas redraws on change)
  // ---------------------------------------------------------------------------

  let ghostMoves = $state.raw<Map<string, { x: number; y: number }> | null>(null);
  let hiddenWireIdx = $state.raw<Set<number> | null>(null);
  let ghostWires = $state.raw<Seg[] | null>(null);
  let dragWirePreview = $state.raw<Seg[] | null>(null);
  let marquee = $state<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  let previewFrom = $state<Pt | null>(null);
  let previewTo = $state<Pt | null>(null);
  let hoverPt = $state<Pt | null>(null);
  let ctxMenu = $state.raw<CtxMenu | null>(null);

  // Appearance editor state (Milestone 3)
  type AppearTool = 'select' | 'rect' | 'oval' | 'line' | 'text' | 'port';
  let appearTool = $state<AppearTool>('select');
  let appearSel = $state<number | null>(null);
  let appearPreview = $state<{ index: number; shape: AppearShape } | null>(null);
  let appearCreate = $state<{ type: 'rect' | 'oval' | 'line'; start: Pt; cur: Pt } | null>(null);
  let appearDrag: { index: number; startX: number; startY: number; orig: AppearShape; moved: boolean } | null = null;
  let hoverPort = $state<{ x: number; y: number; label: string } | null>(null);
  const hoverTipLeft = $derived.by(() => {
    if (!hoverPort) return 0;
    const sx = app.panX + hoverPort.x * (app.zoom / 100);
    return Math.max(4, Math.min(Math.max(4, cssW - 170), sx + 12));
  });
  const hoverTipTop = $derived.by(() => {
    if (!hoverPort) return 0;
    const sy = app.panY + hoverPort.y * (app.zoom / 100);
    return Math.max(4, Math.min(Math.max(4, cssH - 34), sy + 14));
  });
  type AppearCorner = 'nw' | 'ne' | 'sw' | 'se';
  let appearResize: { index: number; corner: AppearCorner; startX: number; startY: number; orig: AppearShape; moved: boolean } | null = null;

  interface CtxItem {
    label?: string;
    sep?: boolean;
    disabled?: boolean;
    run?: () => void;
  }
  interface CtxMenu {
    left: number;
    top: number;
    items: CtxItem[];
  }

  interface DragSnap {
    comps: { id: string; x: number; y: number }[];
    wires: { id: string; idx: number; x1: number; y1: number; x2: number; y2: number }[];
  }
  interface DragWireState {
    wireId: string;
    end: 'start' | 'end';
  }
  interface MarqueeBase {
    comps: string[];
    wires: string[];
    shift: boolean;
  }

  const cursor = $derived.by(() => {
    const t = app.selectedTool;
    if (TOOL_PLACEMENTS[t] || t === 'wiring') return 'crosshair';
    if (t === 'text') return 'text';
    if (hoverPort && t === 'edit') return 'crosshair';
    return 'default';
  });

  // ---------------------------------------------------------------------------
  // Drawing
  // ---------------------------------------------------------------------------

  function scheduleDraw() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      draw();
    });
  }

  function strokeSegs(c: CanvasRenderingContext2D, segs: Seg[], css: string, width: number, dash?: number[]) {
    if (segs.length === 0) return;
    c.save();
    c.strokeStyle = css;
    c.lineWidth = width;
    c.lineCap = 'butt';
    if (dash) c.setLineDash(dash);
    c.beginPath();
    for (const s of segs) {
      c.moveTo(s.x1, s.y1);
      c.lineTo(s.x2, s.y2);
    }
    c.stroke();
    c.restore();
  }

  function ghostAttrs(def: CompDef, pl: ToolPlacement): Record<string, AttrValue> {
    const attrs: Record<string, AttrValue> = { ...def.defaults, ...(pl.overrides ?? {}) };
    if (def.gateAttrs) {
      const n = gateInputs(attrs);
      for (let i = 0; i < n; i++) {
        if (!(`negate${i}` in attrs)) attrs[`negate${i}`] = false;
      }
    }
    if (def.kind === 'splitter') {
      for (const ad of def.getAttrs(attrs)) {
        if (!(ad.name in attrs)) attrs[ad.name] = ad.default;
      }
    }
    return attrs;
  }

  function drawGrid(w: number, h: number) {
    if (!ctx || !app.showGrid) return;
    const scale = app.zoom / 100;
    const step = 10 * scale;
    if (step < 1.5) return;
    const panX = app.panX;
    const panY = app.panY;
    const ix0 = Math.ceil(-panX / step);
    const ix1 = Math.floor((w - 1 - panX) / step);
    const iy0 = Math.ceil(-panY / step);
    const iy1 = Math.floor((h - 1 - panY) / step);
    if (ix1 < ix0 || iy1 < iy0) return;
    if ((ix1 - ix0 + 1) * (iy1 - iy0 + 1) > 400000) return;

    ctx.fillStyle = '#777777';
    for (let ix = ix0; ix <= ix1; ix++) {
      const px = Math.round(panX + ix * step);
      for (let iy = iy0; iy <= iy1; iy++) {
        ctx.fillRect(px, Math.round(panY + iy * step), 1, 1);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Appearance editor (Milestone 3): shapes are anchor-relative; anchor is at
  // the world origin of the appearance view.
  // ---------------------------------------------------------------------------

  function currentAppearSpec(): AppearanceSpec {
    const c = app.currentCircuit;
    return parseAppearanceSpec(c.attrs?.__appearance) ?? defaultAppearanceSpec(interfacePinsOf(c));
  }

  function cloneShape(s: AppearShape): AppearShape {
    return JSON.parse(JSON.stringify(s)) as AppearShape;
  }

  function shiftShape(sIn: AppearShape, dx: number, dy: number): AppearShape {
    const s = cloneShape(sIn);
    s.x += dx;
    s.y += dy;
    if (s.points) s.points = s.points.map(([x, y]) => [x + dx, y + dy]);
    if (s.d) {
      let parity = 0;
      s.d = s.d.replace(/-?\d+(?:\.\d+)?/g, (m) => {
        const v = Number(m) + (parity++ % 2 === 0 ? dx : dy);
        return Number.isInteger(v) ? `${v}` : `${Math.round(v * 10) / 10}`;
      });
    }
    return s;
  }

  function distToSeg(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function appearShapeAt(spec: AppearanceSpec, x: number, y: number): number {
    for (let i = spec.shapes.length - 1; i >= 0; i--) {
      const s = spec.shapes[i];
      if (s.type === 'line' || s.type === 'poly') {
        const pts = s.points ?? [[s.x, s.y]];
        for (let j = 0; j + 1 < pts.length; j++) {
          if (distToSeg(x, y, pts[j][0], pts[j][1], pts[j + 1][0], pts[j + 1][1]) <= 6) return i;
        }
        continue;
      }
      const b = appearShapeBBox(s);
      if (x >= b.x - 2 && x <= b.x + b.w + 2 && y >= b.y - 2 && y <= b.y + b.h + 2) return i;
    }
    return -1;
  }

  /** Produce a resized copy of a shape by dragging one bbox corner to (nx,ny). */
  function resizeShape(orig: AppearShape, corner: AppearCorner, nx: number, ny: number): AppearShape {
    const b = appearShapeBBox(orig);
    let L = b.x;
    let T = b.y;
    let R = b.x + b.w;
    let B = b.y + b.h;
    if (corner.includes('e')) R = nx;
    if (corner.includes('w')) L = nx;
    if (corner.includes('s')) B = ny;
    if (corner.includes('n')) T = ny;
    if (R - L < 10) {
      if (corner.includes('e')) R = L + 10;
      else L = R - 10;
    }
    if (B - T < 10) {
      if (corner.includes('s')) B = T + 10;
      else T = B - 10;
    }
    const s = cloneShape(orig);
    const sx = b.w > 0 ? (R - L) / b.w : 1;
    const sy = b.h > 0 ? (B - T) / b.h : 1;
    switch (s.type) {
      case 'rect':
      case 'oval':
        s.x = L;
        s.y = T;
        s.w = R - L;
        s.h = B - T;
        break;
      case 'text': {
        s.fontSize = Math.max(6, Math.min(96, Math.round((B - T) / 1.2)));
        if (corner.includes('w')) s.x = orig.x + (L - b.x);
        s.y = orig.y + (B - (b.y + b.h));
        break;
      }
      case 'line':
      case 'poly':
        s.points = (orig.points ?? [[orig.x, orig.y]]).map(
          ([px, py]): [number, number] => [L + (px - b.x) * sx, T + (py - b.y) * sy],
        );
        s.x = s.points[0]?.[0] ?? L;
        s.y = s.points[0]?.[1] ?? T;
        break;
      case 'path': {
        let parity = 0;
        s.d = (orig.d ?? '').replace(/-?\d+(?:\.\d+)?/g, (m) => {
          const v0 = Number(m);
          const v = parity++ % 2 === 0 ? L + (v0 - b.x) * sx : T + (v0 - b.y) * sy;
          return Number.isInteger(Math.round(v)) && Math.abs(v - Math.round(v)) < 0.001 ? `${Math.round(v)}` : `${Math.round(v * 10) / 10}`;
        });
        break;
      }
      default:
        break;
    }
    return s;
  }

  function deleteSelectedAppear() {
    if (appearSel === null) return;
    const spec = currentAppearSpec();
    if (appearSel < 0 || appearSel >= spec.shapes.length) return;
    spec.shapes.splice(appearSel, 1);
    appearSel = null;
    appearPreview = null;
    app.setAppearanceSpec(spec, 'Delete Appearance Shape');
  }

  function drawAppearance() {
    if (!ctx) return;
    const spec = currentAppearSpec();
    let shown = spec;
    if (appearPreview) {
      shown = {
        facing: spec.facing,
        shapes: spec.shapes.map((s, i) => (i === appearPreview!.index ? appearPreview!.shape : s)),
      };
    }
    paintAppearanceSpec(ctx, shown, false, '#000', appearSel ?? -1);
    // Port pin labels.
    const pins = interfacePinsOf(app.currentCircuit);
    const byLoc = new Map(pins.map((p) => [p.pinLoc, p]));
    ctx.fillStyle = '#000';
    ctx.font = '10px Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    for (const s of shown.shapes) {
      if (s.type !== 'port') continue;
      const pin = s.pinLoc ? byLoc.get(s.pinLoc) : undefined;
      const label = pin ? pin.label || pin.pinLoc : (s.pinLoc ?? '?');
      if (label) ctx.fillText(label, s.x + 7, s.y - 6);
    }
    if (appearCreate) {
      const a = appearCreate.start;
      const b = appearCreate.cur;
      ctx.strokeStyle = '#808080';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      if (appearCreate.type === 'line') {
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      } else {
        ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      }
      ctx.setLineDash([]);
    }
  }

  function handleAppearDown(e: PointerEvent) {
    const w = toWorld(e.clientX, e.clientY);
    const p = snapPt(w);
    const spec = currentAppearSpec();
    if (appearTool === 'text') {
      const txt = window.prompt('Appearance text:', 'label');
      if (txt) {
        spec.shapes.push({
          type: 'text', x: p.x, y: p.y, w: 0, h: 0,
          text: txt, fontSize: 12, textAnchor: 'start', stroke: '#000000',
        });
        appearSel = spec.shapes.length - 1;
        app.setAppearanceSpec(spec, 'Add Appearance Text');
      }
      mode = 'none';
      return;
    }
    if (appearTool === 'port') {
      const pins = interfacePinsOf(app.currentCircuit);
      if (pins.length === 0) {
        app.notify('Add Pins in Layout view first — they become appearance ports');
        mode = 'none';
        return;
      }
      const used = new Set(spec.shapes.filter((s) => s.type === 'port').map((s) => s.pinLoc));
      const pin = pins.find((pp) => !used.has(pp.pinLoc)) ?? pins[0];
      spec.shapes.push({ type: 'port', x: p.x, y: p.y, w: 8, h: 8, pinLoc: pin.pinLoc });
      appearSel = spec.shapes.length - 1;
      app.setAppearanceSpec(spec, 'Add Appearance Port');
      mode = 'none';
      return;
    }
    if (appearTool === 'select') {
      // Corner handles of the currently selected shape start a resize drag.
      if (appearSel !== null && appearSel >= 0 && appearSel < spec.shapes.length) {
        const selShape = spec.shapes[appearSel];
        if (selShape.type !== 'port') {
          const b = appearShapeBBox(selShape);
          const corners: { corner: AppearCorner; x: number; y: number }[] = [
            { corner: 'nw', x: b.x, y: b.y },
            { corner: 'ne', x: b.x + b.w, y: b.y },
            { corner: 'sw', x: b.x, y: b.y + b.h },
            { corner: 'se', x: b.x + b.w, y: b.y + b.h },
          ];
          for (const c of corners) {
            if (Math.abs(w.x - c.x) <= 7 && Math.abs(w.y - c.y) <= 7) {
              appearResize = {
                index: appearSel, corner: c.corner, startX: c.x, startY: c.y,
                orig: cloneShape(selShape), moved: false,
              };
              appearPreview = { index: appearSel, shape: cloneShape(selShape) };
              mode = 'none';
              return;
            }
          }
        }
      }
      const hit = appearShapeAt(spec, w.x, w.y);
      appearSel = hit >= 0 ? hit : null;
      if (hit >= 0) {
        appearDrag = { index: hit, startX: w.x, startY: w.y, orig: cloneShape(spec.shapes[hit]), moved: false };
        appearPreview = { index: hit, shape: cloneShape(spec.shapes[hit]) };
        mode = 'none';
      } else {
        startPanFrom({ x: e.clientX, y: e.clientY });
      }
      return;
    }
    appearCreate = { type: appearTool, start: p, cur: p };
    mode = 'appearCreate';
  }

  function updateLoupe(e: PointerEvent) {
    if (e.pointerType !== 'touch' || pointers.size !== 1) {
      if (loupe) loupe = null;
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const w = toWorld(e.clientX, e.clientY);
    loupe = { sx: e.clientX - rect.left, sy: e.clientY - rect.top, wx: w.x, wy: w.y };
  }

  function drawLoupe() {
    if (!loupe || !loupeCanvas || !canvas || cssW <= 0) return;
    const lc = loupeCanvas.getContext('2d');
    if (!lc) return;
    const W = loupeCanvas.width;
    const H = loupeCanvas.height;
    const d = canvas.width / cssW;
    const mag = 2.5;
    const srcWcss = W / d / mag;
    const srcHcss = H / d / mag;
    const srcW = srcWcss * d;
    const srcH = srcHcss * d;
    const cx = loupe.sx * d;
    const cy = loupe.sy * d;
    lc.setTransform(1, 0, 0, 1, 0, 0);
    lc.fillStyle = '#ffffff';
    lc.fillRect(0, 0, W, H);
    lc.drawImage(canvas, cx - srcW / 2, cy - srcH / 2, srcW, srcH, 0, 0, W, H);
    // Crosshair at the touch point (loupe center).
    lc.strokeStyle = '#ff0000';
    lc.lineWidth = 1;
    lc.beginPath();
    lc.moveTo(W / 2 - 10, H / 2);
    lc.lineTo(W / 2 + 10, H / 2);
    lc.moveTo(W / 2, H / 2 - 10);
    lc.lineTo(W / 2, H / 2 + 10);
    lc.stroke();
    lc.beginPath();
    lc.arc(W / 2, H / 2, 6, 0, Math.PI * 2);
    lc.stroke();
    // Snapped grid point marker.
    const scale = app.zoom / 100;
    const snap = snapPt({ x: loupe.wx, y: loupe.wy });
    const snapSx = app.panX + snap.x * scale;
    const snapSy = app.panY + snap.y * scale;
    const lx = ((snapSx - (loupe.sx - srcWcss / 2)) / srcWcss) * W;
    const ly = ((snapSy - (loupe.sy - srcHcss / 2)) / srcHcss) * H;
    if (lx >= 0 && lx <= W && ly >= 0 && ly <= H) {
      lc.strokeStyle = '#0078d7';
      lc.beginPath();
      lc.arc(lx, ly, 5, 0, Math.PI * 2);
      lc.stroke();
      lc.fillStyle = '#0078d7';
      lc.fillRect(lx - 1, ly - 1, 2, 2);
    }
    lc.strokeStyle = '#000000';
    lc.lineWidth = 2;
    lc.strokeRect(1, 1, W - 2, H - 2);
  }

  function buzz(ms: number) {
    if (activePointerType !== 'touch') return;
    try {
      navigator.vibrate?.(ms);
    } catch {
      /* ignore */
    }
  }

  function openTextEditor(comp: ComponentData) {
    editingText = {
      compId: comp.id,
      x: comp.x,
      y: comp.y,
      font: attrStr(comp.attrs, 'font', 'SansSerif plain 12') || 'SansSerif plain 12',
      halign: attrStr(comp.attrs, 'halign', 'center'),
      valign: attrStr(comp.attrs, 'valign', 'base'),
    };
    textDraft = attrStr(comp.attrs, 'text', '');
  }

  function commitTextEdit() {
    if (!editingText) return;
    const { compId } = editingText;
    const draft = textDraft;
    editingText = null;
    textDraft = '';
    const comp = app.currentCircuit.comps.find((c) => c.id === compId);
    if (!comp) return;
    if (draft.trim() === '') {
      app.setSelection([compId], []);
      app.deleteSelection();
    } else if (draft !== attrStr(comp.attrs, 'text', '')) {
      app.changeAttr(compId, 'text', draft);
    }
  }

  function cancelTextEdit() {
    if (!editingText) return;
    const { compId } = editingText;
    editingText = null;
    textDraft = '';
    const comp = app.currentCircuit.comps.find((c) => c.id === compId);
    if (comp && attrStr(comp.attrs, 'text', '') === '') {
      app.setSelection([compId], []);
      app.deleteSelection();
    }
  }

  function onTextEditorKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      commitTextEdit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelTextEdit();
    }
  }

  function onCanvasDblClick(e: MouseEvent) {
    if (app.editorView !== 'layout') return;
    const w = toWorld(e.clientX, e.clientY);
    const comp = compHit(w.x, w.y);
    if (comp && comp.name === 'Text') openTextEditor(comp);
  }

  function focusSoftInput() {
    try {
      softInput?.focus({ preventScroll: true });
    } catch {
      try {
        softInput?.focus();
      } catch {
        /* ignore */
      }
    }
  }

  function onSoftInput(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const ie = e as InputEvent;
    if (ie.inputType && ie.inputType.startsWith('delete')) {
      app.pokeKeyDown('Backspace');
    } else if (ie.data) {
      for (const ch of ie.data) app.pokeKeyDown(ch);
    }
    el.value = '';
  }

  function onSoftKeyDown(e: KeyboardEvent) {
    const handled = ['Backspace', 'Delete', 'Enter', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key);
    if (e.key === 'Escape') {
      softInput?.blur();
      app.pokeFocusId = null;
      e.preventDefault();
      return;
    }
    if (!handled) return;
    if (app.pokeKeyDown(e.key)) e.preventDefault();
  }

  function draw() {
    if (!ctx || !canvas) return;
    const w = cssW;
    const h = cssH;
    const d = dpr;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    if (w <= 0 || h <= 0) return;

    drawGrid(w, h);

    const scale = app.zoom / 100;
    const circuit = app.currentCircuit;
    const res = app.simResult;
    const topo = res ? res.topo : buildTopology(circuit);
    const env: PaintEnv = {
      topo,
      values: res ? res.values : [],
      memory: app.simMemory,
      showState: app.simEnabled,
      selComps: app.selComponents.length > 0 ? new Set(app.selComponents) : undefined,
      selWires: app.selWires.length > 0 ? new Set(app.selWires) : undefined,
      ghostMoves: ghostMoves ?? undefined,
      hiddenWires: hiddenWireIdx ?? undefined,
      zoomScale: scale,
      hiddenComps: editingText ? new Set([editingText.compId]) : undefined,
    };

    ctx.setTransform(d * scale, 0, 0, d * scale, d * app.panX, d * app.panY);

    if (app.editorView === 'appearance') {
      drawAppearance();
      ctx.setTransform(d, 0, 0, d, 0, 0);
      return;
    }

    paintCircuit(ctx, circuit, env);

    if (app.selectedTool === 'edit') {
      drawSelectionHandles(ctx, circuit, env);
    }

    // Hovered / wire-target port highlight (green ring, Logisim-style).
    {
      let hl: { x: number; y: number } | null = hoverPort;
      if (!hl && (mode === 'wiring' || mode === 'chain') && previewTo) {
        const d = portHitDetail(previewTo.x, previewTo.y);
        if (d) hl = d;
      }
      if (hl) {
        const r = Math.max(3, Math.min(16, 9 / scale));
        ctx.strokeStyle = '#00a000';
        ctx.lineWidth = 2 / scale;
        ctx.fillStyle = 'rgba(0,180,0,0.18)';
        ctx.beginPath();
        ctx.arc(hl.x, hl.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Wire segments of a selection being dragged.
    if (ghostWires && ghostWires.length > 0) {
      strokeSegs(ctx, ghostWires, '#808080', 3, [4, 3]);
    }

    // Wire endpoint drag preview.
    if (dragWirePreview && dragWirePreview.length > 0) {
      strokeSegs(ctx, dragWirePreview, '#808080', 3);
    }

    // Wiring tool preview.
    if (previewFrom && previewTo) {
      const segs = segmentsBetween(previewFrom, previewTo);
      if (segs.length > 0) strokeSegs(ctx, segs, '#808080', 3);
    }

    // Placement ghost.
    const pl = TOOL_PLACEMENTS[app.selectedTool];
    if (pl && hoverPt) {
      const def = getCompDef(pl.lib, pl.name);
      if (def) {
        paintGhostAt(ctx, def, ghostAttrs(def, pl), hoverPt.x, hoverPt.y, '#808080');
      }
    } else if (app.pendingSubcircuit && hoverPt) {
      const target = app.circuits.find((c) => c.name === app.pendingSubcircuit);
      if (target) {
        const attrs = {
          ...SUBCIRCUIT_DEF.defaults,
          ...subcircuitInstanceAttrs(target),
        } as Record<string, AttrValue>;
        paintGhostAt(ctx, SUBCIRCUIT_DEF, attrs, hoverPt.x, hoverPt.y, '#808080');
      }
    }

    // Rubber-band selection rectangle.
    if (marquee) {
      const mx = Math.min(marquee.x1, marquee.x2);
      const my = Math.min(marquee.y1, marquee.y2);
      const mw = Math.abs(marquee.x2 - marquee.x1);
      const mh = Math.abs(marquee.y2 - marquee.y1);
      ctx.save();
      ctx.lineWidth = 1 / scale;
      ctx.strokeStyle = '#000000';
      ctx.setLineDash([3 / scale, 3 / scale]);
      ctx.strokeRect(mx, my, mw, mh);
      ctx.restore();
    }

    ctx.setTransform(d, 0, 0, d, 0, 0);
    drawLoupe();
  }

  function resize() {
    if (!host || !canvas) return;
    const rect = host.getBoundingClientRect();
    cssW = Math.max(0, Math.round(rect.width));
    cssH = Math.max(0, Math.round(rect.height));
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));
    ctx = canvas.getContext('2d');
    draw();
  }

  // Redraw whenever the project, simulation or view changes.
  $effect(() => {
    void app.project;
    void app.currentCircuitName;
    void app.zoom;
    void app.panX;
    void app.panY;
    void app.showGrid;
    void app.simEnabled;
    void app.simResult;
    void app.simMemory;
    void app.selComponents;
    void app.selWires;
    void app.selectedTool;
    void app.editorView;
    void app.pendingSubcircuit;
    void appearSel;
    void appearPreview;
    void appearCreate;
    void appearTool;
    void loupe;
    void hoverPort;
    void ghostMoves;
    void hiddenWireIdx;
    void ghostWires;
    void dragWirePreview;
    void marquee;
    void previewFrom;
    void previewTo;
    void hoverPt;
    void cssW;
    void cssH;
    void dpr;
    scheduleDraw();
  });

  // Focus the inline text editor whenever it opens.
  $effect(() => {
    if (editingText && textEditorEl) {
      textEditorEl.focus();
      textEditorEl.select();
    }
  });

  // Dismiss the soft-keyboard input when poke focus is cleared.
  $effect(() => {
    if (app.pokeFocusId === null && softInput && document.activeElement === softInput) {
      softInput.blur();
    }
  });

  // Leaving wiring mode cancels any pending chain.
  $effect(() => {
    const t = app.selectedTool;
    if (!TOOL_PLACEMENTS[t]) hoverPt = null;
    if (t !== 'wiring' && chainAnchor !== null) {
      chainAnchor = null;
      previewFrom = null;
      previewTo = null;
      if (mode === 'wiring' || mode === 'chain') mode = 'none';
    }
  });

  // ---------------------------------------------------------------------------
  // Geometry helpers
  // ---------------------------------------------------------------------------

  function toWorld(clientX: number, clientY: number): Pt {
    const rect = canvas.getBoundingClientRect();
    const scale = app.zoom / 100;
    return {
      x: (clientX - rect.left - app.panX) / scale,
      y: (clientY - rect.top - app.panY) / scale,
    };
  }

  function snapPt(p: Pt): Pt {
    return { x: Math.round(p.x / 10) * 10, y: Math.round(p.y / 10) * 10 };
  }

  function segmentsBetween(a: Pt, b: Pt): Seg[] {
    if (a.x === b.x && a.y === b.y) return [];
    if (a.x === b.x || a.y === b.y) return [{ x1: a.x, y1: a.y, x2: b.x, y2: b.y }];
    const preferH = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    if (preferH) {
      return [
        { x1: a.x, y1: a.y, x2: b.x, y2: a.y },
        { x1: b.x, y1: a.y, x2: b.x, y2: b.y },
      ];
    }
    return [
      { x1: a.x, y1: a.y, x2: a.x, y2: b.y },
      { x1: a.x, y1: b.y, x2: b.x, y2: b.y },
    ];
  }

  function movedWireSegments(w: WireData, end: 'start' | 'end', nx: number, ny: number): Seg[] {
    const fx = end === 'start' ? w.x2 : w.x1;
    const fy = end === 'start' ? w.y2 : w.y1;
    if (fx === nx && fy === ny) return [];
    if (fx === nx || fy === ny) return [{ x1: fx, y1: fy, x2: nx, y2: ny }];
    const horiz = w.y1 === w.y2;
    if (horiz) {
      return [
        { x1: fx, y1: fy, x2: nx, y2: fy },
        { x1: nx, y1: fy, x2: nx, y2: ny },
      ];
    }
    return [
      { x1: fx, y1: fy, x2: fx, y2: ny },
      { x1: fx, y1: ny, x2: nx, y2: ny },
    ];
  }

  function compHit(wx: number, wy: number): ComponentData | null {
    const comps = app.currentCircuit.comps;
    for (let i = comps.length - 1; i >= 0; i--) {
      if (componentContains(comps[i], app.simMemory, wx, wy)) return comps[i];
    }
    if (activePointerType === 'touch') {
      const tol = 16 / (app.zoom / 100);
      for (let i = comps.length - 1; i >= 0; i--) {
        const b = componentBounds(comps[i], app.simMemory);
        if (!b) continue;
        const cx = Math.max(b.x, Math.min(b.x + b.w, wx));
        const cy = Math.max(b.y, Math.min(b.y + b.h, wy));
        if (Math.hypot(wx - cx, wy - cy) <= tol) return comps[i];
      }
    }
    return null;
  }

  function wireHit(wx: number, wy: number): WireData | null {
    const touch = activePointerType === 'touch';
    const tol = Math.max(touch ? 10 : 3, (touch ? 16 : 5) / (app.zoom / 100));
    const wires = app.currentCircuit.wires;
    for (let i = wires.length - 1; i >= 0; i--) {
      if (wireNear(wires[i], wx, wy, tol)) return wires[i];
    }
    return null;
  }

  function wireEndpointHit(wx: number, wy: number): DragWireState | null {
    if (app.selWires.length === 0) return null;
    const tol = (activePointerType === 'touch' ? 16 : 6) / (app.zoom / 100);
    const wires = app.currentCircuit.wires;
    for (const id of app.selWires) {
      const w = wires.find((x) => x.id === id);
      if (!w) continue;
      if (Math.hypot(wx - w.x1, wy - w.y1) <= tol) return { wireId: id, end: 'start' };
      if (Math.hypot(wx - w.x2, wy - w.y2) <= tol) return { wireId: id, end: 'end' };
    }
    return null;
  }

  interface PortHit {
    x: number;
    y: number;
    comp: ComponentData;
    index: number;
  }

  /** Nearest component port within tolerance of a world point (for wire snapping). */
  function portHitDetail(wx: number, wy: number): PortHit | null {
    const tol = activePointerType === 'touch' ? 16 / (app.zoom / 100) : Math.max(5, 8 / (app.zoom / 100));
    let best: PortHit | null = null;
    let bestD = Infinity;
    for (const comp of app.currentCircuit.comps) {
      const locs = componentPortLocations(comp);
      for (let i = 0; i < locs.length; i++) {
        const p = locs[i];
        const d = Math.hypot(wx - p.x, wy - p.y);
        if (d <= tol && d < bestD) {
          bestD = d;
          best = { x: p.x, y: p.y, comp, index: i };
        }
      }
    }
    return best;
  }

  function portHitAt(wx: number, wy: number): Pt | null {
    const hit = portHitDetail(wx, wy);
    return hit ? { x: hit.x, y: hit.y } : null;
  }

  /** Tooltip text shown when hovering a port (Logisim port tooltips). */
  function portTooltip(comp: ComponentData, index: number): string {
    switch (comp.name) {
      case 'Pin':
        return attrBool(comp.attrs, 'output', false) ? 'Output pin' : 'Input pin';
      case 'Probe':
        return 'Probe input';
      case 'Clock':
        return 'Clock output';
      case 'Constant':
        return 'Constant output';
      case 'Power':
        return 'Power output';
      case 'Ground':
        return 'Ground output';
      case 'Button':
        return 'Button output';
      case 'LED':
        return 'LED input';
      case 'Pull Resistor':
        return 'Pull resistor';
      case 'Splitter':
        return index === 0 ? 'Combined bus' : 'Split bus';
      case 'Tunnel':
        return 'Tunnel';
      default: {
        const def = getCompDefOf(comp);
        const port = def?.ports(comp.attrs)[index];
        const role = port?.kind === 'output' ? 'Output' : port?.kind === 'input' ? 'Input' : 'Port';
        return `${comp.name}: ${role}`;
      }
    }
  }

  /** Snap a wire endpoint to a nearby port when close, else to the 10-unit grid. */
  function snapForWire(p: Pt): Pt {
    return portHitAt(p.x, p.y) ?? snapPt(p);
  }

  function reduceSelectionTo(target: { kind: 'comp' | 'wire'; id: string }) {
    if (target.kind === 'comp') app.setSelection([target.id], []);
    else app.setSelection([], [target.id]);
  }

  function toggleCompSel(id: string) {
    const cs = new Set(app.selComponents);
    if (cs.has(id)) cs.delete(id);
    else cs.add(id);
    app.setSelection([...cs], [...app.selWires]);
  }

  function toggleWireSel(id: string) {
    const ws = new Set(app.selWires);
    if (ws.has(id)) ws.delete(id);
    else ws.add(id);
    app.setSelection([...app.selComponents], [...ws]);
  }

  // ---------------------------------------------------------------------------
  // Pointer state machine
  // ---------------------------------------------------------------------------

  type Mode =
    | 'none'
    | 'pan'
    | 'pinch'
    | 'tapOrPan'
    | 'poke'
    | 'dragSel'
    | 'dragWire'
    | 'marquee'
    | 'wiring'
    | 'appearCreate'
    | 'chain';

  const pointers = new Map<number, Pt>();
  let activePointerType = '';
  let loupe = $state<{ sx: number; sy: number; wx: number; wy: number } | null>(null);
  let loupeCanvas: HTMLCanvasElement | undefined = $state();
  let softInput: HTMLInputElement | undefined = $state();
  // Inline text editing (Text tool / double-click a Text label)
  let editingText = $state<{ compId: string; x: number; y: number; font: string; halign: string; valign: string } | null>(null);
  let textDraft = $state('');
  let textEditorEl: HTMLTextAreaElement | undefined = $state();
  const textEditStyle = $derived.by(() => {
    if (!editingText) return '';
    const scale = app.zoom / 100;
    const sx = app.panX + editingText.x * scale;
    const sy = app.panY + editingText.y * scale;
    const fi = parseFont(editingText.font);
    const fs = Math.max(8, fi.size * scale);
    const css = fontCss(fi).replace(/[\d.]+px/, `${fs}px`);
    const tx = editingText.halign === 'center' ? '-50%' : editingText.halign === 'end' ? '-100%' : '0';
    const ty =
      editingText.valign === 'top' ? '0' :
      editingText.valign === 'bottom' ? '-100%' :
      editingText.valign === 'center' ? '-50%' : '-78%';
    const longest = Math.max(4, ...textDraft.split('\n').map((l) => l.length));
    const w = Math.max(60, longest * fs * 0.62 + 20);
    return `left:${sx}px;top:${sy}px;font:${css};transform:translate(${tx},${ty});width:${w}px;`;
  });
  const loupeLeft = $derived(loupe ? Math.max(4, Math.min(Math.max(4, cssW - 140), loupe.sx - 66)) : 0);
  const loupeTop = $derived(loupe ? Math.max(4, loupe.sy - 172) : 0);
  let mode: Mode = 'none';
  let startClient: Pt = { x: 0, y: 0 };
  let startPan: Pt = { x: 0, y: 0 };
  let pressClient: Pt = { x: 0, y: 0 };
  let pinchStartDist = 1;
  let pinchStartMid: Pt = { x: 0, y: 0 };
  let pinchStartZoom = 100;
  let pinchStartPan: Pt = { x: 0, y: 0 };
  let moved = false;
  let longFired = false;
  let longTimer: ReturnType<typeof setTimeout> | undefined;
  let longPressPoint: Pt = { x: 0, y: 0 };

  let activePoke: { token: import('../sim/engine').PokeToken; compId: string } | null = null;
  let dragSnap: DragSnap | null = null;
  let dragStartWorld: Pt = { x: 0, y: 0 };
  let dragMoved = false;
  let dragDx = 0;
  let dragDy = 0;
  let reduceAfterClick: { kind: 'comp' | 'wire'; id: string } | null = null;
  let dragWireState: DragWireState | null = null;
  let marqueeBase: MarqueeBase | null = null;
  let wireDragStart: Pt | null = null;
  let chainAnchor: Pt | null = null;

  // Single-touch tap fallbacks (poke / place / text).
  let tapMode: 'poke' | 'place' | 'text' | 'subcircuit' | null = null;
  let tapWorld: Pt | null = null;
  let tapTool: ToolId | null = null;
  let tapSubName: string | null = null;

  function clearLongTimer() {
    if (longTimer !== undefined) {
      clearTimeout(longTimer);
      longTimer = undefined;
    }
  }

  function clampZoom(z: number) {
    return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
  }

  function firstTwo(): [Pt, Pt] | null {
    const it = pointers.values();
    const a = it.next();
    const b = it.next();
    if (a.done || b.done) return null;
    return [a.value, b.value];
  }

  function startPanFrom(p: Pt) {
    mode = 'pan';
    startClient = { x: p.x, y: p.y };
    startPan = { x: app.panX, y: app.panY };
  }

  function clearDragVisuals() {
    ghostMoves = null;
    hiddenWireIdx = null;
    ghostWires = null;
    dragSnap = null;
    dragMoved = false;
    dragDx = 0;
    dragDy = 0;
  }

  function clearWiringState() {
    chainAnchor = null;
    previewFrom = null;
    previewTo = null;
    wireDragStart = null;
  }

  function cancelActiveGesture() {
    clearLongTimer();
    if (activePoke) {
      app.cancelPokePress(activePoke);
      activePoke = null;
    }
    clearDragVisuals();
    reduceAfterClick = null;
    if (dragWireState) {
      dragWireState = null;
      dragWirePreview = null;
    }
    hiddenWireIdx = null;
    marquee = null;
    marqueeBase = null;
    if (mode === 'wiring' || mode === 'chain') clearWiringState();
    tapMode = null;
    tapWorld = null;
    tapTool = null;
    tapSubName = null;
    appearDrag = null;
    appearResize = null;
    appearPreview = null;
    appearCreate = null;
    loupe = null;
    mode = 'none';
  }

  function armLongPress(e: PointerEvent) {
    clearLongTimer();
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    longPressPoint = { x: e.clientX, y: e.clientY };
    longTimer = setTimeout(() => {
      if (moved || longFired || pointers.size !== 1) return;
      if (app.selectedTool !== 'edit') return;
      longFired = true;
      moved = true;
      const pt = longPressPoint;
      cancelActiveGesture();
      onContextAt(pt.x, pt.y);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(12);
    }, 550);
  }

  function beginPinch(a: Pt, b: Pt) {
    clearLongTimer();
    mode = 'pinch';
    moved = true;
    pinchStartDist = Math.max(12, Math.hypot(a.x - b.x, a.y - b.y));
    pinchStartMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    pinchStartZoom = app.zoom;
    pinchStartPan = { x: app.panX, y: app.panY };
  }

  function beginDragSel(w: Pt) {
    const comps: DragSnap['comps'] = [];
    const wires: DragSnap['wires'] = [];
    const csel = new Set(app.selComponents);
    const wsel = new Set(app.selWires);
    for (const c of app.currentCircuit.comps) {
      if (csel.has(c.id)) comps.push({ id: c.id, x: c.x, y: c.y });
    }
    const circuitWires = app.currentCircuit.wires;
    for (let idx = 0; idx < circuitWires.length; idx++) {
      const wr = circuitWires[idx];
      if (wsel.has(wr.id)) {
        wires.push({ id: wr.id, idx, x1: wr.x1, y1: wr.y1, x2: wr.x2, y2: wr.y2 });
      }
    }
    dragSnap = { comps, wires };
    dragStartWorld = w;
    dragMoved = false;
    dragDx = 0;
    dragDy = 0;
    ghostMoves = null;
    hiddenWireIdx = null;
    ghostWires = null;
    mode = 'dragSel';
  }

  function beginEditGesture(e: PointerEvent, w: Pt) {
    reduceAfterClick = null;

    const ep = wireEndpointHit(w.x, w.y);
    if (ep) {
      const idx = app.currentCircuit.wires.findIndex((x) => x.id === ep.wireId);
      if (idx >= 0) {
        dragWireState = ep;
        dragWirePreview = [];
        hiddenWireIdx = new Set([idx]);
        mode = 'dragWire';
        armLongPress(e);
        return;
      }
    }

    // Dragging from a component port with the Edit tool draws a wire
    // (Logisim behavior); dragging from the component body moves it.
    const portPt = portHitAt(w.x, w.y);
    if (portPt) {
      wireDragStart = { ...portPt };
      previewFrom = { ...portPt };
      previewTo = { ...portPt };
      mode = 'wiring';
      buzz(6);
      return;
    }

    const comp = compHit(w.x, w.y);
    if (comp) {
      if (e.shiftKey) {
        toggleCompSel(comp.id);
        mode = 'none';
        return;
      }
      if (!app.selComponents.includes(comp.id)) {
        app.setSelection([comp.id], []);
      } else {
        reduceAfterClick = { kind: 'comp', id: comp.id };
      }
      beginDragSel(w);
      armLongPress(e);
      return;
    }

    const wire = wireHit(w.x, w.y);
    if (wire) {
      if (e.shiftKey) {
        toggleWireSel(wire.id);
        mode = 'none';
        return;
      }
      if (!app.selWires.includes(wire.id)) {
        app.setSelection([], [wire.id]);
      } else {
        reduceAfterClick = { kind: 'wire', id: wire.id };
      }
      beginDragSel(w);
      armLongPress(e);
      return;
    }

    marqueeBase = {
      comps: e.shiftKey ? [...app.selComponents] : [],
      wires: e.shiftKey ? [...app.selWires] : [],
      shift: e.shiftKey,
    };
    marquee = { x1: w.x, y1: w.y, x2: w.x, y2: w.y };
    mode = 'marquee';
    armLongPress(e);
  }

  function commitChainClick(e: PointerEvent) {
    if (!chainAnchor) return;
    const p = snapForWire(toWorld(e.clientX, e.clientY));
    if (p.x === chainAnchor.x && p.y === chainAnchor.y) {
      clearWiringState();
      mode = 'none';
      return;
    }
    const segs = segmentsBetween(chainAnchor, p);
    if (segs.length > 0 && app.addWires(segs, false)) buzz(10);
    chainAnchor = p;
    previewFrom = p;
    previewTo = p;
    mode = 'chain';
  }

  function onPointerDown(e: PointerEvent) {
    if (ctxMenu) {
      const reopen = e.pointerType === 'mouse' && (e.button === 2 || (e.ctrlKey && e.button === 0));
      ctxMenu = null;
      if (!reopen) {
        e.preventDefault();
        return;
      }
    }

    const isMouse = e.pointerType === 'mouse';
    if (isMouse) {
      if (e.button === 1) {
        e.preventDefault();
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        startPanFrom({ x: e.clientX, y: e.clientY });
        return;
      }
      if (e.button === 2 || (e.ctrlKey && e.button === 0)) {
        e.preventDefault();
        onContextAt(e.clientX, e.clientY, e);
        return;
      }
      if (e.button !== 0) return;
    }

    // Tapping/clicking outside the inline text editor commits it. Doing this
    // explicitly matters on touch: the preventDefault below would otherwise
    // keep the textarea focused (and the soft keyboard open) forever.
    if (editingText) commitTextEdit();

    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (!isMouse && pointers.size === 2) {
      cancelActiveGesture();
      const two = firstTwo();
      if (two) beginPinch(two[0], two[1]);
      return;
    }
    if (!isMouse && pointers.size > 2) return;

    moved = false;
    longFired = false;
    pressClient = { x: e.clientX, y: e.clientY };
    const tool = app.selectedTool;
    activePointerType = e.pointerType;
    hoverPort = null;
    if (tool !== 'poke') {
      try {
        softInput?.blur();
      } catch {
        /* ignore */
      }
    }
    updateLoupe(e);

    // Appearance editor handles its own pointer logic.
    if (app.editorView === 'appearance') {
      handleAppearDown(e);
      return;
    }

    // Pending subcircuit placement (Edit tool): click places the instance.
    if (app.pendingSubcircuit && tool === 'edit') {
      const w = toWorld(e.clientX, e.clientY);
      if (isMouse) {
        const p = snapPt(w);
        const name = app.pendingSubcircuit;
        app.pendingSubcircuit = null;
        app.placeSubcircuit(name, p.x, p.y);
        mode = 'none';
      } else {
        tapMode = 'subcircuit';
        tapSubName = app.pendingSubcircuit;
        tapWorld = w;
        tapTool = null;
        startPanFrom({ x: e.clientX, y: e.clientY });
        mode = 'tapOrPan';
      }
      return;
    }

    // Wiring tool: continue a chain, or begin a drag/click.
    if (tool === 'wiring') {
      if (chainAnchor) {
        commitChainClick(e);
        return;
      }
      const p = snapForWire(toWorld(e.clientX, e.clientY));
      wireDragStart = p;
      previewFrom = p;
      previewTo = p;
      mode = 'wiring';
      return;
    }

    // Placement tools.
    const pl = TOOL_PLACEMENTS[tool];
    if (pl) {
      const w = toWorld(e.clientX, e.clientY);
      if (isMouse) {
        const p = snapPt(w);
        app.placeComponent(tool, p.x, p.y);
        mode = 'none';
      } else {
        tapMode = 'place';
        tapWorld = w;
        tapTool = tool;
        startPanFrom({ x: e.clientX, y: e.clientY });
        mode = 'tapOrPan';
      }
      return;
    }

    // Poke tool.
    if (tool === 'poke') {
      const w = toWorld(e.clientX, e.clientY);
      if (isMouse) {
        const hit = app.pokeAt(w.x, w.y);
        if (hit) {
          activePoke = { token: hit.token, compId: hit.compId };
          mode = 'poke';
          if (
            hit.token.kind === 'kbd' ||
            hit.token.kind === 'focus' ||
            hit.token.kind === 'mem' ||
            hit.token.kind === 'shiftreg'
          ) {
            focusSoftInput();
          }
        } else {
          startPanFrom({ x: e.clientX, y: e.clientY });
        }
      } else {
        tapMode = 'poke';
        tapWorld = w;
        tapTool = null;
        startPanFrom({ x: e.clientX, y: e.clientY });
        mode = 'tapOrPan';
      }
      return;
    }

    // Text tool: click to type inline on the canvas (Logisim-style).
    if (tool === 'text') {
      const w = toWorld(e.clientX, e.clientY);
      if (isMouse) {
        const existing = compHit(w.x, w.y);
        if (existing && existing.name === 'Text') {
          openTextEditor(existing);
        } else {
          const p = snapPt(w);
          const id = app.placeText(p.x, p.y);
          const placed = id ? app.currentCircuit.comps.find((c) => c.id === id) : undefined;
          if (placed) openTextEditor(placed);
        }
        mode = 'none';
      } else {
        tapMode = 'text';
        tapWorld = w;
        tapTool = null;
        startPanFrom({ x: e.clientX, y: e.clientY });
        mode = 'tapOrPan';
      }
      return;
    }

    // Edit tool (default).
    const w = toWorld(e.clientX, e.clientY);
    beginEditGesture(e, w);
  }

  function onHover(e: PointerEvent) {
    if (e.pointerType !== 'mouse') return;
    activePointerType = 'mouse';
    const w = toWorld(e.clientX, e.clientY);
    // Port hover feedback (highlight ring + tooltip) for Edit/Wiring tools.
    if ((app.selectedTool === 'edit' || app.selectedTool === 'wiring') && e.buttons === 0) {
      const hit = portHitDetail(w.x, w.y);
      const next = hit ? { x: hit.x, y: hit.y, label: portTooltip(hit.comp, hit.index) } : null;
      const same =
        (next === null && hoverPort === null) ||
        (next !== null &&
          hoverPort !== null &&
          next.x === hoverPort.x &&
          next.y === hoverPort.y &&
          next.label === hoverPort.label);
      if (!same) hoverPort = next;
    } else if (hoverPort) {
      hoverPort = null;
    }
    if (TOOL_PLACEMENTS[app.selectedTool]) {
      const p = snapPt(w);
      if (!hoverPt || hoverPt.x !== p.x || hoverPt.y !== p.y) hoverPt = p;
    } else if (app.pendingSubcircuit) {
      const p = snapPt(w);
      if (!hoverPt || hoverPt.x !== p.x || hoverPt.y !== p.y) hoverPt = p;
    } else if (hoverPt) {
      hoverPt = null;
    }
    if (app.selectedTool === 'wiring' && chainAnchor) {
      const p = snapPt(w);
      if (!previewTo || previewTo.x !== p.x || previewTo.y !== p.y) previewTo = p;
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) {
      onHover(e);
      return;
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    updateLoupe(e);

    if (mode === 'pinch') {
      if (pointers.size < 2) return;
      const two = firstTwo();
      if (!two) return;
      const [a, b] = two;
      const dist = Math.max(12, Math.hypot(a.x - b.x, a.y - b.y));
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const nextZoom = clampZoom((pinchStartZoom * dist) / pinchStartDist);
      const rect = canvas.getBoundingClientRect();
      const oldScale = pinchStartZoom / 100;
      const newScale = nextZoom / 100;
      const worldX = (pinchStartMid.x - rect.left - pinchStartPan.x) / oldScale;
      const worldY = (pinchStartMid.y - rect.top - pinchStartPan.y) / oldScale;
      app.zoom = nextZoom;
      app.panX = mid.x - rect.left - worldX * newScale;
      app.panY = mid.y - rect.top - worldY * newScale;
      return;
    }

    if (mode === 'poke' && activePoke) {
      const w = toWorld(e.clientX, e.clientY);
      app.pokeDragAt(activePoke, w.x, w.y);
      return;
    }

    if (mode === 'pan' || mode === 'tapOrPan') {
      const dx = e.clientX - startClient.x;
      const dy = e.clientY - startClient.y;
      if (!moved && Math.hypot(dx, dy) > 5) {
        moved = true;
        clearLongTimer();
      }
      if (!moved || longFired) return;
      app.panX = startPan.x + dx;
      app.panY = startPan.y + dy;
      return;
    }

    if (app.editorView === 'appearance') {
      if (appearResize) {
        const w2 = toWorld(e.clientX, e.clientY);
        const p2 = snapPt(w2);
        appearResize.moved = true;
        appearPreview = {
          index: appearResize.index,
          shape: resizeShape(appearResize.orig, appearResize.corner, p2.x, p2.y),
        };
        return;
      }
      if (appearDrag) {
        const w = toWorld(e.clientX, e.clientY);
        const dx = Math.round((w.x - appearDrag.startX) / 10) * 10;
        const dy = Math.round((w.y - appearDrag.startY) / 10) * 10;
        if (dx !== 0 || dy !== 0) {
          appearDrag.moved = true;
          appearPreview = { index: appearDrag.index, shape: shiftShape(appearDrag.orig, dx, dy) };
        }
        return;
      }
      if (appearCreate) {
        appearCreate = { ...appearCreate, cur: snapPt(toWorld(e.clientX, e.clientY)) };
        return;
      }
      return;
    }

    if (mode === 'dragSel' && dragSnap) {
      if (!moved && Math.hypot(e.clientX - pressClient.x, e.clientY - pressClient.y) > 5) {
        moved = true;
        clearLongTimer();
      }
      if (!moved) return;
      const w = toWorld(e.clientX, e.clientY);
      const dx = Math.round((w.x - dragStartWorld.x) / 10) * 10;
      const dy = Math.round((w.y - dragStartWorld.y) / 10) * 10;
      if (dragMoved && dx === dragDx && dy === dragDy) return;
      dragMoved = true;
      dragDx = dx;
      dragDy = dy;
      if (dragSnap.comps.length > 0) {
        const gm = new Map<string, { x: number; y: number }>();
        for (const c of dragSnap.comps) gm.set(c.id, { x: c.x + dx, y: c.y + dy });
        ghostMoves = gm;
      } else {
        ghostMoves = null;
      }
      if (dragSnap.wires.length > 0) {
        const hs = new Set<number>();
        const gw: Seg[] = [];
        for (const wr of dragSnap.wires) {
          hs.add(wr.idx);
          gw.push({ x1: wr.x1 + dx, y1: wr.y1 + dy, x2: wr.x2 + dx, y2: wr.y2 + dy });
        }
        hiddenWireIdx = hs;
        ghostWires = gw;
      } else {
        hiddenWireIdx = null;
        ghostWires = null;
      }
      return;
    }

    if (mode === 'dragWire' && dragWireState) {
      if (!moved && Math.hypot(e.clientX - pressClient.x, e.clientY - pressClient.y) > 4) {
        moved = true;
        clearLongTimer();
      }
      if (!moved) return;
      const w = app.currentCircuit.wires.find((x) => x.id === dragWireState!.wireId);
      if (!w) return;
      const p = snapPt(toWorld(e.clientX, e.clientY));
      dragWirePreview = movedWireSegments(w, dragWireState.end, p.x, p.y);
      return;
    }

    if (mode === 'marquee') {
      if (!moved && Math.hypot(e.clientX - pressClient.x, e.clientY - pressClient.y) > 4) {
        moved = true;
        clearLongTimer();
      }
      if (!moved) return;
      const w = toWorld(e.clientX, e.clientY);
      if (marquee) marquee = { x1: marquee.x1, y1: marquee.y1, x2: w.x, y2: w.y };
      return;
    }

    if (mode === 'wiring') {
      const p = snapForWire(toWorld(e.clientX, e.clientY));
      previewTo = p;
      return;
    }

    if (mode === 'chain') {
      const p = snapForWire(toWorld(e.clientX, e.clientY));
      previewTo = p;
      return;
    }
  }

  function finishDragSel(cancelled: boolean) {
    const didMove = dragMoved;
    const dx = dragDx;
    const dy = dragDy;
    const reduce = reduceAfterClick;
    reduceAfterClick = null;
    clearDragVisuals();
    mode = 'none';
    if (cancelled) return;
    if (didMove) {
      if (dx !== 0 || dy !== 0) app.moveSelection(dx, dy);
    } else if (reduce) {
      reduceSelectionTo(reduce);
    }
  }

  function finishDragWire(cancelled: boolean, e: PointerEvent) {
    const st = dragWireState;
    dragWireState = null;
    dragWirePreview = null;
    hiddenWireIdx = null;
    mode = 'none';
    if (!st || cancelled) return;
    const w = app.currentCircuit.wires.find((x) => x.id === st.wireId);
    if (!w) return;
    const p = snapForWire(toWorld(e.clientX, e.clientY));
    const ox = st.end === 'start' ? w.x1 : w.x2;
    const oy = st.end === 'start' ? w.y1 : w.y2;
    if (p.x === ox && p.y === oy) return;
    app.moveWireEndpoint(st.wireId, st.end, p.x, p.y);
  }

  function finishMarquee(cancelled: boolean) {
    const m = marquee;
    const base = marqueeBase;
    const didMove = moved;
    marquee = null;
    marqueeBase = null;
    mode = 'none';
    if (cancelled) return;
    if (!m || !didMove) {
      if (base && !base.shift) app.clearSelection();
      return;
    }
    const rect = {
      x: Math.min(m.x1, m.x2),
      y: Math.min(m.y1, m.y2),
      w: Math.abs(m.x2 - m.x1),
      h: Math.abs(m.y2 - m.y1),
    };
    const comps = new Set(base?.comps ?? []);
    const wires = new Set(base?.wires ?? []);
    if (rect.w > 0.5 && rect.h > 0.5) {
      for (const c of app.currentCircuit.comps) {
        if (comps.has(c.id)) continue;
        const b = componentBounds(c, app.simMemory);
        if (b && boundsIntersect(b, rect)) comps.add(c.id);
      }
      for (const w of app.currentCircuit.wires) {
        if (wires.has(w.id)) continue;
        if (boundsIntersect(boundsExpand(wireBounds(w), 0.5), rect)) wires.add(w.id);
      }
    }
    app.setSelection([...comps], [...wires]);
  }

  function finishWiring(cancelled: boolean) {
    if (cancelled) {
      clearWiringState();
      mode = 'none';
      return;
    }
    const start = wireDragStart;
    const end = previewTo ? snapForWire(previewTo) : null;
    wireDragStart = null;
    if (!start) {
      clearWiringState();
      mode = 'none';
      return;
    }
    if (end && (end.x !== start.x || end.y !== start.y)) {
      const segs = segmentsBetween(start, end);
      if (segs.length > 0 && app.addWires(segs, false)) buzz(10);
      clearWiringState();
      mode = 'none';
    } else {
      chainAnchor = start;
      previewFrom = start;
      previewTo = start;
      mode = 'chain';
    }
  }

  function executeTap() {
    const kind = tapMode;
    const w = tapWorld;
    const tool = tapTool;
    const subName = tapSubName;
    tapMode = null;
    tapWorld = null;
    tapTool = null;
    tapSubName = null;
    if (kind === 'poke' && w) {
      const hit = app.pokeAt(w.x, w.y);
      if (hit) {
        app.releasePokeAt(hit, w.x, w.y);
        if (
          hit.token.kind === 'kbd' ||
          hit.token.kind === 'focus' ||
          hit.token.kind === 'mem' ||
          hit.token.kind === 'shiftreg'
        ) {
          focusSoftInput();
        }
      }
    } else if (kind === 'place' && w && tool) {
      const p = snapPt(w);
      app.placeComponent(tool, p.x, p.y);
    } else if (kind === 'subcircuit' && w && subName) {
      const p = snapPt(w);
      app.pendingSubcircuit = null;
      app.placeSubcircuit(subName, p.x, p.y);
    } else if (kind === 'text' && w) {
      const existing = compHit(w.x, w.y);
      if (existing && existing.name === 'Text') {
        openTextEditor(existing);
      } else {
        const p = snapPt(w);
        const id = app.placeText(p.x, p.y);
        const placed = id ? app.currentCircuit.comps.find((c) => c.id === id) : undefined;
        if (placed) openTextEditor(placed);
      }
    }
  }

  function endPointer(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      activePointerType = '';
      loupe = null;
    }
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const cancelled = e.type === 'pointercancel';

    if (mode === 'pinch') {
      if (pointers.size === 1) {
        const p = pointers.values().next().value as Pt | undefined;
        if (p) {
          startPanFrom(p);
          moved = true;
        }
        app.persist();
      } else if (pointers.size === 0) {
        mode = 'none';
        app.persist();
      }
      return;
    }
    if (pointers.size > 0) return;
    clearLongTimer();

    if (app.editorView === 'appearance') {
      if (appearResize) {
        if (appearResize.moved && appearPreview && !cancelled) {
          const spec = currentAppearSpec();
          if (appearPreview.index >= 0 && appearPreview.index < spec.shapes.length) {
            spec.shapes[appearPreview.index] = appearPreview.shape;
            app.setAppearanceSpec(spec, 'Resize Appearance Shape');
          }
        }
        appearResize = null;
        appearPreview = null;
      } else if (appearDrag) {
        if (appearDrag.moved && appearPreview && !cancelled) {
          const spec = currentAppearSpec();
          if (appearPreview.index >= 0 && appearPreview.index < spec.shapes.length) {
            spec.shapes[appearPreview.index] = appearPreview.shape;
            app.setAppearanceSpec(spec, 'Move Appearance Shape');
          }
        }
        appearDrag = null;
        appearPreview = null;
      }
      if (appearCreate && !cancelled) {
        const a = appearCreate.start;
        const b = appearCreate.cur;
        const spec = currentAppearSpec();
        let shape: AppearShape;
        if (appearCreate.type === 'line') {
          const end: [number, number] = b.x === a.x && b.y === a.y ? [a.x + 30, a.y] : [b.x, b.y];
          shape = {
            type: 'line', x: a.x, y: a.y, w: 0, h: 0,
            points: [[a.x, a.y], end], stroke: '#000000', fill: 'none', sw: 1,
          };
        } else {
          const wdt = Math.abs(b.x - a.x) || 30;
          const hgt = Math.abs(b.y - a.y) || (appearCreate.type === 'oval' ? wdt : 20);
          shape = {
            type: appearCreate.type,
            x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: wdt, h: hgt,
            stroke: '#000000', fill: 'none', sw: 2,
          };
        }
        spec.shapes.push(shape);
        appearSel = spec.shapes.length - 1;
        app.setAppearanceSpec(spec, 'Add Appearance Shape');
      }
      appearCreate = null;
      mode = 'none';
      return;
    }

    switch (mode) {
      case 'pan':
        app.persist();
        mode = 'none';
        break;
      case 'tapOrPan': {
        if (!cancelled && !moved && !longFired) executeTap();
        else app.persist();
        mode = 'none';
        break;
      }
      case 'poke': {
        const p = activePoke;
        activePoke = null;
        if (p) {
          if (cancelled) app.cancelPokePress(p);
          else {
            const w = toWorld(e.clientX, e.clientY);
            app.releasePokeAt(p, w.x, w.y);
          }
        }
        mode = 'none';
        break;
      }
      case 'dragSel':
        finishDragSel(cancelled);
        break;
      case 'dragWire':
        finishDragWire(cancelled, e);
        break;
      case 'marquee':
        finishMarquee(cancelled);
        break;
      case 'wiring':
        finishWiring(cancelled);
        break;
      case 'chain':
        // Waiting for the next chain click; pointer release keeps the chain.
        break;
      default:
        mode = 'none';
        break;
    }
  }

  function onPointerLeave() {
    if (pointers.size === 0) {
      hoverPt = null;
      hoverPort = null;
    }
  }

  function zoomAt(clientX: number, clientY: number, nextZoom: number) {
    const rect = canvas.getBoundingClientRect();
    const cx = clientX - rect.left;
    const cy = clientY - rect.top;
    const oldScale = app.zoom / 100;
    const newScale = nextZoom / 100;
    const worldX = (cx - app.panX) / oldScale;
    const worldY = (cy - app.panY) / oldScale;
    app.zoom = nextZoom;
    app.panX = cx - worldX * newScale;
    app.panY = cy - worldY * newScale;
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const factor = Math.exp(-e.deltaY * 0.0015);
      zoomAt(e.clientX, e.clientY, clampZoom(app.zoom * factor));
      app.persist();
    } else {
      app.panX -= e.shiftKey ? e.deltaY : e.deltaX;
      app.panY -= e.shiftKey ? 0 : e.deltaY;
      app.persist();
    }
  }

  // ---------------------------------------------------------------------------
  // Context menu
  // ---------------------------------------------------------------------------

  function buildContextItems(): CtxItem[] {
    const items: CtxItem[] = [];
    const hasSel = app.hasSelection;
    items.push({ label: 'Cut', disabled: !hasSel, run: () => app.cutSelection() });
    items.push({
      label: 'Copy',
      disabled: !hasSel,
      run: () => {
        app.copySelection();
      },
    });
    items.push({ label: 'Paste', disabled: !app.canPaste, run: () => app.pasteClipboard() });
    items.push({ label: 'Delete', disabled: !hasSel, run: () => app.deleteSelection() });
    items.push({ label: 'Duplicate', disabled: !hasSel, run: () => app.duplicateSelection() });
    items.push({ sep: true });
    if (app.selComponents.length > 0) {
      items.push({ label: 'Raise Selection', run: () => app.reorderSelection('up') });
      items.push({ label: 'Lower Selection', run: () => app.reorderSelection('down') });
      items.push({ label: 'Raise To Top', run: () => app.reorderSelection('top') });
      items.push({ label: 'Lower To Bottom', run: () => app.reorderSelection('bottom') });
      if (app.selComponents.length === 1) {
        const selComp = app.currentCircuit.comps.find((c) => c.id === app.selComponents[0]);
        if (selComp && selComp.lib === LIB_SUBCIRCUIT) {
          items.push({ label: 'View Subcircuit', run: () => app.switchCircuit(selComp.name) });
        }
      }
    } else if (app.selWires.length > 0) {
      items.push({ label: 'Add Vertex', disabled: !app.canAddVertex, run: () => app.primaryAddVertex() });
      items.push({ label: 'Remove Vertex', disabled: !app.canRemoveVertex, run: () => app.primaryRemoveVertex() });
    } else {
      const empty = app.currentCircuit.comps.length === 0 && app.currentCircuit.wires.length === 0;
      items.push({ label: 'Select All', disabled: empty, run: () => app.selectAll() });
    }
    return items;
  }

  function openContextAt(clientX: number, clientY: number) {
    const items = buildContextItems();
    const rect = host.getBoundingClientRect();
    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    const menuW = 184;
    const menuH = items.length * 23 + 8;
    const left = Math.max(0, Math.min(relX, Math.max(0, cssW - menuW)));
    const top = Math.max(0, Math.min(relY, Math.max(0, cssH - menuH)));
    ctxMenu = { left, top, items };
  }

  let openedByEvent: Event | null = null;

  function onContextAt(clientX: number, clientY: number, origin?: Event) {
    if (mode === 'dragSel' || mode === 'marquee' || mode === 'dragWire' || mode === 'wiring') {
      cancelActiveGesture();
    }
    if (mode === 'chain' || chainAnchor) {
      clearWiringState();
      mode = 'none';
    }
    const w = toWorld(clientX, clientY);
    const comp = compHit(w.x, w.y);
    if (comp) {
      if (!app.selComponents.includes(comp.id)) app.setSelection([comp.id], []);
      else if (app.selWires.length > 0) app.setSelection([...app.selComponents], []);
    } else {
      const wire = wireHit(w.x, w.y);
      if (wire) {
        if (!app.selWires.includes(wire.id)) app.setSelection([], [wire.id]);
        else if (app.selComponents.length > 0) app.setSelection([], [...app.selWires]);
      }
    }
    openContextAt(clientX, clientY);
    openedByEvent = origin ?? null;
  }

  function runCtxItem(it: CtxItem) {
    if (it.disabled || !it.run) return;
    const fn = it.run;
    ctxMenu = null;
    fn();
  }

  function onWindowPointerDown(e: PointerEvent) {
    if (!ctxMenu) return;
    if (e === openedByEvent) return;
    const t = e.target as Node | null;
    if (menuEl && t && menuEl.contains(t)) return;
    ctxMenu = null;
  }

  function onWindowKeyDown(e: KeyboardEvent) {
    // Route keys to the focused poke target (keyboard / register / RAM pokers).
    if (app.selectedTool === 'poke' && app.pokeFocusId && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = e.target as HTMLElement | null;
      const editing =
        !!t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable);
      if (!editing && e.key !== 'Escape') {
        if (app.pokeKeyDown(e.key)) {
          e.preventDefault();
          return;
        }
      }
    }
    if (
      app.editorView === 'appearance' &&
      (e.key === 'Delete' || e.key === 'Backspace') &&
      appearSel !== null
    ) {
      const t = e.target as HTMLElement | null;
      const editing =
        !!t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable);
      if (!editing) {
        deleteSelectedAppear();
        e.preventDefault();
        return;
      }
    }
    if (e.key === 'Escape') {
      if (app.pokeFocusId) {
        app.pokeFocusId = null;
        return;
      }
      if (ctxMenu) {
        ctxMenu = null;
        return;
      }
      if (mode !== 'none' && mode !== 'chain' && mode !== 'pan') {
        cancelActiveGesture();
        return;
      }
      if (mode === 'chain' || chainAnchor) {
        clearWiringState();
        mode = 'none';
      }
    }
  }

  onMount(() => {
    resize();
    const ro = new ResizeObserver(() => resize());
    ro.observe(host);
    let dprMq: MediaQueryList | undefined;
    const onDprChange = () => {
      resize();
      watchDpr();
    };
    const watchDpr = () => {
      dprMq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      dprMq.addEventListener('change', onDprChange, { once: true });
    };
    watchDpr();
    window.addEventListener('resize', resize);
    window.addEventListener('pointerdown', onWindowPointerDown);
    window.addEventListener('keydown', onWindowKeyDown);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', resize);
      if (dprMq) dprMq.removeEventListener('change', onDprChange);
      window.removeEventListener('pointerdown', onWindowPointerDown);
      window.removeEventListener('keydown', onWindowKeyDown);
      if (raf) cancelAnimationFrame(raf);
      clearLongTimer();
    };
  });
</script>

<div class="canvas-host" bind:this={host}>
  <canvas
    bind:this={canvas}
    class="sheet"
    aria-label="Circuit canvas"
    style:cursor={cursor}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={endPointer}
    onpointercancel={endPointer}
    onpointerleave={onPointerLeave}
    ondblclick={onCanvasDblClick}
    onwheel={onWheel}
    oncontextmenu={(e) => e.preventDefault()}
  ></canvas>

  {#if ctxMenu}
    <div
      class="ctx-menu"
      role="menu"
      bind:this={menuEl}
      style:left={`${ctxMenu.left}px`}
      style:top={`${ctxMenu.top}px`}
    >
      {#each ctxMenu.items as it, i (i)}
        {#if it.sep}
          <div class="ctx-sep" role="separator"></div>
        {:else}
          <button
            type="button"
            role="menuitem"
            class="ctx-item"
            disabled={it.disabled}
            onclick={() => runCtxItem(it)}
          >
            {it.label}
          </button>
        {/if}
      {/each}
    </div>
  {/if}

  {#if app.editorView === 'appearance'}
    <div class="appear-bar" role="toolbar" aria-label="Appearance tools">
      <button type="button" class={appearTool === 'select' ? 'active' : ''} onclick={() => (appearTool = 'select')}>Select</button>
      <button type="button" class={appearTool === 'rect' ? 'active' : ''} onclick={() => (appearTool = 'rect')}>Rectangle</button>
      <button type="button" class={appearTool === 'oval' ? 'active' : ''} onclick={() => (appearTool = 'oval')}>Oval</button>
      <button type="button" class={appearTool === 'line' ? 'active' : ''} onclick={() => (appearTool = 'line')}>Line</button>
      <button type="button" class={appearTool === 'text' ? 'active' : ''} onclick={() => (appearTool = 'text')}>Text</button>
      <button type="button" class={appearTool === 'port' ? 'active' : ''} onclick={() => (appearTool = 'port')}>Port</button>
      <button type="button" disabled={appearSel === null} onclick={() => deleteSelectedAppear()}>Delete</button>
      <span class="appear-hint">Appearance of {app.currentCircuitName} — drag to move, corner handles resize</span>
    </div>
  {/if}

  {#if loupe}
    <div class="loupe" style:left={`${loupeLeft}px`} style:top={`${loupeTop}px`} aria-hidden="true">
      <canvas bind:this={loupeCanvas} width="264" height="176"></canvas>
    </div>
  {/if}

  {#if hoverPort && app.editorView === 'layout'}
    <div class="port-tip" style:left={`${hoverTipLeft}px`} style:top={`${hoverTipTop}px`} role="tooltip">
      {hoverPort.label}
    </div>
  {/if}

  {#if editingText}
    <textarea
      bind:this={textEditorEl}
      class="text-editor"
      style={textEditStyle}
      rows={Math.max(1, textDraft.split('\n').length)}
      value={textDraft}
      aria-label="Edit text"
      spellcheck="false"
      oninput={(e) => (textDraft = (e.currentTarget as HTMLTextAreaElement).value)}
      onkeydown={onTextEditorKey}
      onfocusout={() => commitTextEdit()}
    ></textarea>
  {/if}

  <input
    bind:this={softInput}
    class="soft-input"
    type="text"
    autocomplete="off"
    autocapitalize="none"
    autocorrect="off"
    spellcheck="false"
    aria-label="Poke keyboard input"
    oninput={onSoftInput}
    onkeydown={onSoftKeyDown}
  />
</div>

<style>
  .canvas-host {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: #ffffff;
    touch-action: none;
    cursor: default;
  }

  .sheet {
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none;
    -webkit-user-select: none;
    user-select: none;
  }

  .ctx-menu {
    position: absolute;
    z-index: 60;
    min-width: 176px;
    padding: 2px 0;
    background: #f0f0f0;
    border: 1px solid #828790;
    box-shadow: 2px 3px 8px rgba(0, 0, 0, 0.28);
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-size: 11px;
  }

  .ctx-item {
    display: block;
    width: 100%;
    height: 23px;
    padding: 0 22px 0 18px;
    border: 0;
    background: transparent;
    font-family: inherit;
    font-size: inherit;
    color: #000000;
    text-align: left;
    white-space: nowrap;
    cursor: default;
  }

  .ctx-item:hover:not(:disabled) {
    background: #91c9f7;
  }

  .ctx-item:disabled {
    color: #9a9a9a;
  }

  .appear-bar {
    position: absolute;
    left: 8px;
    top: 8px;
    z-index: 50;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px 6px;
    background: #f0f0f0;
    border: 1px solid #828790;
    box-shadow: 1px 2px 5px rgba(0, 0, 0, 0.22);
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-size: 11px;
    max-width: calc(100% - 16px);
    flex-wrap: wrap;
  }

  .appear-bar button {
    height: 22px;
    padding: 0 8px;
    border: 1px solid #a0a0a0;
    background: #ffffff;
    font-family: inherit;
    font-size: 11px;
    cursor: default;
  }

  .appear-bar button.active {
    background: #91c9f7;
    border-color: #000000;
  }

  .appear-bar button:disabled {
    color: #9a9a9a;
  }

  .appear-hint {
    margin-left: 6px;
    color: #404040;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .loupe {
    position: absolute;
    z-index: 55;
    width: 132px;
    height: 88px;
    border: 2px solid #000000;
    border-radius: 6px;
    overflow: hidden;
    background: #ffffff;
    box-shadow: 2px 3px 8px rgba(0, 0, 0, 0.35);
    pointer-events: none;
  }

  .loupe canvas {
    display: block;
    width: 100%;
    height: 100%;
  }

  .port-tip {
    position: absolute;
    z-index: 45;
    max-width: 220px;
    padding: 1px 6px;
    background: #ffffe1;
    border: 1px solid #808080;
    box-shadow: 1px 1px 3px rgba(0, 0, 0, 0.25);
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-size: 11px;
    color: #000000;
    white-space: nowrap;
    pointer-events: none;
  }

  .text-editor {
    position: absolute;
    z-index: 56;
    padding: 1px 3px;
    margin: 0;
    border: 1px dashed #0078d7;
    background: rgba(255, 255, 255, 0.85);
    color: #000000;
    outline: none;
    resize: none;
    overflow: hidden;
    line-height: 1.25;
  }

  .soft-input {
    position: absolute;
    left: 0;
    bottom: 0;
    width: 8px;
    height: 8px;
    padding: 0;
    border: 0;
    background: transparent;
    opacity: 0.01;
    font-size: 16px;
    pointer-events: none;
  }

  .ctx-sep {
    height: 1px;
    margin: 2px 4px 2px 18px;
    background: #b8b8b8;
  }
</style>

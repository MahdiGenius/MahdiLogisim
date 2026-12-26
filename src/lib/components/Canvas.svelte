<script lang="ts">
  import { onMount } from 'svelte';
  import { app, MAX_ZOOM, MIN_ZOOM } from '../state.svelte';

  let host: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let ctx: CanvasRenderingContext2D | null = null;

  let cssW = $state(0);
  let cssH = $state(0);
  let dpr = $state(1);
  let raf = 0;

  function scheduleDraw() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      draw();
    });
  }

  function draw() {
    if (!ctx || !canvas) return;
    const w = cssW;
    const h = cssH;
    const d = dpr;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    if (!app.showGrid || w <= 0 || h <= 0) return;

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

  // Redraw whenever the view or grid changes.
  $effect(() => {
    void app.zoom;
    void app.panX;
    void app.panY;
    void app.showGrid;
    void cssW;
    void cssH;
    void dpr;
    scheduleDraw();
  });

  type Pt = { x: number; y: number };
  const pointers = new Map<number, Pt>();
  let mode: 'none' | 'pan' | 'pinch' = 'none';
  let startClient: Pt = { x: 0, y: 0 };
  let startPan: Pt = { x: 0, y: 0 };
  let pinchStartDist = 1;
  let pinchStartMid: Pt = { x: 0, y: 0 };
  let pinchStartZoom = 100;
  let pinchStartPan: Pt = { x: 0, y: 0 };
  let moved = false;
  let longFired = false;
  let longTimer: ReturnType<typeof setTimeout> | undefined;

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

  function onPointerDown(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    longFired = false;

    if (pointers.size === 1) {
      startPanFrom({ x: e.clientX, y: e.clientY });
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        clearLongTimer();
        longTimer = setTimeout(() => {
          if (!moved && pointers.size === 1) {
            longFired = true;
            app.notify('Long-press actions (right-click in Logisim) arrive in Milestone 1');
            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
              navigator.vibrate(12);
            }
          }
        }, 550);
      }
    } else if (pointers.size === 2) {
      clearLongTimer();
      const two = firstTwo();
      if (!two) return;
      const [a, b] = two;
      mode = 'pinch';
      moved = true;
      pinchStartDist = Math.max(12, Math.hypot(a.x - b.x, a.y - b.y));
      pinchStartMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      pinchStartZoom = app.zoom;
      pinchStartPan = { x: app.panX, y: app.panY };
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

  function onPointerMove(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (mode === 'pan' && pointers.size === 1) {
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

    if (mode === 'pinch' && pointers.size >= 2) {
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
    }
  }

  function endPointer(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (pointers.size === 0) {
      clearLongTimer();
      mode = 'none';
      app.persist();
    } else if (pointers.size === 1) {
      const p = pointers.values().next().value as Pt | undefined;
      if (p) {
        startPanFrom({ x: p.x, y: p.y });
        moved = true;
      }
    }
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

  onMount(() => {
    resize();
    const ro = new ResizeObserver(() => resize());
    ro.observe(host);
    let dprMq: MediaQueryList | undefined;
    const watchDpr = () => {
      dprMq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      dprMq.addEventListener('change', onDprChange, { once: true });
    };
    const onDprChange = () => {
      resize();
      watchDpr();
    };
    watchDpr();
    window.addEventListener('resize', resize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', resize);
      if (dprMq) dprMq.removeEventListener('change', onDprChange);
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
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={endPointer}
    onpointercancel={endPointer}
    onwheel={onWheel}
    oncontextmenu={(e) => e.preventDefault()}
  ></canvas>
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
</style>

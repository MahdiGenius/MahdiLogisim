<script lang="ts">
  import { onMount } from 'svelte';
  import { app, ZOOM_OPTIONS, type ToolId } from './lib/state.svelte';
  import { runAction } from './lib/actions';
  import TitleBar from './lib/components/TitleBar.svelte';
  import MenuBar from './lib/components/MenuBar.svelte';
  import MainToolbar from './lib/components/MainToolbar.svelte';
  import ExplorerToolbar from './lib/components/ExplorerToolbar.svelte';
  import ToolboxToolbar from './lib/components/ToolboxToolbar.svelte';
  import ExplorerTree from './lib/components/ExplorerTree.svelte';
  import SimTree from './lib/components/SimTree.svelte';
  import AttributesPane from './lib/components/AttributesPane.svelte';
  import ZoomControl from './lib/components/ZoomControl.svelte';
  import Canvas from './lib/components/Canvas.svelte';
  import DialogHost from './lib/components/DialogHost.svelte';
  import MobileMenu from './lib/components/MobileMenu.svelte';
  import MobileDrawer from './lib/components/MobileDrawer.svelte';

  let isMobile = $state(false);
  let resizing = $state(false);
  let zoomListOpen = $state(false);

  // ---- Install banner (phone + desktop) ----
  // Policy: an explicit dismissal snoozes the banner for 30 days, up to 3
  // dismissals total (then never again). Ignoring it (leaving without a click)
  // does not count, so it may appear again on a later visit. Installing ends it.
  const INSTALL_COUNT_KEY = 'mahdilogisim.installDismissCount';
  const INSTALL_LAST_DISMISS_KEY = 'mahdilogisim.installLastDismissAt';
  const INSTALL_DONE_KEY = 'mahdilogisim.installDone';
  const INSTALL_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;
  let installBanner = $state(false);
  const isIOS =
    typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
  function installDismissCount(): number {
    try {
      return Number(localStorage.getItem(INSTALL_COUNT_KEY)) || 0;
    } catch {
      return 0;
    }
  }
  function installSnoozed(): boolean {
    try {
      if (localStorage.getItem(INSTALL_DONE_KEY) === '1') return true;
      if (installDismissCount() >= 3) return true;
      const last = Number(localStorage.getItem(INSTALL_LAST_DISMISS_KEY)) || 0;
      if (last && Date.now() - last < INSTALL_SNOOZE_MS) return true;
      return false;
    } catch {
      return false;
    }
  }
  function recordInstallDismiss() {
    try {
      localStorage.setItem(INSTALL_COUNT_KEY, String(installDismissCount() + 1));
      localStorage.setItem(INSTALL_LAST_DISMISS_KEY, String(Date.now()));
    } catch {
      /* storage unavailable */
    }
  }
  function markInstallDone() {
    try {
      localStorage.setItem(INSTALL_DONE_KEY, '1');
    } catch {
      /* storage unavailable */
    }
  }
  function dismissInstall() {
    installBanner = false;
    recordInstallDismiss();
  }
  async function installFromBanner() {
    installBanner = false;
    await app.installApp();
    markInstallDone();
  }

  $effect(() => {
    document.title = app.windowTitle;
  });

  function onAction(action: string) {
    runAction(app, action);
  }

  // ---- Desktop splitter: Explorer tree <-> Attributes ----
  function startTreeDrag(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    const target = e.currentTarget as HTMLElement;
    const aside = target.parentElement as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startTree = app.treeFlex;
    resizing = true;
    const move = (ev: PointerEvent) => {
      const maxTree = Math.max(80, aside.clientHeight - 22 - 22 - 2 - 20 - 1 - 80);
      app.treeFlex = Math.min(maxTree, Math.max(64, startTree + (ev.clientY - startY)));
    };
    const up = (ev: PointerEvent) => {
      resizing = false;
      try {
        target.releasePointerCapture(ev.pointerId);
      } catch {
        /* ignore */
      }
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      app.persist();
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  }

  function resetTreeFlex() {
    app.treeFlex = 310;
    app.persist();
  }

  // ---- Desktop splitter: left pane width ----
  function startWidthDrag(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = app.leftWidth;
    resizing = true;
    const move = (ev: PointerEvent) => {
      const maxW = Math.min(560, Math.max(200, window.innerWidth - 330));
      app.leftWidth = Math.min(maxW, Math.max(150, startW + (ev.clientX - startX)));
    };
    const up = (ev: PointerEvent) => {
      resizing = false;
      try {
        target.releasePointerCapture(ev.pointerId);
      } catch {
        /* ignore */
      }
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      app.persist();
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  }

  function resetLeftWidth() {
    app.leftWidth = 244;
    app.persist();
  }

  // ---- Mobile shell helpers ----
  function openDrawer(tab: 'explorer' | 'attributes') {
    app.mobileDrawerTab = tab;
    app.mobileDrawerOpen = true;
    app.mobileMenuOpen = false;
    zoomListOpen = false;
    app.openMenu = null;
  }

  function openMobileMenu() {
    app.mobileMenuOpen = true;
    app.mobileDrawerOpen = false;
    zoomListOpen = false;
    app.openMenu = null;
  }

  function closeMobileOverlays() {
    app.mobileDrawerOpen = false;
    app.mobileMenuOpen = false;
    zoomListOpen = false;
  }

  onMount(() => {
    const mq = window.matchMedia('(max-width: 860px)');
    const update = () => {
      isMobile = mq.matches;
      closeMobileOverlays();
      app.openMenu = null;
    };
    update();
    mq.addEventListener('change', update);

    // Show the install banner unless installed, snoozed, or dismissed 3 times.
    let installTimer: ReturnType<typeof setTimeout> | undefined;
    const navStandalone = (navigator as { standalone?: boolean }).standalone === true;
    const isStandalone =
      navStandalone || window.matchMedia('(display-mode: standalone)').matches;
    if (!installSnoozed() && !isStandalone) {
      installTimer = setTimeout(() => {
        installBanner = true;
      }, 1200);
    }
    const onInstalled = () => {
      installBanner = false;
      markInstallDone();
    };
    window.addEventListener('appinstalled', onInstalled);

    // The app has its own context menu: suppress the browser menu everywhere
    // except inside editable text fields.
    const onContext = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
    };
    window.addEventListener('contextmenu', onContext);

    const TOOL_KEYS: ToolId[] = ['poke', 'edit', 'text', 'pin-in', 'pin-out', 'not', 'and', 'or'];

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (app.dialog) {
          app.dialog = null;
        } else if (app.openMenu) {
          app.openMenu = null;
        } else if (app.mobileDrawerOpen || app.mobileMenuOpen) {
          closeMobileOverlays();
        } else if (zoomListOpen) {
          zoomListOpen = false;
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (typing || app.dialog) return;

      const mod = e.ctrlKey || e.metaKey;
      if (!mod) {
        if (e.key === 'Delete' || e.key === 'Backspace') {
          if (app.hasSelection) {
            e.preventDefault();
            app.deleteSelection();
          }
        }
        return;
      }

      const k = e.key.toLowerCase();
      if (!e.shiftKey && !e.altKey && k >= '1' && k <= '8') {
        const tool = TOOL_KEYS[Number(k) - 1];
        if (tool) {
          e.preventDefault();
          app.selectTool(tool);
        }
        return;
      }
      if (e.altKey) return;

      if (k === 'z') {
        e.preventDefault();
        if (e.shiftKey) app.redo();
        else app.undo();
        return;
      }
      if (k === 'y') {
        e.preventDefault();
        app.redo();
        return;
      }
      if (e.shiftKey) {
        switch (k) {
          case 's':
            e.preventDefault();
            runAction(app, 'file.saveAs');
            break;
          case 'w':
            e.preventDefault();
            runAction(app, 'file.close');
            break;
          case 'arrowup':
            e.preventDefault();
            runAction(app, 'edit.raiseTop');
            break;
          case 'arrowdown':
            e.preventDefault();
            runAction(app, 'edit.lowerBottom');
            break;
          default:
            break;
        }
        return;
      }

      switch (k) {
        case 's':
          e.preventDefault();
          runAction(app, 'file.save');
          break;
        case 'o':
          e.preventDefault();
          runAction(app, 'file.open');
          break;
        case 'n':
          e.preventDefault();
          runAction(app, 'file.new');
          break;
        case 'c':
          if (app.hasSelection) {
            e.preventDefault();
            runAction(app, 'edit.copy');
          }
          break;
        case 'x':
          if (app.hasSelection) {
            e.preventDefault();
            runAction(app, 'edit.cut');
          }
          break;
        case 'v':
          if (app.canPaste) {
            e.preventDefault();
            runAction(app, 'edit.paste');
          }
          break;
        case 'a':
          e.preventDefault();
          runAction(app, 'edit.selectAll');
          break;
        case 'd':
          if (app.hasSelection) {
            e.preventDefault();
            runAction(app, 'edit.duplicate');
          }
          break;
        case 'e':
          e.preventDefault();
          runAction(app, 'sim.toggleRun');
          break;
        case 'r':
          e.preventDefault();
          runAction(app, 'sim.reset');
          break;
        case 'i':
          if (!app.simEnabled) {
            e.preventDefault();
            runAction(app, 'sim.step');
          }
          break;
        case 'k':
          e.preventDefault();
          runAction(app, 'sim.toggleTicks');
          break;
        case 't':
          e.preventDefault();
          runAction(app, 'sim.tickOnce');
          break;
        case 'arrowup':
          if (app.selComponents.length > 0) {
            e.preventDefault();
            runAction(app, 'edit.raise');
          }
          break;
        case 'arrowdown':
          if (app.selComponents.length > 0) {
            e.preventDefault();
            runAction(app, 'edit.lower');
          }
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      mq.removeEventListener('change', update);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('contextmenu', onContext);
      window.removeEventListener('appinstalled', onInstalled);
      if (installTimer !== undefined) clearTimeout(installTimer);
    };
  });
</script>

{#if isMobile}
  <div class="app mobile">
    <header class="m-header">
      <img class="m-appicon px" src="/img/logisim-icon-16.png" alt="" width="16" height="16" />
      <span class="m-title">{app.windowTitle}</span>
      <button
        type="button"
        class="m-iconbtn"
        aria-label="Open application menu"
        aria-haspopup="dialog"
        onclick={openMobileMenu}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <path d="M2 4h14M2 9h14M2 14h14" stroke="currentColor" stroke-width="2" fill="none" />
        </svg>
      </button>
      <button
        type="button"
        class="m-iconbtn"
        aria-label="Open explorer and attributes"
        aria-haspopup="dialog"
        onclick={() => openDrawer('explorer')}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <rect x="2" y="2.5" width="14" height="13" fill="none" stroke="currentColor" stroke-width="1.5" />
          <path d="M7 2.5v13" stroke="currentColor" stroke-width="1.5" />
        </svg>
      </button>
    </header>

    <MainToolbar variant="mobile" />

    <div class="m-canvas">
      <Canvas />
    </div>

    <footer class="m-zoombar">
      <button type="button" class="m-zbtn" aria-label="Zoom out" onclick={() => app.zoomOut()}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M2 7h10" stroke="currentColor" stroke-width="2" />
        </svg>
      </button>
      <button
        type="button"
        class="m-zlabel"
        aria-label="Zoom level {app.zoomLabel}"
        aria-haspopup="listbox"
        aria-expanded={zoomListOpen}
        onclick={() => (zoomListOpen = !zoomListOpen)}
      >
        {app.zoomLabel}
      </button>
      <button type="button" class="m-zbtn" aria-label="Zoom in" onclick={() => app.zoomIn()}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M2 7h10M7 2v10" stroke="currentColor" stroke-width="2" />
        </svg>
      </button>
      <button
        type="button"
        class="m-zbtn"
        aria-label="Undo"
        disabled={!app.canUndo}
        onclick={() => app.undo()}
      >
        <svg width="15" height="15" viewBox="0 0 14 14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M5.5 2.5 L2.5 5.5 L5.5 8.5 M2.5 5.5 H9 a2.5 2.5 0 0 1 0 5 H6" />
        </svg>
      </button>
      <button
        type="button"
        class="m-zbtn"
        aria-label="Redo"
        disabled={!app.canRedo}
        onclick={() => app.redo()}
      >
        <svg width="15" height="15" viewBox="0 0 14 14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <g transform="translate(14 0) scale(-1 1)">
            <path d="M5.5 2.5 L2.5 5.5 L5.5 8.5 M2.5 5.5 H9 a2.5 2.5 0 0 1 0 5 H6" />
          </g>
        </svg>
      </button>
      <span class="m-zspacer"></span>
      <button
        type="button"
        class="m-zbtn wide {app.showGrid ? 'on' : ''}"
        aria-pressed={app.showGrid}
        aria-label="Toggle grid"
        onclick={() => app.toggleGrid()}
      >
        # Grid
      </button>
      <button
        type="button"
        class="m-zbtn wide"
        aria-label="Open explorer"
        onclick={() => openDrawer('explorer')}
      >
        Explorer
      </button>
      {#if zoomListOpen}
        <div class="m-zoomlist" role="listbox" aria-label="Zoom options">
          {#each ZOOM_OPTIONS as z}
            <button
              type="button"
              role="option"
              aria-selected={Math.abs(app.zoom - z) < 0.5}
              class="m-zoomopt {Math.abs(app.zoom - z) < 0.5 ? 'active' : ''}"
              onclick={() => {
                app.setZoom(z);
                zoomListOpen = false;
              }}
            >
              {z}%
            </button>
          {/each}
        </div>
      {/if}
    </footer>

    {#if app.mobileDrawerOpen}
      <MobileDrawer />
    {/if}
    {#if app.mobileMenuOpen}
      <MobileMenu />
    {/if}
  </div>
{:else}
  <div class="app desktop {resizing ? 'resizing' : ''}">
    <TitleBar />
    <MenuBar onaction={onAction} />
    <MainToolbar variant="desktop" />

    <div class="workspace">
      <aside class="left-pane" style:width={`${app.leftWidth + 3}px`}>
        <ExplorerToolbar />
        <div class="sub-toolbar">
          {#if app.explorerView === 'toolbox'}
            <ToolboxToolbar />
          {:else}
            <span class="sim-strip-label">
              {app.simEnabled
                ? `Simulation — tick ${app.simResult ? app.simMemory.ticks : 0}`
                : 'Simulation paused'}
            </span>
          {/if}
        </div>

        <div class="tree-frame" style:height={`${app.treeFlex}px`}>
          {#if app.explorerView === 'toolbox'}
            <ExplorerTree />
          {:else}
            <SimTree />
          {/if}
        </div>

        <div
          class="hsplit"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize explorer and attributes"
          title="Drag to resize"
          onpointerdown={startTreeDrag}
          ondblclick={resetTreeFlex}
        ></div>

        <AttributesPane />
        <ZoomControl />

        <div
          class="vsplit"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize explorer width"
          title="Drag to resize"
          onpointerdown={startWidthDrag}
          ondblclick={resetLeftWidth}
        ></div>
      </aside>

      <div class="canvas-area">
        <Canvas />
      </div>
    </div>
  </div>
{/if}

{#if installBanner}
  <div class="install-banner" role="dialog" aria-label="Install MahdiLogisim">
    <img class="install-icon" src="/img/pwa-192.png" alt="" width="44" height="44" />
    <div class="install-texts">
      <div class="install-title">Install MahdiLogisim</div>
      <div class="install-sub">
        {#if app.installAvailable}
          Add it to your home screen{isMobile ? '' : ' / desktop'} for offline, full-screen use.
        {:else if isIOS}
          Tap Share, then “Add to Home Screen”.
        {:else}
          Open your browser menu and choose “Install app”.
        {/if}
      </div>
    </div>
    {#if app.installAvailable}
      <button type="button" class="install-btn" onclick={installFromBanner}>Install</button>
    {/if}
    <button type="button" class="install-x" aria-label="Dismiss" onclick={dismissInstall}>×</button>
  </div>
{/if}

<DialogHost />

{#if app.toast}
  <div class="toast" role="status" aria-live="polite">
    <img class="px" src="/img/logisim-icon-16.png" alt="" width="16" height="16" />
    <span>{app.toast}</span>
  </div>
{/if}

<style>
  .app {
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: #f0f0f0;
  }

  /* ================= Desktop window ================= */
  .app.desktop {
    display: flex;
    flex-direction: column;
  }

  .app.desktop.resizing {
    user-select: none;
    -webkit-user-select: none;
    cursor: default;
  }

  .workspace {
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: stretch;
  }

  .left-pane {
    flex: none;
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: #f0f0f0;
    border-right: 2px solid #828790;
  }

  .sub-toolbar {
    flex: none;
    height: 22px;
    background: #f0f0f0;
    border-bottom: 1px solid #828790;
    display: flex;
    align-items: flex-start;
    overflow: hidden;
  }

  .sim-strip-label {
    padding: 3px 6px 0;
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-size: 11px;
    color: #333333;
  }

  .tree-frame {
    flex: none;
    position: relative;
    min-height: 0;
    background: #ffffff;
    border-left: 1px solid #828790;
    overflow: hidden;
  }

  .hsplit {
    flex: none;
    height: 2px;
    background: #828790;
    cursor: row-resize;
    touch-action: none;
    position: relative;
    z-index: 3;
  }

  .hsplit::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: -3px;
    bottom: -3px;
  }

  .vsplit {
    position: absolute;
    top: 0;
    bottom: 0;
    right: -5px;
    width: 8px;
    z-index: 40;
    cursor: col-resize;
    touch-action: none;
  }

  .canvas-area {
    flex: 1;
    min-width: 0;
    position: relative;
    background: #ffffff;
    border-right: 1px solid #828790;
    border-bottom: 1px solid #828790;
    overflow: hidden;
  }

  /* ================= Mobile shell ================= */
  .app.mobile {
    display: flex;
    flex-direction: column;
    height: 100dvh;
    background: #f0f0f0;
  }

  .m-header {
    flex: none;
    height: calc(42px + env(safe-area-inset-top));
    padding: env(safe-area-inset-top) 2px 0 10px;
    background: #ffffff;
    border-bottom: 1px solid #a0a0a0;
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .m-appicon {
    flex: none;
    display: block;
    width: 16px;
    height: 16px;
  }

  .m-title {
    flex: 1;
    min-width: 0;
    margin-left: 6px;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 12px;
    font-weight: 600;
    color: #222222;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .m-iconbtn {
    flex: none;
    width: 40px;
    height: 40px;
    padding: 0;
    border: 0;
    background: transparent;
    color: #222222;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .m-iconbtn:active {
    background: #e5f1fb;
  }

  .m-canvas {
    flex: 1;
    min-height: 0;
    position: relative;
    background: #ffffff;
  }

  .m-zoombar {
    flex: none;
    position: relative;
    min-height: 48px;
    padding: 3px 4px calc(3px + env(safe-area-inset-bottom));
    background: #f0f0f0;
    border-top: 1px solid #828790;
    display: flex;
    align-items: stretch;
    gap: 3px;
  }

  .install-banner {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    width: min(440px, calc(100vw - 24px));
    bottom: calc(60px + env(safe-area-inset-bottom));
    z-index: 80;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 10px 12px 14px;
    background: #ffffff;
    border: 1px solid #707070;
    border-radius: 12px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    animation: install-in 0.35s ease-out;
  }

  @keyframes install-in {
    from {
      opacity: 0;
      transform: translate(-50%, 14px);
    }
    to {
      opacity: 1;
      transform: translate(-50%, 0);
    }
  }

  .install-icon {
    flex: none;
    border-radius: 10px;
  }

  .install-texts {
    flex: 1;
    min-width: 0;
  }

  .install-title {
    font-size: 14px;
    font-weight: 700;
    color: #000000;
  }

  .install-sub {
    font-size: 12px;
    color: #444444;
    line-height: 1.35;
  }

  .install-btn {
    flex: none;
    height: 36px;
    padding: 0 16px;
    border: 1px solid #005a9e;
    border-radius: 6px;
    background: #0078d7;
    color: #ffffff;
    font-family: inherit;
    font-size: 13px;
    font-weight: 600;
  }

  .install-btn:active {
    background: #005a9e;
  }

  .install-x {
    flex: none;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    background: transparent;
    color: #555555;
    font-family: inherit;
    font-size: 20px;
    line-height: 1;
  }

  .m-zbtn,
  .m-zlabel {
    min-width: 42px;
    height: 40px;
    padding: 0 8px;
    border: 1px solid #adadad;
    border-radius: 2px;
    background: linear-gradient(#fbfbfb, #e9e9e9);
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-size: 13px;
    font-weight: 600;
    color: #111111;
    display: flex;
    align-items: center;
    justify-content: center;
    white-space: nowrap;
  }

  .m-zbtn:active,
  .m-zlabel:active {
    background: #cce8ff;
    border-color: #0078d7;
  }

  .m-zbtn.wide {
    padding: 0 10px;
    font-size: 12px;
  }

  .m-zbtn.on {
    background: #cce8ff;
    border-color: #0078d7;
  }

  .m-zbtn:disabled {
    opacity: 0.35;
  }

  .m-zlabel {
    min-width: 62px;
    font-weight: 700;
  }

  .m-zspacer {
    flex: 1;
  }

  .m-zoomlist {
    position: absolute;
    left: 4px;
    bottom: calc(100% + 2px);
    min-width: 92px;
    background: #ffffff;
    border: 1px solid #828790;
    box-shadow: 0 -2px 10px rgba(0, 0, 0, 0.22);
    display: flex;
    flex-direction: column;
    z-index: 50;
    padding: 2px 0;
  }

  .m-zoomopt {
    height: 40px;
    padding: 0 14px;
    border: 0;
    background: transparent;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 14px;
    color: #111111;
    text-align: left;
  }

  .m-zoomopt.active {
    font-weight: 700;
    background: #e5f3ff;
  }

  .m-zoomopt:active {
    background: #cce8ff;
  }

  /* ---- Transient status message (status bar replacement) ---- */
  .toast {
    position: fixed;
    left: 50%;
    bottom: 34px;
    transform: translateX(-50%);
    max-width: min(560px, calc(100vw - 24px));
    z-index: 1500;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 14px 7px 10px;
    background: #f5f5f5;
    border: 1px solid #828790;
    box-shadow: 2px 3px 8px rgba(0, 0, 0, 0.28);
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 12px;
    line-height: 1.35;
    color: #000000;
    pointer-events: none;
    animation: toast-in 0.14s ease-out;
  }

  .toast img {
    flex: none;
    display: block;
  }

  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translate(-50%, 6px);
    }
    to {
      opacity: 1;
      transform: translate(-50%, 0);
    }
  }

  @media (max-width: 860px) {
    .toast {
      bottom: calc(64px + env(safe-area-inset-bottom));
    }
  }
</style>

<script lang="ts">
  import { app } from '../state.svelte';

  let el: HTMLElement | undefined = $state();

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (el) {
        await el.requestFullscreen();
      }
    } catch {
      /* fullscreen unavailable (e.g. iOS) */
    }
  }

  function minimize() {
    app.notify('The browser manages window controls — this title strip is part of the MahdiLogisim look');
  }

  function close() {
    app.notify('Close this browser tab to exit MahdiLogisim');
  }
</script>

<div class="titlebar" role="banner" bind:this={el} ondblclick={toggleFullscreen}>
  <img
    class="tb-icon px"
    src="/img/logisim-icon-16.png"
    alt=""
    width="16"
    height="16"
    draggable="false"
  />
  <span class="tb-title">{app.windowTitle}</span>
  <div class="tb-controls">
    <button type="button" class="tb-btn" aria-label="Minimize" title="Minimize" onclick={minimize}>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <path d="M0 5.5h10" stroke="currentColor" stroke-width="1" />
      </svg>
    </button>
    <button
      type="button"
      class="tb-btn"
      aria-label="Maximize or restore"
      title="Maximize / restore"
      onclick={toggleFullscreen}
    >
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1" />
      </svg>
    </button>
    <button type="button" class="tb-btn tb-close" aria-label="Close" title="Close" onclick={close}>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor" stroke-width="1" />
      </svg>
    </button>
  </div>
</div>

<style>
  .titlebar {
    flex: none;
    position: relative;
    height: 32px;
    background: #ffffff;
    user-select: none;
    -webkit-user-select: none;
    touch-action: manipulation;
  }

  .tb-icon {
    position: absolute;
    left: 8px;
    top: 6px;
    display: block;
    width: 16px;
    height: 16px;
  }

  .tb-title {
    position: absolute;
    left: 30px;
    right: 150px;
    top: 0;
    height: 32px;
    line-height: 30px;
    font-family: Tahoma, 'Segoe UI', Roboto, Arial, sans-serif;
    font-size: 12px;
    font-weight: 400;
    color: #999999;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tb-controls {
    position: absolute;
    right: 0;
    top: 0;
    height: 32px;
    display: flex;
  }

  .tb-btn {
    width: 46px;
    height: 32px;
    padding: 0;
    border: 0;
    background: transparent;
    color: #999999;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: default;
  }

  .tb-btn svg {
    display: block;
    shape-rendering: crispEdges;
  }

  .tb-btn:hover {
    background: #e9e9e9;
    color: #333333;
  }

  .tb-close:hover {
    background: #e81123;
    color: #ffffff;
  }

  .tb-btn:focus-visible {
    outline: 1px dotted #000;
    outline-offset: -4px;
  }
</style>

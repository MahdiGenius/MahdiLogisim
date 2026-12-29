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
    right: 12px;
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

</style>

<script lang="ts">
  import { app } from '../state.svelte';

  let showGrid = $state(true);

  $effect(() => {
    if (app.dialog === 'preferences') showGrid = app.showGrid;
  });

  function close() {
    app.dialog = null;
  }

  function ok() {
    if (app.dialog === 'preferences') {
      app.showGrid = showGrid;
      app.persist();
    }
    close();
  }

  function reset() {
    showGrid = true;
    app.setZoom(100);
  }
</script>

{#if app.dialog}
  <div
    class="dlg-backdrop"
    role="presentation"
    onpointerdown={(e) => {
      if (e.target === e.currentTarget) close();
    }}
  >
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
      <div class="dlg-titlebar">
        <span id="dlg-title">{app.dialog === 'about' ? 'About MahdiLogisim' : 'Preferences'}</span>
        <button type="button" class="dlg-x" aria-label="Close" title="Close" onclick={close}>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor" stroke-width="1" />
          </svg>
        </button>
      </div>

      {#if app.dialog === 'about'}
        <div class="dlg-body about-body">
          <img class="about-icon px" src="/img/logisim-icon-48.png" width="48" height="48" alt="" />
          <div class="about-text">
            <h2>MahdiLogisim <span>0.1.0 — Milestone 0</span></h2>
            <p>
              A browser rebuild of Logisim 2.7.2 for Al-Safwa University — Computer Techniques
              Engineering. Design and simulate logic circuits on desktop, Android and iPhone.
            </p>
            <p class="muted">
              Based on Logisim by Carl Burch and contributors. Free software under the GNU GPL v2.
              MahdiLogisim is an independent project and is not affiliated with the original Logisim
              project.
            </p>
          </div>
        </div>
      {:else}
        <div class="dlg-body prefs-body">
          <label class="check">
            <input type="checkbox" bind:checked={showGrid} />
            <span>Show grid (canvas dots)</span>
          </label>
          <p class="muted">
            The full Logisim options — layout, toolbar placement, tick frequency and more — arrive
            as the simulator is built.
          </p>
        </div>
      {/if}

      <div class="dlg-buttons">
        {#if app.dialog === 'preferences'}
          <button type="button" class="win-btn" onclick={reset}>Reset</button>
        {/if}
        <span class="spacer"></span>
        <button type="button" class="win-btn default" onclick={ok}>OK</button>
        <button type="button" class="win-btn" onclick={close}>Cancel</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .dlg-backdrop {
    position: fixed;
    inset: 0;
    z-index: 900;
    background: rgba(0, 0, 0, 0.28);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .dlg {
    width: min(420px, 100%);
    background: #f0f0f0;
    border: 1px solid #707070;
    box-shadow: 0 6px 22px rgba(0, 0, 0, 0.35);
    font-family: Tahoma, 'Segoe UI', Verdana, sans-serif;
    font-size: 11px;
    color: #000000;
  }

  .dlg-titlebar {
    height: 30px;
    background: #ffffff;
    display: flex;
    align-items: center;
    padding-left: 10px;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 12px;
    color: #333333;
    border-bottom: 1px solid #d9d9d9;
    user-select: none;
  }

  .dlg-titlebar span {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .dlg-x {
    width: 44px;
    height: 30px;
    padding: 0;
    border: 0;
    background: transparent;
    color: #555555;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: default;
  }

  .dlg-x:hover {
    background: #e81123;
    color: #ffffff;
  }

  .dlg-body {
    padding: 14px;
    line-height: 1.5;
  }

  .about-body {
    display: flex;
    gap: 14px;
    align-items: flex-start;
  }

  .about-icon {
    flex: none;
    display: block;
    width: 48px;
    height: 48px;
  }

  .about-text {
    min-width: 0;
  }

  .about-text h2 {
    margin: 0 0 6px;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 15px;
    font-weight: 600;
    color: #000000;
  }

  .about-text h2 span {
    font-size: 11px;
    font-weight: 400;
    color: #666666;
  }

  .about-text p {
    margin: 0 0 6px;
  }

  .muted {
    color: #555555;
  }

  .prefs-body .check {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 10px;
    font-size: 12px;
    cursor: default;
  }

  .prefs-body .check input {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: #0078d7;
  }

  .dlg-buttons {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 12px 12px;
  }

  .dlg-buttons .spacer {
    flex: 1;
  }

  .win-btn {
    min-width: 76px;
    height: 24px;
    padding: 0 12px;
    background: linear-gradient(#f2f2f2, #e1e1e1);
    border: 1px solid #adadad;
    border-radius: 2px;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 12px;
    color: #000000;
    cursor: default;
  }

  .win-btn:hover {
    background: linear-gradient(#e5f1fb, #cce4f7);
    border-color: #0078d7;
  }

  .win-btn.default {
    border-color: #0078d7;
    box-shadow: inset 0 0 0 1px #0078d7;
  }

  .win-btn:active {
    background: #cce4f7;
  }
</style>

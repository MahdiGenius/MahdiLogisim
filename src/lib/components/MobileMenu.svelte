<script lang="ts">
  import { app } from '../state.svelte';
  import { buildMenus, type MenuItemDef } from '../menus';
  import { runAction } from '../actions';

  const menus = $derived(buildMenus(app));
  let openSection = $state<string | null>('file');
  let openSub = $state<string | null>(null);

  function close() {
    app.mobileMenuOpen = false;
  }

  function run(item: MenuItemDef) {
    if (item.disabled || item.kind === 'submenu' || item.kind === 'separator') return;
    const action = item.action;
    close();
    if (action) runAction(app, action);
  }

  function toggleSub(key: string) {
    openSub = openSub === key ? null : key;
  }
</script>

<div
  class="m-backdrop"
  role="presentation"
  onpointerdown={(e) => {
    if (e.target === e.currentTarget) close();
  }}
>
  <div class="m-menu" role="dialog" aria-modal="true" aria-label="Application menu">
    <header class="m-menu-head">
      <span class="m-menu-title">Menu</span>
      <button type="button" class="m-close" onclick={close}>Done</button>
    </header>
    <div class="m-menu-scroll">
      {#each menus as menu (menu.id)}
        <section class="m-sec-block">
          <button
            type="button"
            class="m-sec"
            aria-expanded={openSection === menu.id}
            onclick={() => (openSection = openSection === menu.id ? null : menu.id)}
          >
            <span>{menu.label}</span>
            <span class="m-caret {openSection === menu.id ? 'open' : ''}">›</span>
          </button>
          {#if openSection === menu.id}
            <div class="m-items">
              {#each menu.items as item, i}
                {#if item.kind === 'separator'}
                  <div class="m-sep" role="separator"></div>
                {:else if item.kind === 'submenu'}
                  <button
                    type="button"
                    class="m-item {item.disabled ? 'disabled' : ''}"
                    disabled={item.disabled}
                    aria-expanded={openSub === `${menu.id}:${i}`}
                    onclick={() => toggleSub(`${menu.id}:${i}`)}
                  >
                    <span class="m-check">{item.checked ? '✓' : ''}</span>
                    <span class="m-item-label">{item.label}</span>
                    {#if item.accel}<span class="m-accel">{item.accel}</span>{/if}
                    <span class="m-sub-arrow {openSub === `${menu.id}:${i}` ? 'open' : ''}">›</span>
                  </button>
                  {#if openSub === `${menu.id}:${i}` && item.items && item.items.length > 0}
                    <div class="m-subitems">
                      {#each item.items as sub (`${item.label}:${sub.label}`)}
                        {#if sub.kind === 'separator'}
                          <div class="m-sep" role="separator"></div>
                        {:else}
                          <button
                            type="button"
                            class="m-item sub {sub.disabled ? 'disabled' : ''}"
                            disabled={sub.disabled}
                            onclick={() => run(sub)}
                          >
                            <span class="m-check">{sub.checked ? (sub.radio ? '●' : '✓') : ''}</span>
                            <span class="m-item-label">{sub.label}</span>
                          </button>
                        {/if}
                      {/each}
                    </div>
                  {/if}
                {:else}
                  <button
                    type="button"
                    class="m-item {item.disabled ? 'disabled' : ''}"
                    disabled={item.disabled}
                    onclick={() => run(item)}
                  >
                    <span class="m-check">{item.checked ? '✓' : ''}</span>
                    <span class="m-item-label">{item.label}</span>
                    {#if item.accel}<span class="m-accel">{item.accel}</span>{/if}
                  </button>
                {/if}
              {/each}
            </div>
          {/if}
        </section>
      {/each}
      <p class="m-menu-note">
        Same menus, same order as Logisim 2.7.2. Items planned for later milestones show a short
        note when tapped.
      </p>
    </div>
  </div>
</div>

<style>
  .m-backdrop {
    position: fixed;
    inset: 0;
    z-index: 720;
    background: rgba(0, 0, 0, 0.35);
    display: flex;
    justify-content: flex-end;
  }

  .m-menu {
    width: min(88vw, 360px);
    height: 100%;
    background: #f0f0f0;
    border-left: 1px solid #828790;
    display: flex;
    flex-direction: column;
    box-shadow: -3px 0 12px rgba(0, 0, 0, 0.25);
    padding-top: env(safe-area-inset-top);
  }

  .m-menu-head {
    flex: none;
    height: 46px;
    background: #ffffff;
    border-bottom: 1px solid #a0a0a0;
    display: flex;
    align-items: center;
    padding: 0 6px 0 14px;
  }

  .m-menu-title {
    flex: 1;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 15px;
    font-weight: 600;
    color: #111111;
  }

  .m-close {
    height: 36px;
    min-width: 64px;
    padding: 0 12px;
    border: 1px solid #adadad;
    border-radius: 2px;
    background: linear-gradient(#f2f2f2, #e1e1e1);
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 13px;
    color: #000000;
  }

  .m-menu-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    padding-bottom: calc(16px + env(safe-area-inset-bottom));
  }

  .m-sec-block {
    border-bottom: 1px solid #d0d0d0;
  }

  .m-sec {
    width: 100%;
    height: 44px;
    display: flex;
    align-items: center;
    padding: 0 14px;
    border: 0;
    background: #f0f0f0;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 14px;
    font-weight: 600;
    color: #111111;
    text-align: left;
  }

  .m-sec:active {
    background: #e0e0e0;
  }

  .m-caret {
    margin-left: auto;
    font-weight: 400;
    font-size: 18px;
    color: #555555;
    transform: rotate(90deg);
    transition: transform 0.12s ease;
  }

  .m-caret.open {
    transform: rotate(-90deg);
  }

  .m-items {
    background: #ffffff;
    border-top: 1px solid #d7d7d7;
    padding: 2px 0 4px;
  }

  .m-item {
    width: 100%;
    min-height: 42px;
    display: flex;
    align-items: center;
    padding: 0 12px 0 0;
    border: 0;
    background: transparent;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 14px;
    color: #111111;
    text-align: left;
  }

  .m-item:active:not(:disabled) {
    background: #cce8ff;
  }

  .m-item.sub {
    background: #f7f7f7;
    padding-left: 14px;
  }

  .m-item.disabled {
    color: #8a8a8a;
  }

  .m-check {
    flex: none;
    width: 34px;
    text-align: center;
    font-size: 12px;
    color: #111111;
  }

  .m-item-label {
    flex: 1;
    min-width: 0;
  }

  .m-accel {
    flex: none;
    margin-left: 8px;
    font-size: 12px;
    color: #777777;
  }

  .m-sub-arrow {
    flex: none;
    margin-left: 8px;
    font-size: 17px;
    color: #555555;
    transform: rotate(90deg);
    transition: transform 0.12s ease;
  }

  .m-sub-arrow.open {
    transform: rotate(-90deg);
  }

  .m-subitems {
    background: #f7f7f7;
  }

  .m-sep {
    height: 1px;
    background: #d7d7d7;
    margin: 3px 12px 3px 34px;
  }

  .m-menu-note {
    margin: 14px;
    font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
    font-size: 12px;
    line-height: 1.45;
    color: #666666;
  }
</style>

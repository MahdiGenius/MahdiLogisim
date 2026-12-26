<script lang="ts">
  import { onMount } from 'svelte';
  import { app } from '../state.svelte';
  import { buildMenus, type MenuItemDef } from '../menus';

  let { onaction }: { onaction: (action: string) => void } = $props();

  const menus = $derived(buildMenus(app));
  const activeMenu = $derived(menus.find((m) => m.id === app.openMenu) ?? null);

  let rootEl: HTMLDivElement;
  const buttonEls: Record<string, HTMLButtonElement | undefined> = {};
  let drop = $state({ left: 0, top: 0, flipSubmenu: false });
  let openSub = $state<number | null>(null);

  function positionFor(id: string) {
    const btn = buttonEls[id];
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const left = Math.max(1, Math.min(r.left, window.innerWidth - 260));
    drop = { left, top: r.bottom, flipSubmenu: left > window.innerWidth - 520 };
    openSub = null;
  }

  function openMenu(id: string) {
    positionFor(id);
    app.openMenu = id;
  }

  function toggle(id: string, e: MouseEvent) {
    e.stopPropagation();
    if (app.openMenu === id) closeAll();
    else openMenu(id);
  }

  function hover(id: string) {
    if (app.openMenu && app.openMenu !== id) openMenu(id);
  }

  function closeAll() {
    app.openMenu = null;
    openSub = null;
  }

  function run(item: MenuItemDef) {
    if (item.disabled || item.kind === 'submenu' || item.kind === 'separator') return;
    closeAll();
    if (item.action) onaction(item.action);
  }

  function onSubmenuEnter(item: MenuItemDef, index: number) {
    if (item.disabled) {
      openSub = null;
      return;
    }
    openSub = index;
  }

  function onSubmenuClick(item: MenuItemDef, index: number, e: MouseEvent) {
    e.stopPropagation();
    if (item.disabled) return;
    openSub = openSub === index ? null : index;
  }

  function onWindowPointerDown(e: PointerEvent) {
    if (rootEl && !rootEl.contains(e.target as Node)) closeAll();
  }

  function onKey(e: KeyboardEvent) {
    if (!app.openMenu) return;
    if (e.key === 'Escape') {
      closeAll();
      return;
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const idx = menus.findIndex((m) => m.id === app.openMenu);
      if (idx < 0) return;
      const next = menus[(idx + (e.key === 'ArrowRight' ? 1 : menus.length - 1)) % menus.length];
      e.preventDefault();
      openMenu(next.id);
      buttonEls[next.id]?.focus();
    }
  }

  function onResize() {
    if (app.openMenu) positionFor(app.openMenu);
  }

  onMount(() => {
    window.addEventListener('pointerdown', onWindowPointerDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', closeAll);
    return () => {
      window.removeEventListener('pointerdown', onWindowPointerDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', closeAll);
    };
  });
</script>

{#snippet leafRow(it: MenuItemDef)}
  <button
    type="button"
    role={it.radio ? 'menuitemradio' : it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
    class="menu-item {it.disabled ? 'disabled' : ''}"
    aria-disabled={it.disabled ? 'true' : undefined}
    aria-checked={it.radio || it.checked !== undefined ? !!it.checked : undefined}
    tabindex={it.disabled ? -1 : 0}
    onclick={(e) => {
      e.stopPropagation();
      run(it);
    }}
  >
    <span class="gutter" aria-hidden="true">{#if it.checked}{it.radio ? '●' : '✓'}{/if}</span>
    <span class="label">{it.label}</span>
    {#if it.accel}<span class="accel">{it.accel}</span>{/if}
  </button>
{/snippet}

<div class="menubar-root" bind:this={rootEl}>
  <div class="menubar" role="menubar" aria-label="Application menu">
    {#each menus as menu (menu.id)}
      <button
        type="button"
        role="menuitem"
        class="menu-title {app.openMenu === menu.id ? 'open' : ''}"
        aria-haspopup="true"
        aria-expanded={app.openMenu === menu.id}
        bind:this={buttonEls[menu.id]}
        onclick={(e) => toggle(menu.id, e)}
        onmouseenter={() => hover(menu.id)}
      >
        {menu.label}
      </button>
    {/each}
  </div>

  {#if activeMenu}
    <div
      class="dropdown"
      role="menu"
      aria-label={activeMenu.label}
      style:left={`${drop.left}px`}
      style:top={`${drop.top}px`}
    >
      {#each activeMenu.items as item, i}
        {#if item.kind === 'separator'}
          <div class="menu-sep" role="separator"></div>
        {:else if item.kind === 'submenu'}
          <div
            class="menu-item-wrap"
            role="none"
            onmouseenter={() => onSubmenuEnter(item, i)}
          >
            <button
              type="button"
              role="menuitem"
              class="menu-item {item.disabled ? 'disabled' : ''} {openSub === i && !item.disabled ? 'highlight' : ''}"
              aria-disabled={item.disabled ? 'true' : undefined}
              aria-haspopup="true"
              aria-expanded={openSub === i}
              tabindex={item.disabled ? -1 : 0}
              onclick={(e) => onSubmenuClick(item, i, e)}
            >
              <span class="gutter" aria-hidden="true"></span>
              <span class="label">{item.label}</span>
              <span class="arrow" aria-hidden="true">›</span>
            </button>
            {#if openSub === i && item.items && item.items.length > 0}
              <div class="dropdown submenu {drop.flipSubmenu ? 'flip' : ''}" role="menu">
                {#each item.items as sub (sub.label)}
                  {#if sub.kind === 'separator'}
                    <div class="menu-sep" role="separator"></div>
                  {:else}
                    {@render leafRow(sub)}
                  {/if}
                {/each}
              </div>
            {/if}
          </div>
        {:else}
          {@render leafRow(item)}
        {/if}
      {/each}
    </div>
  {/if}
</div>

<style>
  .menubar-root {
    flex: none;
    position: relative;
    z-index: 300;
    background: #ffffff;
    padding-bottom: 1px;
  }

  .menubar {
    height: 19px;
    background: #ffffff;
    border-bottom: 1px solid #a0a0a0;
    display: flex;
    align-items: center;
    padding: 0;
    white-space: nowrap;
    overflow: hidden;
    font-family: var(--font-menu);
    font-size: 12px;
    line-height: 16px;
  }

  .menu-title {
    appearance: none;
    position: relative;
    top: -1px;
    flex: none;
    height: 18px;
    margin: 0;
    padding: 0 5.5px;
    border: 1px solid transparent;
    background: transparent;
    font-family: var(--font-menu);
    font-size: 12px;
    font-weight: 400;
    line-height: 16px;
    color: #000;
    cursor: default;
  }

  /* Per-item kerning nudges measured against the Java Windows L&F reference. */
  .menu-title:nth-child(3) {
    padding-right: 3.5px;
  }

  .menu-title:nth-child(5) {
    margin-left: 1px;
  }

  .menu-title.open {
    background: #e5f3ff;
    border-color: #cce8ff;
  }

  .menu-title:hover:not(.open) {
    background: #f0f8ff;
  }

  .menu-title:focus-visible {
    outline: none;
    border-color: #7eb4ea;
  }

  .dropdown {
    position: fixed;
    z-index: 1000;
    min-width: 200px;
    width: max-content;
    background: #f2f2f2;
    border: 1px solid #a0a0a0;
    box-shadow: 2px 2px 3px rgba(0, 0, 0, 0.25);
    padding: 2px 0;
    font-family: var(--font-menu);
    font-size: 12px;
    color: #000;
    cursor: default;
  }

  .dropdown::before {
    content: '';
    position: absolute;
    left: 1px;
    top: 1px;
    bottom: 1px;
    width: 33px;
    background: #f0f0f0;
    pointer-events: none;
  }

  .dropdown.submenu {
    position: absolute;
    left: 100%;
    top: -3px;
    min-width: 160px;
  }

  .dropdown.submenu.flip {
    left: auto;
    right: 100%;
  }

  .menu-item-wrap {
    position: relative;
  }

  .menu-item {
    appearance: none;
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    width: 100%;
    height: 22px;
    margin: 0;
    padding: 0 10px 0 0;
    border: 0;
    background: transparent;
    font-family: var(--font-menu);
    font-size: 12px;
    line-height: 16px;
    color: #000;
    text-align: left;
    white-space: nowrap;
    cursor: default;
  }

  .menu-item:hover:not(.disabled),
  .menu-item.highlight:not(.disabled) {
    background: #cce8ff;
  }

  .menu-item.disabled {
    color: #6d6d6d;
  }

  .gutter {
    flex: none;
    width: 34px;
    height: 22px;
    line-height: 22px;
    text-align: center;
    font-size: 12px;
    color: #000;
  }

  .label {
    padding-left: 0;
  }

  .accel {
    margin-left: auto;
    padding-left: 36px;
    color: #000;
  }

  .menu-item.disabled .accel {
    color: #6d6d6d;
  }

  .arrow {
    margin-left: auto;
    padding-left: 30px;
    font-size: 14px;
    line-height: 1;
    color: #000;
  }

  .menu-sep {
    position: relative;
    z-index: 1;
    height: 1px;
    background: #d7d7d7;
    margin: 3px 6px 3px 39px;
  }
</style>

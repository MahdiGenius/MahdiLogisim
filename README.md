# MahdiLogisim

**Classic Logisim 2.7.2, rebuilt for the browser — desktop, Android and iPhone.**

[![Live app](https://img.shields.io/badge/live-mahdilogisim.pages.dev-0078d7)](https://mahdilogisim.pages.dev)
[![License: GPL v2](https://img.shields.io/badge/license-GPL--2.0-blue)](LICENSE)
[![Status: Milestone 0](https://img.shields.io/badge/status-Milestone%200-orange)](#roadmap)

A browser-based (PWA) rebuild of **Logisim 2.7.2** for first-stage Computer Techniques
Engineering students at **Al-Safwa University** — and anyone who wants the familiar
classic Logisim look and workflow without installing Java.

- **Live app:** <https://mahdilogisim.pages.dev>
- **Source:** <https://github.com/MahdiGenius/MahdiLogisim>
- **Design document (Arabic):** [DESIGN.md](DESIGN.md)

<div dir="rtl">

**MahdiLogisim** هو إعادة بناء لمحاكي الدوائر المنطقية **Logisim 2.7.2** ليعمل داخل المتصفح
على الحاسوب و Android و iPhone، موجّه لطلاب المرحلة الأولى / هندسة تقنيات الحاسوب في
جامعة الصفوة. الواجهة إنجليزية بالكامل مثل البرنامج الأصلي، ويمكن تثبيته كتطبيق (PWA)
ويعمل دون إنترنت. لا يحتاج حسابًا ولا خادمًا — كل شيء محلي على جهازك.

</div>

## Status — Milestone 0

This first milestone delivers the foundation and the complete interface shell:

- **Desktop UI mirroring Logisim 2.7.2** — title bar, menu bar (File, Edit, Project,
  Simulate, Window, Help), main toolbar, Explorer toolbar, toolbox toolbar, project
  explorer tree, Attributes pane, zoom control and dotted canvas surface. The original
  Logisim icons are used under the GPLv2 so the interface matches the reference
  application pixel-for-pixel.
- **Working controls** — explorer selection and library expand/collapse, full menu
  hierarchy with submenus and check marks, About and Preferences dialogs, zoom spinner
  and zoom presets (20%–400%), grid toggle, toolbox/simulation explorer views, pane
  splitters, and a transient status toast.
- **Mobile shell** — responsive layout for phones with a scrollable toolbar, zoom bar,
  Explorer/Attributes slide-over drawer, and a touch-friendly application menu sheet.
- **PWA foundation** — web manifest, icons and service-worker precache for offline use.
- **Cloudflare Pages deployment** — builds with `npm run build`, output directory `dist`.

> The circuit canvas currently shows the dotted grid only. The circuit model, simulator,
> gates, wires, pins, LED, clock, editing tools, undo/redo and `.circ` save/load arrive in
> **Milestone 1** (see below).

## Roadmap

| Milestone | Scope | Status |
|---|---|---|
| **M0 — Foundation & UI shell** | Repository, Vite + Svelte 5 + TypeScript + PWA, Swing-style theme, full menus/toolbars/explorer/attributes, grid canvas, mobile shell, first Cloudflare Pages deployment. | ✅ Done |
| **M1 — Core simulator & editing** | Circuit model, bit bundles, wires and junctions, gates, pins, LED, clock, constants, Poke/Edit/Wiring/Text tools, selection/move/delete, copy/paste, undo/redo, local save + partial `.circ` import/export. | Planned |
| **M2 — Full libraries** | All remaining Logisim 2.7.2 bundled libraries — Wiring extras, Plexers, Arithmetic, Memory (flip-flops, registers, counters, RAM/ROM), Input/Output, TTL — with attribute dialogs. | Planned |
| **M3 — Subcircuits & full `.circ`** | Subcircuits, appearance editor, project/circuit operations, project options, complete `.circ` round-trip with real Logisim files, Analyze Circuit. | Planned |
| **M4 — Touch polish & launch** | Full touch adaptations (pinch zoom, pan, loupe, long-press context menu), offline PWA polish, device testing, README, **v1.0**. | Planned |

Known limitations by design: external JAR libraries are not supported (bundled libraries
only), and there is no account system or cloud sync — students export their own backups.

## Development

Requires **Node.js 20.19+ or 22.12+** (Vite 8 requirement) and npm.

```bash
npm install
npm run dev       # start the Vite dev server (http://localhost:5173)
npm run check     # svelte-check (TypeScript + Svelte diagnostics)
npm run build     # production build + PWA service worker → dist/
npm run preview   # serve the production build locally (http://localhost:4173)
```

### Tech stack

- [Svelte 5](https://svelte.dev) (runes) + [Vite](https://vite.dev) + TypeScript
- Canvas 2D for the circuit canvas (later milestones)
- [vite-plugin-pwa](https://vite-pwa-org.netlify.app) for the manifest and offline precache
- Hosted on [Cloudflare Pages](https://pages.cloudflare.com): build command `npm run build`,
  output directory `dist`

### Project layout

```
public/                  Original Logisim icons, PWA icons, tree icons, favicon
src/
  App.svelte             Desktop and mobile application shell
  app.css                Swing "Metal" theme recreation
  lib/
    state.svelte.ts      Application state (runes): project, selection, view options
    actions.ts           Central menu/toolbar action dispatcher
    menus.ts             Complete Logisim 2.7.2 menu tree
    libraries.ts         Library catalog and toolbox ordering
    components/          TitleBar, MenuBar, toolbars, ExplorerTree, AttributesPane,
                         Canvas, ZoomControl, DialogHost, MobileDrawer, MobileMenu
DESIGN.md                Design document (Arabic)
LICENSE                  GNU General Public License v2
```

## License & attribution

MahdiLogisim is free software released under the **GNU General Public License v2.0**
(`GPL-2.0-only`) — see [LICENSE](LICENSE).

It is based on **Logisim** by **Carl Burch** and contributors
(<http://www.cburch.com/logisim/>). The icons and some interface graphics in `public/`
are taken from Logisim and remain under the GPLv2; the simulator and user interface are
newly written in TypeScript. MahdiLogisim is an independent project and is not affiliated
with or endorsed by the original Logisim project.

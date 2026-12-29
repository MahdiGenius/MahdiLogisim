# MahdiLogisim

**Classic Logisim 2.7.2, rebuilt for the browser — desktop, Android and iPhone.**

[![Live app](https://img.shields.io/badge/live-mahdilogisim.pages.dev-0078d7)](https://mahdilogisim.pages.dev)
[![License: GPL v2](https://img.shields.io/badge/license-GPL--2.0-blue)](LICENSE)
[![Status: v1.0](https://img.shields.io/badge/status-v1.0.0-blue)](#roadmap)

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

## Status — v1.0

**MahdiLogisim v1.0 is complete** — the full Logisim 2.7.2 feature set (Milestones 1–3)
plus the Milestone 4 touch/offline launch polish:

- **Circuit editing** — place and wire components on the dotted sheet, select and
  multi-select (Shift-click, marquee), drag-move, copy/cut/paste/duplicate/delete,
  raise/lower and z-order, add/remove wire vertices, drag wire endpoints, and snapshot
  undo/redo for every edit.
- **Components** — NOT, Buffer, AND, OR, NAND, NOR, XOR, XNOR, Odd Parity and Even
  Parity gates (Facing, Number Of Inputs, Data Bits, Gate Size, Output Value, Negate,
  Label, Label Font); Pin (input, output, tristate), Probe, Clock, Constant, Power,
  Ground, Pull Resistor, LED and Button. Each component's attributes are edited live in
  the Attributes pane — **plus all of Milestone 2:**
  - *Wiring:* Splitter (per-bit routing, all appearances), Tunnel (label-merged nets),
    Transistor, Transmission Gate, Bit Extender.
  - *Gates:* Controlled Buffer and Controlled Inverter.
  - *Plexers:* Multiplexer, Demultiplexer, Decoder, Priority Encoder, Bit Selector
    (select location, enable and disabled-output behavior included).
  - *Arithmetic:* Adder, Subtractor, Multiplier, Divider, Negator, Comparator,
    Shifter, Bit Adder and Bit Finder with Logisim's undefined-bit semantics.
  - *Memory:* D/T/J-K/S-R Flip-Flops (edge and level triggers, reset/preset/enable),
    Register, Counter (wrap/stay/continue/load), Shift Register, Random Generator
    (Java-compatible 48-bit LCG), RAM (combined/asynchronous/separate buses) and ROM
    with editable hex contents — including Poke-tool hex editing for registers,
    counters, shift registers, RAM/ROM cells and the Keyboard buffer.
  - *Input/Output:* Joystick (drag to move), Keyboard (type-ahead buffer), 7-Segment
    and Hex Digit displays, LED (Dot) Matrix with persistence, and TTY.
  Attributes are edited live in the Attributes pane (including the Splitter's per-bit
  routes and the ROM contents hex editor) — **plus all of Milestone 3:**
  - *Subcircuits:* add circuits (Project > Add Circuit), define their interface with
    Pins, and place instances from the Explorer (＋ button, then click the canvas).
    Instances simulate nested circuits recursively (including counters/clocks inside),
    can be rotated (Facing), labeled, and opened with right-click > View Subcircuit.
    Renaming/deleting circuits updates or blocks affected instances safely.
  - *Appearance editor:* Project > Edit Circuit Appearance draws the circuit's
    appearance (Logisim's default rectangle with notch, or a custom shape imported
    from a `.circ` file). Add, move, resize (corner handles) and delete rectangles,
    ovals, lines, text and ports by dragging; instances use the edited appearance
    immediately.
  - *Text labels:* the Text tool places editable text components that round-trip in
    `.circ` files.
  - *Analyze Circuit:* Simulate > Analyze Circuit… computes the truth table over the
    circuit's input/output pins (up to 12 input bits) with minimized sum-of-products
    expressions (Quine–McCluskey; unknown outputs act as don't-cares).
  - *Touch & launch (M4):* a magnifier loupe follows your finger while dragging, larger
    touch hit targets, and a soft-keyboard path for typing into poke targets (Keyboard,
    Register/Counter hex editing, RAM/ROM cells) on Android/iPhone. File > Export Image
    (PNG) and File > Print render the sheet; Simulate > Logging records labeled signals
    to CSV; Help contains the User's Guide and a first-circuit tutorial. The PWA precache
    (app shell, icons, manifest) is verified service-worker-active for offline use.
  - *Mobile polish (v1.1):* Undo/Redo buttons on the mobile bar, File > Install App for
    the PWA prompt, File > Share Project/Image via the Web Share API (with download
    fallback), larger port dots at low zoom, haptic ticks when a wire connects, and a
    warning when another tab autosaves the same session.
- **Simulation engine** — bit-bundle nets with junction merging, width checks, tri-state
  and error propagation, fixed-point settling with oscillation detection, persistent
  component state, Poke press/release, live wire and port coloring, Probe/LED readouts,
  simulation enable/disable, reset, single step when paused, single tick and clock
  ticking. Sequential components use Logisim's clock-edge semantics: combinational
  settling runs first, then each pending clock edge is committed exactly once (also for
  level-triggered latches, RAM writes, keyboard reads and TTY output).
- **Canvas & view** — pan, zoom (20%–400%), grid toggle, context menu (right-click on
  desktop, long-press on touch), ghost previews while dragging, and early touch support:
  tap to place/poke, pinch zoom, touch pan, marquee and long-press context menu.
- **Explorer & attributes** — dynamic Attributes pane for a component, a wire, multiple
  selection, project and circuit; project explorer and a live Simulation hierarchy tree
  (desktop sidebar and mobile drawer, which closes after picking a tool/selection).
- **Files & persistence** — local autosave (IndexedDB) restored on reload, recent files
  list, `.circ` export (`Save` / `Save As…`) and import (`Open…`) compatible with real
  Logisim 2.7.2 for the supported components, with a warning when unsupported parts are
  skipped.
- **Desktop and mobile shell** — Logisim 2.7.2 layout, original icons, menus, About
  1.0.0 / Preferences / Save As dialogs, mobile menu sheet and Explorer/Attributes
  drawer, and the offline PWA foundation.

> External JAR libraries are not supported (bundled libraries only) — see the roadmap
> and known limitations below.

### Using v1.0

- **Tools:** Poke (press/click pins, buttons and clocks), Edit (select, move, wire
  endpoints, marquee), Wiring (click-click chain or drag between points), and placement
  tools from the explorer library or the default toolbar. After placing a component the
  tool switches to Edit, matching Logisim's default preference.
- **Simulation:** enable/disable from the Simulate menu, step when disabled, reset,
  tick clocks manually (`Tick Once`) or run the ticker. Wire colors follow Logisim's
  conventions (dark green 0, bright green 1, blue floating, red error, black unknown).
- **Files:** `Save` downloads `<project>.circ`; the first save without a file name opens
  Save As. `Open…` reads `.circ` files through the browser file picker. Work is also
  autosaved locally (IndexedDB) and the last session is restored on reload; recent files
  stay in local storage. Nothing is uploaded anywhere.

### Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+1` … `Ctrl+8` | Poke, Edit, Text, Pin (in), Pin (out), NOT, AND, OR tools |
| `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` | Undo / Redo / Redo |
| `Ctrl+S` / `Ctrl+Shift+S` | Save / Save As |
| `Ctrl+O` / `Ctrl+N` / `Ctrl+Shift+W` | Open / New / Close project |
| `Ctrl+C` `Ctrl+X` `Ctrl+V` `Ctrl+A` `Ctrl+D` | Copy, Cut, Paste, Select All, Duplicate |
| `Delete` / `Backspace` | Delete selection |
| `Ctrl+E` / `Ctrl+R` / `Ctrl+I` | Toggle simulation / Reset simulation / Step when disabled |
| `Ctrl+K` / `Ctrl+T` | Toggle ticks / Tick once |
| `Ctrl+Up` / `Ctrl+Down` | Raise / lower selection (`+Shift` = top / bottom) |
| `Esc` | Close menu/dialog/context menu, cancel wire chain or gesture |

Mouse: right-click (or `Ctrl`+click) opens the context menu, middle-drag pans, the wheel
scrolls, and `Ctrl`+wheel zooms. Touch: pinch to zoom, drag to pan, long-press for the
context menu, tap to place or poke.

### `.circ` compatibility (Milestone 3)

Exported files use Logisim's XML format (`project source="2.7.2"`, library indices,
`<main>`, `<options>`, `<mappings>`, `<toolbar>`, circuit `<a>` attributes and component
`<comp>`/`<wire>` elements) and omit default attribute values like Logisim does.
Import accepts real Logisim 2.7.2 project files for every component above, including
subcircuit instances (resolved through each file's own `<lib desc="…">` declarations,
so files saved with different library orderings load correctly), Text labels and
custom circuit appearances (shapes and ports are parsed; untouched appearances are
preserved verbatim on save). The Logisim documentation samples load and simulate,
including `buildMuxCustom.circ` with its custom subcircuit appearance and the
16-bit CPU sample with nested register-file subcircuits.

## Roadmap

| Milestone | Scope | Status |
|---|---|---|
| **M0 — Foundation & UI shell** | Repository, Vite + Svelte 5 + TypeScript + PWA, Swing-style theme, full menus/toolbars/explorer/attributes, grid canvas, mobile shell, first Cloudflare Pages deployment. | ✅ Done |
| **M1 — Core simulator & editing** | Circuit model, bit bundles, wires and junctions, gates, pins, LED, clock, constants, Poke/Edit/Wiring/Text tools, selection/move/delete, copy/paste, undo/redo, local save + partial `.circ` import/export. | ✅ Done |
| **M2 — Full libraries** | All remaining Logisim 2.7.2 bundled libraries — Wiring extras, Controlled Buffer/Inverter, Plexers, Arithmetic, Memory (flip-flops, registers, counters, shift registers, RAM/ROM), Input/Output — with full attribute editing and `.circ` support. | ✅ Done |
| **M3 — Subcircuits & full `.circ`** | Subcircuits (nested simulation), appearance editor, project/circuit operations, complete `.circ` round-trip with real Logisim files, Analyze Circuit. | ✅ Done |
| **M4 — Touch polish & launch** | Touch loupe, larger hit targets, soft-keyboard poke input, PNG export/print, signal logging, in-app guide, offline PWA verification, **v1.0**. | ✅ Done |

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
- Canvas 2D custom circuit renderer (no Java/CheerpJ)
- [vite-plugin-pwa](https://vite-pwa-org.netlify.app) for the manifest and offline precache
- Hosted on [Cloudflare Pages](https://pages.cloudflare.com): build command `npm run build`,
  output directory `dist`

### Project layout

```
public/                  Original Logisim icons, PWA icons, tree icons, favicon
src/
  App.svelte             Desktop and mobile application shell + global shortcuts
  app.css                Swing "Metal" theme recreation
  lib/
    state.svelte.ts      Application state (runes): project, undo/redo, sim, files
    actions.ts           Central menu/toolbar action dispatcher
    menus.ts             Complete Logisim 2.7.2 menu tree
    libraries.ts         Library catalog and toolbox ordering
    sim/
      value.ts           Bit-bundle values, colors, radix helpers
      model.ts           Project/circuit/component/wire data model
      library.ts         Component definitions, attributes, ports, bounds
      engine.ts          Net builder, simulation solver, poke, ticks
      paint.ts           Canvas 2D painting of all components
      mem.ts             Sparse RAM/ROM contents, HexFile text format, Java Random LCG
      circ.ts            Logisim .circ XML parser and serializer
      storage.ts         Local autosave/recent/preferences storage
      fileOps.ts         Browser download and file-picker helpers
    components/          TitleBar, MenuBar, toolbars, ExplorerTree, SimTree,
                         AttributesPane, Canvas, ZoomControl, DialogHost,
                         MobileDrawer, MobileMenu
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

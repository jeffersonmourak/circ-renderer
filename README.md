# circ-renderer

Render and simulate compiled `circ-compiler` WebAssembly artifacts in the browser. The `.wasm` ships with both the simulation runtime and a topology blob — this library reads the topology, lays the circuit out, draws it to a canvas, and forwards user interaction (clicks on input pins) into the WASM.

> **Status.** Replaces the old `.circ` XML loader. The lib stages the topology into linear memory and drives the WASM directly; click an input pin and the simulation propagates through gates back into the canvas.

## Quick start

```bash
bun install circ-renderer
```

```ts
import { renderCircuit } from "circ-renderer";

const view = await renderCircuit({
  url: "/static/and_gate.wasm",
  cell: 16,         // pixels per layout cell
  interactive: true // click input pins to toggle
});
document.body.appendChild(view.canvas);
```

When the user clicks an input pin the lib calls `setPin` + `run` on the WASM, snapshots the new state, and re-renders.

Multi-bit nets (buses, widths 1–64) are supported: bus wires render heavier in the `wireBus` color and carry a hex value badge above each component. The runtime reads values as width-aware `BitValue`s (`{ value, defined, width }`, the masks are `bigint`); single-bit nets collapse to the usual idle/active/undefined coloring.

## API

### `renderCircuit(opts) → Promise<CircView>`

| field          | type                                | notes |
|----------------|-------------------------------------|-------|
| `url` \| `bytes` | `string` \| `Uint8Array`           | one is required |
| `cell`         | `number` (default 12)               | pixels per layout cell |
| `padding`      | `number` (default 4)                | pixels around the canvas grid |
| `theme`        | `CircTheme`                         | colors + skins, see below |
| `interactive`  | `boolean` (default true)            | enable pin clicks |
| `layoutOptions`| `{ expandMacros?, rowGutter? }`     | passed through to layout; `rowGutter` (default 1) is the free rows between stacked boxes, for a theme that draws above a box |
| `onPinChange`  | `(id, value: BitValue) => void`     | called after a reader changes an input pin — a click on a single bit, or a value typed into a bus. This is the one to mirror; replay it with `view.setInputValue(id, value, defined)` |
| `onPinToggle`  | `(id, signal) => void`              | the older, scalar form of the same event. Still fires, but it is **lossy for a bus**: a mixed value collapses to `High`, so a host that replays what it reports will replay all-ones. Prefer `onPinChange` |
| `onPinEdit`    | `(req) => boolean \| void`         | called when a reader clicks a pin wider than one bit. Return `true` to open your own editor; the built-in field then stays closed. `req` carries the pin's `id`, its current `value`, its `box` in CSS pixels relative to the canvas, and `commit(value, defined)` / `cancel()` |
| `valueFormat`  | `'hex' \| 'binary' \| 'decimal'`  | the base the bus badge is written in and a bare typed value is read in. Default `hex`. `0x` and `0b` in the field override it |
| `onHover`      | `(id \| null) => void`              | called when the pointer moves onto a different component box, and with `null` on leave; fires only on a change, so a host can drive an editor highlight straight from it |
| `navigation`   | `boolean \| NavigationOptions` (default true) | the gestures that zoom and pan; see below. `false` attaches none |
| `viewport`     | `{ width, height } \| 'parent'`    | the element's size instead of the grid's; see below |
| `onViewChange` | `(view) => void`                    | called after a zoom or a pan, once per change and never for the view a canvas is built with |
| `minZoom`, `maxZoom` | `number` (default 0.25, 8)    | the range the scale keeps to |

Returns `{ runtime, view, canvas, destroy() }`.

### Lower-level building blocks

```ts
import { CircRuntime, buildLayout, CircCanvas } from "circ-renderer";

const runtime = await CircRuntime.loadFromBytes(wasmBytes);
const layout  = buildLayout(runtime.topology);   // pure data, no DOM
const view    = new CircCanvas(runtime, { cell: 14 });
```

### Driving a bus pin

A click on a pin wider than one bit opens a small dialog under the pin: a
text field seeded with its current value, a slider over the pin's whole range
(for pins up to 53 bits; wider ones get the field alone), and three buttons.
**Apply** drives what the field says, **Clear** drives zero, **Close** drives
nothing; Enter and Escape are Apply and Close. The field and the slider say
the same number — a legal entry moves the slider, a slide rewrites the field
in the chosen format — and nothing is driven until Apply. Clicking anywhere
outside the dialog, tabbing out of it, scrolling or resizing closes it without
driving anything. The field accepts the same spellings as the circ
playground's memory grid: hex by default, `0x` and `0b` prefixes override,
`_` groups digits, and `?` or an empty field means unknown. A value the pin
cannot hold keeps the dialog open with the reason as the field's tooltip.

The dialog is appended to `document.body` with stable class names —
`circ-pin-editor`, and `circ-pin-editor__name`, `__field`, `__slider`,
`__actions`, `__apply`, `__clear`, `__close` on its parts — so a host's
stylesheet can restyle it; the inline styles are a legible default drawn from
the theme's `background`, `label` and `stroke`.

A single-bit pin keeps its click-to-toggle exactly as before.

`CircCanvas` also exposes these host hooks (the view's own are under
[Zoom and pan](#zoom-and-pan)):

- `view.setInputValue(id, value, defined)` drives an input pin to an exact
  value, masked to its width, and redraws. `view.setInputSignal(id, signal)` is
  the scalar form and drives every bit. Neither fires a callback.
- `view.getInputValue(id)` returns what the canvas last drove a pin to, or
  `null` for one it never has — enough to replay a rebuilt canvas from.
- `view.boxOf(id)` returns a component's box in CSS pixels relative to the
  canvas element, following any shrink page CSS applies, so a host can anchor
  its own editor over a pin.

- `view.setHighlight(id | null)` highlights one component from outside the canvas — an editor cursor, a table header — through the same `hovered` flag the pointer drives, so a skin needs no second branch. `null` clears it, and an id with no box is a no-op.
- `view.getLayout()` returns the `LayoutGrid` the canvas drew. A host needs it to map a declared name to a box: a collapsed subcircuit carries a synthetic id that exists only in the layout, never in `runtime.topology.components`.

### Zoom and pan

A reader can move the picture without touching the circuit. Drag with the
mouse to pan. Hold Ctrl or ⌘ and turn the wheel to zoom about the pointer;
a trackpad pinch arrives the same way. A plain wheel is left to the page,
so a reader can scroll past a canvas. On a touch screen one finger is the
page's too: it scrolls, and a tap clicks a pin. Two fingers pinch to zoom.

None of this reaches the simulation. A press that moves less than four
pixels is a click, and toggles or opens the pin under it exactly as
before. A press that moves further is a pan; the hover is frozen while it
lasts, and the click the browser fires after it is swallowed. A zoom keeps
the point under the pointer where it is, so the pin a reader is looking at
does not slide away. A view change closes an open value field, the way a
scroll does, and drives nothing.

`navigation` chooses the gestures:

| field   | values                              | default    |
|---------|-------------------------------------|------------|
| `wheel` | `'modifier'`, `'always'`, `'off'`   | `modifier` — `always` zooms on a plain wheel too, for a host whose pane the canvas fills |
| `drag`  | `boolean`                           | `true` — a mouse drag pans |
| `touch` | `'page'`, `'own'`                   | `page` — `own` lets one finger pan, for a host with nowhere else to scroll |

The view is where the circuit sits in the element: `{ scale, x, y }` maps a
world pixel to an element pixel as `world * scale + (x, y)`. The default is
`{ 1, padding, padding }`, the grid one padding in at its natural size, so a
canvas that is never zoomed draws as it always did. A host reads and moves
it:

- `view.getView()` returns a copy of the current view.
- `view.setView(view)` places the circuit. The scale is clamped to the range.
- `view.zoomBy(factor, about?)` zooms by a factor about a point in the
  element, in the CSS pixels `boxOf` reports in; without a point, about the
  centre.
- `view.fit()` shows the whole circuit, centred, with the padding kept
  clear. At the element's natural size that is the default view.
- `view.resetView()` goes back to the default view.

A toolbar with **−**, **+**, **Fit** and **100%** is those four calls;
`onViewChange` keeps its zoom label in step. `setCell` and `setPadding`
start again from the default view, since a pan is measured in pixels of the
old cell.

By default the element is as big as the circuit, and a zoom moves the
picture inside that: zoomed in, the edges are clipped and a pan brings them
back; zoomed out, there is margin. `viewport` gives the element a size of
its own instead. `{ width, height }` is that size in CSS pixels. `'parent'`
fills the parent and follows it as it changes, so the host gives the parent
a size and appends the canvas; a canvas built before it is mounted measures
itself once it is. Either way the circuit starts fitted to the element, and
`view.setViewport(size | 'parent' | null)` changes the sizing in place, with
`null` for the grid's own size again.

### Changing the look of a live canvas

`view.setTheme(theme)`, `view.setCell(px)`, `view.setPadding(px)` and
`view.setValueFormat(base)` change a canvas in place and redraw it. Nothing
else changes: the runtime, its pins, its typed bus values and its loaded
memories are untouched. Before these, a host that wanted a different theme
had to destroy the canvas and build another, and every one of those was lost
with the old instance. `view.redraw()` repaints from the current state, for
something the canvas cannot see change — a sprite sheet finishing its load.

### Memories

A `rom` or `ram` carries its shape in the artifact and none of its contents;
they are runtime state the host loads and reads back. `CircRuntime` types
that whole surface, so nothing has to reach through `raw`:

```ts
const [code] = runtime.memories();          // { id, name: "code", info: { kind: "rom", width: 8, addrWidth: 4 } }
runtime.loadMemImage(code.id, bytes);       // ceil(W/8) little-endian bytes per word, at most 2^A words
runtime.readMemWord(code.id, 3);            // { value, defined, width } — unknown until something loads it
runtime.writeMemWord(code.id, 3, 0x7fn, 0xffn);
runtime.storeMemImage(code.id);             // the contents back as an image, unknown words as zero
runtime.clearMem(code.id);                  // every word unknown again
```

`memories()` lists top-level memories the runtime confirms, so a name from
the source maps to an id without a second lookup. Every mutator returns the
runtime's own status (`0` is success; the codes are in circ-compiler's
`DOCS/wasm-api.md`), or `MEM_ABSENT` on an artifact built before memories
existed — check `runtime.hasMemory` first to avoid that case. A mutator
re-presents the memory's `out` at once, so `view.refreshState()` is enough
afterwards; no `run()` is needed. A ram loads exactly as a rom does.

### When a circuit will not settle

Gate feedback is legal — that is how a latch is built — but it does not
guarantee that every drive settles. The engine bounds each settle with a work
budget; a circuit that exhausts it (a genuine oscillator) leaves the runtime
finished rather than hanging the page.

```ts
import { NoSettleError } from "circ-renderer";

try {
  runtime.setPinAndRun(enable.id, 1);
} catch (error) {
  if (!(error instanceof NoSettleError)) throw error;
  // This runtime is spent. Reads still answer — every value now reads
  // undefined — so the canvas can repaint and say so. To carry on, build a
  // fresh runtime from the same bytes.
}
```

Every mutation (`setValue`, `setPinSignal`, `run`, and the memory mutators)
throws `NoSettleError` once the budget is gone, including every later call.
Reads (`readValue`, `snapshot`, `readMemWord`) never throw. `simulationStatus()`
reports it directly: `0` usable, `1` exhausted. Artifacts built before bounded
settling carry no status export and report `0`.

### Which pins a host may drive

Only a root input pin: an `InputPin` component whose `origin` is empty. A
sub-circuit's input pin names the signal that drives it, and the engine folds
it into that driver, so the pin reads as its driver does and cannot be set.

```ts
import { PinRefusedError, PIN_DRIVEN } from "circ-renderer";

try {
  runtime.setValue(id, 1n, 1n);
} catch (error) {
  if (!(error instanceof PinRefusedError)) throw error;
  // error.code is PIN_DRIVEN for a sub-circuit's pin, PIN_NOT_AN_INPUT for an
  // id that is out of range or not an input pin. Nothing was driven.
}
```

`setValue`, `setPinSignal` and their `AndRun` forms throw `PinRefusedError`
when the runtime refuses the pin. The canvas never does this: it toggles only
the input pins it draws, which are the root ones. The default boot drives root
pins only, for the same reason. Artifacts built before `setPin` returned a
status accept the drive of a sub-circuit's pin and hold a value its driver
never produced; do not drive them either.

`buildLayout` is a pure function — useful if you want to skip Canvas and render the layout to SVG, React, or anything else. It runs the same five-stage pipeline (collapse → columns → rows → place → route) that the Zig CLI's `--preview` uses, ported to TypeScript.

### Chip faces

A collapsed chip can draw as a display instead of a labelled box. The host
attaches a face to a module, and every instance of that module shows it.

```ts
import { renderCircuit, sevenSegment, numberReadout, dotMatrix } from "circ-renderer";

const view = await renderCircuit({
  url: "./clock.wasm",
  // Asked once per collapsed chip. `chip.file` is the chip's source file
  // (the `targetFile` of its origin frame); `chip.subcircuit` is the name
  // it was imported under.
  faces: (chip) =>
    chip.subcircuit === "digit" ? { face: sevenSegment }
    : chip.subcircuit === "register" ? { face: numberReadout, ports: { value: "q" }, options: { base: "hex" } }
    : undefined,
});
```

Three faces are ready-made, also offered by name in `builtinFaces` and from
`circ-renderer/faces`:

| Face | Name | Ports | Options |
|---|---|---|---|
| `sevenSegment` | `seven-segment` | `seg[7]`, bit 0 being segment a; optional `dp` | none |
| `numberReadout` | `number` | `value`, 1 to 64 bits | `base`: `dec` (default), `hex`, `bin` |
| `dotMatrix` | `dot-matrix` | `px`, 1 to 64 bits, bit 0 the top-left dot, row by row | `columns`: dots in a row |

A face names the ports it reads. `ports` in the attachment maps a face's
port onto a module port of another name, input or output. A face that
cannot bind, because a port is missing or of the wrong width, leaves the
chip its plain box, ringed, with the reason written beneath it:
`seven-segment: needs seg[7]`.

A face sets its chip's size in cells. The chip's ports stay on its left and
right borders, centred on its height.

A double-click on a faced chip turns its face off, back to the plain box
with its port names, and on again; `onFaceToggle(chip, shown)` tells the
host. `view.setFaceShown(id, shown)` does the same from code, `view.faces()`
lists every chip with a face and its state (`shown`, `hidden` or `problem`),
and `view.rebuildLayout()` asks `faces` again after the host's answer has
changed.

Only a chip at the root of the circuit is drawn as a box, so a face on a
module nested inside another module is not visible yet.

**Writing a face.** A face is a plain object, and `draw` is a function of
plain data and a 2D context. It reads no DOM and no page global, so the same
face can draw on an offscreen canvas in a worker.

```ts
import type { Face } from "circ-renderer";

const lamp: Face = {
  name: "lamp",
  ports: [{ name: "on", width: 1 }],
  size: () => ({ width: 5, height: 5 }),   // cells
  draw({ ctx, width, height, colors, ports }) {
    const lit = ports.on && (ports.on.defined & ports.on.value & 1n) === 1n;
    ctx.fillStyle = lit ? (colors.faceOn ?? "#ff4d3d") : "#333";
    ctx.beginPath();
    ctx.arc(width / 2, height / 2, Math.min(width, height) * 0.4, 0, Math.PI * 2);
    ctx.fill();
  },
};
```

`draw` receives the context translated to the face's corner and clipped to
its box; `width` and `height` in pixels; `cell` and `scale`, whose product is
a cell's size on the screen, so a face can simplify when small; the theme's
`colors`; `ports` by the face's own names, each `{ value, defined, width }`;
`hovered`; and `options`. The ready-made faces read the colour keys
`faceBackground`, `faceOn`, `faceUnknown` and `faceLabel`, each with its own
fallback, and the canvas reads `faceProblem` and `faceProblemText`.

Three fields are reserved and not filled yet: `duty` on a port value (the
fraction of time each bit was high since the last frame, for a multiplexed
display), `memory` on the frame (a screen backed by a ram), and `rows` in a
face's size (placing its ports).

A skin for `"subcircuit"` is handed the face as `face`: `{ name, problem,
shown, draw(rect?), drawProblem() }`. A skin that ignores it still shows the
face, because the canvas draws whichever of the two the skin did not call. A
skin that wants the face elsewhere in its box calls `face.draw(rect)`.

A host that only needs to size a chip can use the layout hook directly:
`layoutOptions.chipFace(chip)` returns `{ width, height }` in cells, or
`undefined` to leave the chip as the compiler's `--preview` sizes it.

## Theming

A theme is a record of colors plus optional per-kind drawing functions. A skin's
`hovered` flag is true when the pointer is over that component **or** when the
host highlighted it with `setHighlight`, so one branch covers both. Defaults are tuned for a light blog page; supply your own to match your site.

```ts
import {
  renderCircuit,
  defaultColors,
  type CircTheme,
  type ThemeColorKey,
} from "circ-renderer";
import { ComponentKind } from "circ-renderer";

const theme: CircTheme<ThemeColorKey> = {
  colors: {
    ...defaultColors,
    background: "#0f172a",
    stroke:     "#94a3b8",
    fillIdle:   "#1e293b",
    fillActive: "#22d3ee",
    fillUndefined: "#334155",
    wireIdle:   "#475569",
    wireActive: "#22d3ee",
    wireUndefined: "#334155",
    label:      "#e2e8f0",
    labelMuted: "#64748b",
    macro:      "#a78bfa",
  },
  font: '600 10px "JetBrains Mono", ui-monospace, monospace',
  // override a single component skin
  skins: {
    [ComponentKind.Led]: ({ ctx, cell, component, inputSignals, theme }) => {
      // ... your custom Canvas drawing for an LED
    },
  },
};

await renderCircuit({ url: "/static/foo.wasm", theme });
```

### Theme color keys

| key              | used for                                       |
|------------------|-----------------------------------------------|
| `background`     | canvas fill                                   |
| `stroke`         | gate borders                                  |
| `fillIdle`       | gate body when its output is `0`              |
| `fillActive`     | gate body / LED ring when output is `1`       |
| `fillUndefined`  | gate body when output is undefined            |
| `wireIdle`       | width-1 wire showing a `0` signal             |
| `wireActive`     | width-1 wire showing a `1` signal             |
| `wireUndefined`  | wire showing an undefined signal              |
| `wireBus`        | multi-bit (width > 1) wire with a defined value |
| `busLabel`       | text color of bus value badges (e.g. `0x0F`)  |
| `label`          | text on gates                                 |
| `labelMuted`     | reserved for secondary labels                 |
| `macro`          | subcircuit (collapsed) box border             |
| `highlight`      | ring around a hovered or host-highlighted box |

### Drawing a wire yourself

A theme's `wire` hook receives the routed wire, its width-aware `value` and a
collapsed `signal`. The route is segments, and a horizontal segment arcs over
every crossing the router recorded on it; `traceWire` traces that shape into
any `CanvasPath` — a context after `beginPath()`, or a `Path2D` through
`wirePath` — so a hook strokes it in its own colour and width without
re-deriving the jumps:

```ts
import { traceWire, wireStyleOf, wireColorKey } from "circ-renderer";

wire: ({ ctx, cell, wire, value, theme }) => {
  ctx.strokeStyle = theme.colors[wireColorKey(wireStyleOf(value))];
  ctx.lineWidth = wireStyleOf(value) === "bus" ? 5 : 3;
  ctx.beginPath();
  traceWire(ctx, wire, cell);          // hard corners, hops of 0.4 cells
  ctx.stroke();
}
```

The fourth argument is the hop radius alone, as a number, or a `TraceOptions`
object: `{ arcRadius, cornerRadius }`. With a `cornerRadius` the wire is one
continuous subpath whose corners round through `arcTo` and whose hops are
spliced into the runs as it goes, so a wire with a crossing keeps the same
corners as one without; the radius is clamped at each corner to half the
shorter adjacent run. `wirePath(wire, cell, opts)` returns the same trace as
a `Path2D`.

```ts
traceWire(ctx, wire, cell, { arcRadius: cell * 0.4, cornerRadius: cell * 0.6 });
```

The path is the route only. The stubs from a source box into its `out` port
and from an `in` port into a destination box are drawn by the default wire
painter and are the hook's to draw, or not, when it takes over.

### Fan-out junctions

Where one source's wires branch — a cell the net leaves in three or more
directions, so a trunk several wires share marks nothing along its run — the
canvas stamps a filled dot of 0.18 cells in the wire's colour. A theme can
take that over with `fanOutMarker({ ctx, theme, cell, x, y, value, signal })`,
called once per junction after every skin and before the port markers, with
the junction in cell coordinates and the value the group carries; pass a
no-op to mark none. `junctionCells(wires)` is the rule, exported. A transparent canvas that wants the page
to show through the middle of a ring should knock the centre out with
`globalCompositeOperation = "destination-out"` rather than fill it with
`background`.

### The background

Without a `background` hook the canvas fills what the element shows in the
`background` colour: the grid and its padding at the default view, and the
whole element under a zoom. A hook is called instead, with the grid's extent
in cells and, since the canvas can zoom, the `view` and the element's
`viewport` in CSS pixels. The context is already transformed by the view, so
a hook that fills the grid keeps drawing in cells. One that wants the whole
element has its edges in world pixels: `-view.x / view.scale` is the left
edge and `viewport.width / view.scale` the width. A hook that clears the
canvas can keep clearing the grid alone: the canvas clears the whole bitmap
before it draws.

### Importing just the topology

`circ-renderer/topology` exports the decoder and its types — `ComponentKind`,
`decodeFullTopology`, `BitValue`, the port bytes — and nothing else. A host
that only needs to name a kind byte in a bundle that must not carry the
canvas imports from there; the root export is unchanged.

### Highlight

A hovered component, and one the host marks with `view.setHighlight(id)`, gets
a ring drawn around its box — by the canvas, after every skin, for every kind.
A skin does not have to read `hovered` to be reachable, though it still may.
A theme can take the ring over with `highlight({ ctx, theme, cell, component,
reason })`, where `reason` is `hover`, `highlight` or `both`, or pass a no-op
to draw none. The default ring uses the `highlight` colour.

### Building a skin from the default pieces

The helpers the default skins are built from are exported — `boxOutline`,
`drawLabel`, `memoryLabel`, and the colour resolvers `fill`, `stroke`,
`labelColor` and `color` — along with each default skin (`drawMemory`,
`drawSlice`, `drawConcat`, `drawSubcircuit` and the rest). A host that draws
its own gates can give a rom, ram, slice or concat the same look in a few
lines, or wrap a default skin and add to it.

### The bus value badge

Every multi-bit net is labelled with its value above its box. A theme can take
that over with `busValue({ ctx, theme, cell, component, value, text })`, where
`text` is already spelled in the canvas's `valueFormat`; pass a no-op to draw no
badge. A half-known bus is written bit by bit with `x` for each unknown bit
rather than hidden behind one `?`.

### Skin functions

Each skin receives:

```ts
type Skin = (ctx: {
  ctx: CanvasRenderingContext2D;
  theme: CircTheme;
  cell: number;
  component: PlacedComponent;     // x, y, width, height in CELLS, not pixels;
                                  // plus bitWidth and (for slices) slice {lo,hi}
  inputSignals: Signal[];          // collapsed tri-state, one per in_port
  outputSignal: Signal;            // 0 | 1 | 2
  inputValues: BitValue[];         // width-aware value per in_port
  outputValue: BitValue;           // { value, defined, width }, masks are bigint
  outputSignals: Signal[];         // one per component.outPorts entry
  outputValues: BitValue[];        // width-aware value per out port
  hovered: boolean;
  scale?: number;                  // the view's zoom, when the canvas calls the skin
  face?: FaceSlot;                 // a chip whose module has a face; see Chip faces
}) => void;
```

A component lists its ports as `inPorts` and `outPorts`, each `{ portName, port, coord }`, where `port` is the byte a wire's `dstPort` or `srcPort` names it by. A gate has one output and a sink has none. A collapsed chip has one input port per declared input and one output port per declared output, in declaration order; `outPort` is the first of them. When `component.portLabels` is true the layout has sized the box to hold the port names, and `drawPortLabels(ctx, theme, cell, component)` draws them as the default chip skin does.

Multiply cell-space numbers by `cell` to get pixels. Use `outputValue`/`inputValues` for width-aware (bus) rendering and `outputSignal`/`inputSignals` for simple tri-state coloring. The default skins live in `src/render/skins.ts` if you want to copy a starting point.

## How it gets the topology

The compiled `.wasm` carries two custom sections produced by `circ-compile`:

- **`circ.topology.v0.min`** (magic `CIRC`) — the lightweight payload the *runtime* parses (`id`, `kind`, `width`, connections). Boot path: `topology_alloc(size) → memcpy → init()`.
- **`circ.topology.v0.full`** (magic `CIRF`) — the rich payload the *renderer* parses (adds `name`, `width`, origin chain, and slice `[lo, hi)` aux). Decoded directly from the module bytes; no extra fetch.

The decoder accepts **CIRF v0x01, v0x02 and v0x03** (exported as `SUPPORTED_TOPOLOGY_VERSIONS` for hosts that compile at runtime). v03 adds the `rom`/`ram` kinds (`8`/`9`) with a trailing `addr_width` byte, exposed as `FullComponent.memory`, and the `addr`/`din`/`we`/`clk` port bytes (`4..7`); memory boxes are laid out and drawn with the CLI's `--preview` geometry (`rom code[8,4]`, one `addr` port; a 9-row `ram` box with four ports). The runtime's eight memory exports (`getMemInfo` … `getMemDefined`) are typed on `runtime.raw`; loading images from the canvas is not part of the renderer. v02 added a per-component `width` byte and the slice aux suffix; v01 payloads (pre-2.0 artifacts) decode with width defaulted to 1 and no `slice`/`concat` kinds.

The simulation runtime is driven through one of two export ABIs, detected automatically:

- **v2** (current): `topology_alloc / init / run / setPin(id, value, defined) / getOutputValue(id) / getOutputDefined(id)`, with the `BitVecState` halves crossing as `i64`/`BigInt`.
- **v1** (pre-2.0 artifacts): `topology_alloc / init / run / setPin(id, state) / getOutputState(id)`, scalar tri-state, width-1 only.

`CircRuntime` exposes the width-aware surface (`setValue`/`readValue`/`snapshot`) over both, plus `setPinSignal`/`getOutputState` convenience wrappers. Component IDs are the same across both sections and the runtime.

## Example

`example/` is a small Bun-served demo. To run it:

```bash
bun install
bun run dev
# open http://localhost:3000
```

`example/static/*.wasm` are pre-compiled fixtures from `circ-compiler` (`circ-compile path/to.circ -o foo.wasm`).

## Tests

```bash
bun test        # decode (v01..v03), runtime ABI (incl. memory exports), layout, canvas, and packaging tests
bun run typecheck
```

`test/fixtures/` holds compiled `.wasm` fixtures: v02 artifacts, the v03 `rom_lookup.wasm` / `ram_write_read.wasm` (memory records, ports and exports), plus a frozen `and_v01.wasm` that guards the v01 decode + scalar-ABI fallback path, and the `bulk_*.wasm` pair, compiled from the same sources as their namesakes by a compiler whose runtime has the bulk output exports (`outputBuffer`/`storeOutputs`) that `snapshot()` prefers. The v01/v02 fixtures are never regenerated.

`test/fixtures/layouts/*.layout.json`, the `.wasm` files they pair with and `invariants.txt` are the layout-parity corpus for `test/layout-parity.test.ts` and `test/layout-invariants.test.ts`: the compiler's `LayoutGrid` per fixture-mode, the artifact compiled from the same source at the same compiler commit, and the compiler's invariant counts. `test/fixtures/layouts/MANIFEST.md` names that commit and the vendoring rule; re-vendor all three together.
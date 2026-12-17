// Chip faces: a collapsed chip drawn as a display.
//
// Four things are pinned here. The layout hook changes nothing until a face
// answers it, so the compiler's goldens still hold. A face binds to a
// module's ports by name and width, and one that cannot bind is marked on
// the chip, never dropped in silence. The three ready-made faces read their
// ports as documented. And a chip's face can be turned off and on.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CircRuntime } from "../src/wasm/runtime";
import { CircCanvas } from "../src/render/canvas";
import { buildLayout } from "../src/layout";
import type { ChipRef, PlacedComponent } from "../src/layout";
import { baseTheme } from "../src/utils/theme";
import type { SkinContext } from "../src/utils/theme";
import {
  bindFace,
  builtinFaces,
  digitsFor,
  dotMatrix,
  type Face,
  type FaceAttachment,
  type FaceFrame,
  formatNumber,
  matrixShape,
  numberReadout,
  sevenSegment,
} from "../src/faces";
import { installStubDocument } from "./canvas-stub";
import { golden, load, projectLayout, vendoredFixtureModes } from "./layout-helpers";

const FIX = join(import.meta.dir, "fixtures");
const facesRuntime = () => CircRuntime.loadFromBytes(new Uint8Array(readFileSync(join(FIX, "faces.wasm"))));

/** The fixture's modules, by the name each is imported under. */
const ATTACHED: Record<string, FaceAttachment> = {
  digit: { face: sevenSegment },
  readout: { face: numberReadout },
  matrix: { face: dotMatrix, options: { columns: 5 } },
};
const attach = (chip: ChipRef) => ATTACHED[chip.subcircuit];

const chipNamed = (components: PlacedComponent[], name: string) =>
  components.find((c) => c.kind.tag === "subcircuit" && c.name === name)!;

// ---------------------------------------------------------------- the hook

describe("the chipFace layout hook", () => {
  let asked = 0;
  for (const [name, mode] of vendoredFixtureModes()) {
    test(`${name} (${mode}) is the compiler's layout when the hook answers nothing`, async () => {
      const rt = await load(name);
      const grid = buildLayout(rt.topology, {
        expandMacros: mode === "expanded",
        chipFace: () => {
          asked++;
          return undefined;
        },
      });
      expect(projectLayout(grid)).toEqual(golden(name, mode));
    });
  }

  test("the hook was asked about the goldens' chips, so the test above compares something", () => {
    expect(asked).toBeGreaterThan(0);
  });

  test("it describes a chip by its import, instance, file and declared ports", async () => {
    const rt = await facesRuntime();
    const seen: ChipRef[] = [];
    buildLayout(rt.topology, { chipFace: (chip) => void seen.push(chip) });
    const digit = seen.find((c) => c.subcircuit === "digit")!;
    expect(digit.name).toBe("d");
    expect(digit.inputs).toEqual([{ name: "seg", width: 7 }, { name: "dp", width: 1 }]);
    expect(digit.outputs).toEqual([]);
    expect(seen.find((c) => c.subcircuit === "gate")!.outputs).toEqual([{ name: "q", width: 1 }]);
    // Four modules, four files.
    expect(new Set(seen.map((c) => c.file)).size).toBe(4);
  });

  test("a chip takes the box its face asks for, and the other chips keep theirs", async () => {
    const rt = await facesRuntime();
    const plain = buildLayout(rt.topology, {});
    const faced = buildLayout(rt.topology, {
      chipFace: (chip) => (chip.subcircuit === "digit" ? { width: 6, height: 9 } : undefined),
    });
    const d = chipNamed(faced.components, "d");
    expect([d.width, d.height]).toEqual([6, 9]);
    expect(d.faced).toBe(true);
    expect(d.portLabels).toBe(false);
    // Two inputs, centred on nine rows, on every other row, inside the border.
    expect(d.inPorts.map((p) => p.coord.y - d.y)).toEqual([3, 5]);
    expect(d.inPorts.every((p) => p.coord.x === d.x - 1)).toBe(true);

    for (const name of ["r", "m", "g"]) {
      const before = chipNamed(plain.components, name);
      const after = chipNamed(faced.components, name);
      expect([after.width, after.height, after.portLabels, after.faced]).toEqual([before.width, before.height, true, undefined]);
    }
  });

  test("a face too short for the chip's ports is grown to hold them", async () => {
    const rt = await facesRuntime();
    const grid = buildLayout(rt.topology, { chipFace: (chip) => (chip.subcircuit === "gate" ? { width: 4, height: 1 } : undefined) });
    const g = chipNamed(grid.components, "g");
    // Two inputs need five rows.
    expect([g.width, g.height]).toEqual([4, 5]);
    expect(g.inPorts.map((p) => p.coord.y - g.y)).toEqual([1, 3]);
    expect(g.outPorts.map((p) => p.coord.y - g.y)).toEqual([2]);
  });

  test("every wire still ends on the port it names after a chip is resized", async () => {
    const rt = await facesRuntime();
    const grid = buildLayout(rt.topology, { chipFace: (chip) => attachSize(chip) });
    for (const w of grid.wires) {
      const dst = grid.components.find((c) => c.id === w.dstId)!;
      const port = dst.inPorts.find((p) => p.port === w.dstPort)!;
      expect(w.segments[w.segments.length - 1].to).toEqual(port.coord);
    }
  });
});

function attachSize(chip: ChipRef) {
  const a = attach(chip);
  if (!a) return undefined;
  const b = bindFace(a, chip);
  return b.ok ? a.face.size(b.widths, a.options ?? {}) : undefined;
}

// ---------------------------------------------------------------- binding

describe("binding a face to a module's ports", () => {
  const digit = { inputs: [{ name: "seg", width: 7 }, { name: "dp", width: 1 }], outputs: [] };

  test("ports bind by name, and an optional port binds when present", () => {
    const b = bindFace({ face: sevenSegment }, digit);
    expect(b).toEqual({
      ok: true,
      ports: [
        { name: "seg", side: "in", index: 0, width: 7 },
        { name: "dp", side: "in", index: 1, width: 1 },
      ],
      widths: { seg: 7, dp: 1 },
    });
  });

  test("an optional port the module lacks is left out", () => {
    const b = bindFace({ face: sevenSegment }, { inputs: [{ name: "seg", width: 7 }], outputs: [] });
    expect(b.ok && b.ports.map((p) => p.name)).toEqual(["seg"]);
  });

  test("a port map fits a module whose names differ, on either side", () => {
    const register = { inputs: [{ name: "d", width: 8 }], outputs: [{ name: "q", width: 8 }] };
    const b = bindFace({ face: numberReadout, ports: { value: "q" } }, register);
    expect(b.ok && b.ports).toEqual([{ name: "value", side: "out", index: 0, width: 8 }]);
  });

  test("a missing port is a sentence that names the face and the port it needs", () => {
    expect(bindFace({ face: sevenSegment }, { inputs: [{ name: "value", width: 8 }], outputs: [] })).toEqual({
      ok: false,
      problem: "seven-segment: needs seg[7]",
    });
    // Through a map, the reader is told the name they asked for.
    expect(bindFace({ face: numberReadout, ports: { value: "q" } }, digit)).toEqual({
      ok: false,
      problem: "number: needs q[1..64]",
    });
  });

  test("a port of the wrong width says both widths", () => {
    expect(bindFace({ face: sevenSegment }, { inputs: [{ name: "seg", width: 4 }], outputs: [] })).toEqual({
      ok: false,
      problem: "seven-segment: seg is 4 bits wide, needs 7",
    });
  });

  test("an optional port named in the map must exist", () => {
    const b = bindFace({ face: sevenSegment, ports: { dp: "point" } }, { inputs: [{ name: "seg", width: 7 }], outputs: [] });
    expect(b).toEqual({ ok: false, problem: "seven-segment: needs point" });
  });
});

// ---------------------------------------------------------------- the faces

interface Op { op: string; args: unknown[]; fill: string; alpha: number }

/** A 2D context that records what was filled, and in which colour and alpha. */
function recorder() {
  const ops: Op[] = [];
  const state: Record<string, unknown> = { fillStyle: "", globalAlpha: 1, font: "" };
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === "measureText") return (t: string) => ({ width: t.length * 6 });
      return (...args: unknown[]) => {
        ops.push({ op: prop, args, fill: String(target.fillStyle), alpha: Number(target.globalAlpha) });
      };
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, ops };
}

const COLORS = { faceOn: "ON", faceUnknown: "UNKNOWN", faceBackground: "BG", faceLabel: "LABEL" };

function drawFace(face: Face, ports: FaceFrame["ports"], extra: Partial<FaceFrame> = {}) {
  const { ctx, ops } = recorder();
  face.draw({ ctx, width: 60, height: 96, cell: 12, scale: 1, colors: COLORS, ports, hovered: false, options: {}, ...extra });
  return ops;
}

const fills = (ops: Op[]) => ops.filter((o) => o.op === "fill");
const bits = (value: bigint, width: number, defined = (1n << BigInt(width)) - 1n) => ({ value, defined, width });

describe("the ready-made faces", () => {
  test("they are offered by name, and none reads a page global", () => {
    expect(Object.keys(builtinFaces).sort()).toEqual(["dot-matrix", "number", "seven-segment"]);
    for (const file of ["types", "bind", "seven-segment", "number", "dot-matrix", "index"]) {
      const source = readFileSync(join(import.meta.dir, "..", "src", "faces", `${file}.ts`), "utf8");
      const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(code).not.toMatch(/\b(document|window|navigator|globalThis|requestAnimationFrame|HTMLCanvasElement)\b/);
    }
  });

  test("seven-segment: bit 0 is segment a, and each lit bit is one bright bar", () => {
    // 0b0000110 lights b and c: the digit 1.
    const ops = fills(drawFace(sevenSegment, { seg: bits(0b0000110n, 7) }));
    // Seven bars and the point.
    expect(ops).toHaveLength(8);
    expect(ops.slice(0, 7).map((o) => o.alpha === 1)).toEqual([false, true, true, false, false, false, false]);
    expect(ops.every((o) => o.fill === "ON")).toBe(true);
  });

  /** Where each bar was drawn, read from the path and not from the order of
   * the fills: the name of the segment at that place, with whether it is lit. */
  function litSegments(ops: Op[]): string {
    const bars: { x: number; y: number; lit: boolean }[] = [];
    let points: number[][] = [];
    for (const o of ops) {
      if (o.op === "beginPath") points = [];
      else if (o.op === "moveTo" || o.op === "lineTo") points.push(o.args as number[]);
      else if (o.op === "fill" && points.length > 0) {
        const xs = points.map((p) => p[0]);
        const ys = points.map((p) => p[1]);
        bars.push({ x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, lit: o.alpha === 1 });
      }
    }
    expect(bars).toHaveLength(7);
    const left = Math.min(...bars.map((b) => b.x));
    const right = Math.max(...bars.map((b) => b.x));
    const top = Math.min(...bars.map((b) => b.y));
    const bottom = Math.max(...bars.map((b) => b.y));
    // Columns: left, middle, right. Rows: top, upper, middle, lower, bottom.
    const PLACE: Record<string, string> = { "1,0": "a", "2,1": "b", "2,3": "c", "1,4": "d", "0,3": "e", "0,1": "f", "1,2": "g" };
    const lit: string[] = [];
    const seen = new Set<string>();
    for (const b of bars) {
      const col = Math.round(((b.x - left) / (right - left)) * 2);
      const row = Math.round(((b.y - top) / (bottom - top)) * 4);
      const name = PLACE[`${col},${row}`];
      expect(name).toBeDefined();
      seen.add(name);
      if (b.lit) lit.push(name);
    }
    expect(seen.size).toBe(7);
    return lit.sort().join("");
  }

  test("seven-segment: 0x4F lights a, b, c, d and g, a 3 with its middle bar", () => {
    expect(litSegments(drawFace(sevenSegment, { seg: bits(0x4fn, 7) }))).toBe("abcdg");
  });

  test("seven-segment: each digit 0 to 9 lights its own segments, by their place on the face", () => {
    // The common-cathode codes, bit 0 = a … bit 6 = g.
    const DIGITS: [number, bigint, string][] = [
      [0, 0x3fn, "abcdef"],
      [1, 0x06n, "bc"],
      [2, 0x5bn, "abdeg"],
      [3, 0x4fn, "abcdg"],
      [4, 0x66n, "bcfg"],
      [5, 0x6dn, "acdfg"],
      [6, 0x7dn, "acdefg"],
      [7, 0x07n, "abc"],
      [8, 0x7fn, "abcdefg"],
      [9, 0x6fn, "abcdfg"],
    ];
    for (const [digit, code, want] of DIGITS) {
      expect([digit, litSegments(drawFace(sevenSegment, { seg: bits(code, 7) }))]).toEqual([digit, want]);
    }
  });

  test("seven-segment: the optional point lights with dp, and an undefined bit is drawn as unknown", () => {
    const lit = fills(drawFace(sevenSegment, { seg: bits(0n, 7), dp: bits(1n, 1) }));
    expect(lit[7].alpha).toBe(1);
    const unknown = fills(drawFace(sevenSegment, { seg: bits(0n, 7, 0b1111110n) }));
    expect(unknown[0].fill).toBe("UNKNOWN");
    expect(unknown.slice(1, 7).every((o) => o.fill === "ON")).toBe(true);
  });

  test("seven-segment: zoomed out, the bars are plain rectangles", () => {
    const near = drawFace(sevenSegment, { seg: bits(0x7fn, 7) });
    const far = drawFace(sevenSegment, { seg: bits(0x7fn, 7) }, { scale: 0.3 });
    expect(near.filter((o) => o.op === "rect")).toHaveLength(0);
    expect(far.filter((o) => o.op === "rect")).toHaveLength(7);
  });

  test("number: decimal by default, hexadecimal and binary by option", () => {
    expect(formatNumber(bits(185n, 8), "dec")).toBe("185");
    expect(formatNumber(bits(185n, 8), "hex")).toBe("B9");
    expect(formatNumber(bits(5n, 4), "bin")).toBe("0101");
    // Ten bits of hexadecimal: the top digit holds two.
    expect(formatNumber(bits(0x3ffn, 10), "hex")).toBe("3FF");
    expect(digitsFor(8, "dec")).toBe(3);
    expect(digitsFor(64, "dec")).toBe(20);
    expect(digitsFor(10, "hex")).toBe(3);
  });

  test("number: an undefined bit marks its digit, and a decimal number with one is all unknown", () => {
    expect(formatNumber(bits(0xb0n, 8, 0xf0n), "hex")).toBe("B?");
    expect(formatNumber(bits(0b1010n, 4, 0b1011n), "bin")).toBe("1?10");
    expect(formatNumber(bits(185n, 8, 0xfen), "dec")).toBe("???");
    expect(formatNumber(undefined, "dec")).toBe("?");
  });

  test("number: the value is written once, in the lit colour when it is known", () => {
    const known = drawFace(numberReadout, { value: bits(42n, 8) }).filter((o) => o.op === "fillText");
    expect(known.map((o) => [o.args[0], o.fill])).toEqual([["42", "ON"]]);
    const unknown = drawFace(numberReadout, { value: bits(0n, 8, 0n) }).filter((o) => o.op === "fillText");
    expect(unknown.map((o) => [o.args[0], o.fill])).toEqual([["???", "UNKNOWN"]]);
    const hex = drawFace(numberReadout, { value: bits(255n, 8) }, { options: { base: "hex" } }).filter((o) => o.op === "fillText");
    expect(hex.map((o) => o.args[0])).toEqual(["FF", "0x"]);
  });

  test("number: the box grows with the widest value the port can hold", () => {
    expect(numberReadout.size({ value: 8 }, {}).width).toBeLessThan(numberReadout.size({ value: 32 }, {}).width);
    expect(numberReadout.size({ value: 8 }, { base: "bin" }).width).toBeGreaterThan(numberReadout.size({ value: 8 }, {}).width);
  });

  test("dot-matrix: as near square as the width allows, or as many columns as asked", () => {
    expect(matrixShape(64, {})).toEqual({ columns: 8, rows: 8 });
    expect(matrixShape(35, { columns: 5 })).toEqual({ columns: 5, rows: 7 });
    expect(matrixShape(35, {})).toEqual({ columns: 5, rows: 7 });
    expect(matrixShape(10, { columns: 4 })).toEqual({ columns: 4, rows: 3 });
    // An option that makes no sense falls back to the default.
    expect(matrixShape(16, { columns: 0 })).toEqual({ columns: 4, rows: 4 });
    expect(matrixShape(16, { columns: 99 })).toEqual({ columns: 4, rows: 4 });
    expect(dotMatrix.size({ px: 35 }, { columns: 5 })).toEqual({ width: 7, height: 9 });
  });

  test("dot-matrix: bit 0 is the top-left dot and the bits run along the row", () => {
    const ops = drawFace(dotMatrix, { px: bits(0b100011n, 6) }, { options: { columns: 3 } });
    const dots = ops.filter((o) => o.op === "arc");
    expect(dots).toHaveLength(6);
    expect(dots.map((o) => o.alpha === 1)).toEqual([true, true, false, false, false, true]);
    // Three to a row: dots 0 and 3 share a column, dots 0 and 1 a row.
    const [x0, y0] = dots[0].args as number[];
    const [x1, y1] = dots[1].args as number[];
    const [x3, y3] = dots[3].args as number[];
    expect(y1).toBe(y0);
    expect(x1).toBeGreaterThan(x0);
    expect(x3).toBe(x0);
    expect(y3).toBeGreaterThan(y0);
  });

  test("dot-matrix: an undefined bit is drawn as unknown, and zoomed out a dot is a square", () => {
    const ops = drawFace(dotMatrix, { px: bits(0n, 4, 0b1110n) }, { scale: 0.3 });
    expect(ops.filter((o) => o.op === "arc")).toHaveLength(0);
    expect(ops.filter((o) => o.op === "rect")).toHaveLength(4);
    expect(fills(ops).map((o) => o.fill)).toEqual(["UNKNOWN", "ON", "ON", "ON"]);
  });
});

// ---------------------------------------------------------------- the canvas

describe("faces on the canvas", () => {
  let stub: ReturnType<typeof installStubDocument>;
  beforeEach(() => {
    stub = installStubDocument();
  });
  afterEach(() => {
    stub.uninstall();
  });

  /** A theme whose chip skin records what it was handed and draws nothing. */
  function recordingTheme(onChip?: (ctx: SkinContext) => void) {
    const seen: SkinContext[] = [];
    const theme = {
      ...baseTheme,
      skins: {
        subcircuit: (ctx: SkinContext) => {
          seen.push({ ...ctx });
          onChip?.(ctx);
        },
      },
    };
    return { theme, seen };
  }

  /** A face that records the frames it was asked to draw. */
  function spyFace(base: Face) {
    const frames: FaceFrame[] = [];
    const face: Face = { ...base, draw: (frame) => void frames.push(frame) };
    return { face, frames };
  }

  test("with no faces, the canvas lays out exactly as its layout options say", async () => {
    const rt = await facesRuntime();
    const canvas = new CircCanvas(rt, { interactive: false, layoutOptions: { rowGutter: 2 } });
    expect(canvas.getLayout()).toEqual(buildLayout(rt.topology, { rowGutter: 2 }));
    expect(canvas.faces()).toEqual([]);
  });

  test("an attached face sizes its chip and is listed with its state", async () => {
    const rt = await facesRuntime();
    const canvas = new CircCanvas(rt, { interactive: false, faces: attach });
    const layout = canvas.getLayout();
    expect([chipNamed(layout.components, "d").width, chipNamed(layout.components, "d").height]).toEqual([6, 9]);
    expect([chipNamed(layout.components, "m").width, chipNamed(layout.components, "m").height]).toEqual([7, 9]);
    expect(canvas.faces().map((f) => [f.subcircuit, f.name, f.face, f.state, f.problem])).toEqual([
      ["digit", "d", "seven-segment", "shown", null],
      ["readout", "r", "number", "shown", null],
      ["matrix", "m", "dot-matrix", "shown", null],
    ]);
  });

  test("a skin that knows nothing of faces still shows one, fed the chip's port values", async () => {
    const rt = await facesRuntime();
    const { face, frames } = spyFace(numberReadout);
    const { theme, seen } = recordingTheme();
    const canvas = new CircCanvas(rt, {
      interactive: false, theme,
      faces: (chip) => (chip.subcircuit === "readout" ? { face } : undefined),
    });
    const value = canvas.getLayout().components.find((c) => c.name === "value")!;
    canvas.setInputValue(value.id, 185n, 0xffn);

    const frame = frames[frames.length - 1];
    expect(frame.ports.value).toEqual({ value: 185n, defined: 0xffn, width: 8 });
    expect(frame.scale).toBe(1);
    expect(frame.cell).toBe(12);
    expect(frame.hovered).toBe(false);
    expect(frame.colors).toBe(baseTheme.colors);
    // The box, less its border.
    const r = chipNamed(canvas.getLayout().components, "r");
    expect(frame.width).toBeCloseTo(r.width * 12 - 2 * 12 * 0.3);
    expect(frame.height).toBeCloseTo(r.height * 12 - 2 * 12 * 0.3);
    // The skin was told, too.
    const told = seen.filter((c) => c.component.name === "r").pop()!;
    expect([told.face?.name, told.face?.shown, told.face?.problem, told.scale]).toEqual(["number", true, null, 1]);
  });

  test("a skin may place the face itself, and it is then drawn once", async () => {
    const rt = await facesRuntime();
    const { face, frames } = spyFace(numberReadout);
    const { theme } = recordingTheme((ctx) => ctx.face?.draw({ x: 0, y: 0, width: 40, height: 20 }));
    new CircCanvas(rt, { interactive: false, theme, faces: (chip) => (chip.subcircuit === "readout" ? { face } : undefined) });
    // One draw at construction, one frame.
    expect(frames).toHaveLength(1);
    expect([frames[0].width, frames[0].height]).toEqual([40, 20]);
  });

  test("a face that cannot bind leaves the chip its plain box and writes why beneath it", async () => {
    const rt = await facesRuntime();
    const plain = buildLayout(rt.topology, {});
    const { face, frames } = spyFace(sevenSegment);
    const { theme, seen } = recordingTheme();
    // A seven-segment digit on a module that has no `seg`.
    const canvas = new CircCanvas(rt, { interactive: false, theme, faces: (chip) => (chip.subcircuit === "readout" ? { face } : undefined) });

    const r = chipNamed(canvas.getLayout().components, "r");
    const before = chipNamed(plain.components, "r");
    expect([r.width, r.height, r.portLabels]).toEqual([before.width, before.height, true]);
    expect(canvas.faces().map((f) => [f.state, f.problem])).toEqual([["problem", "seven-segment: needs seg[7]"]]);
    expect(frames).toHaveLength(0);

    // The canvas writes the reason even though the skin drew nothing.
    const ctx = seen[0].ctx as unknown as Record<string, unknown>;
    const written: string[] = [];
    ctx.fillText = (text: string) => void written.push(text);
    canvas.redraw();
    expect(written).toContain("seven-segment: needs seg[7]");
    expect(seen.filter((c) => c.component.name === "r").pop()!.face?.shown).toBe(false);
    // And a problem cannot be toggled away.
    expect(canvas.setFaceShown(r.id, true)).toBe(false);
  });

  test("a face turns off to the plain chip and on again, keeping the chip's id", async () => {
    const rt = await facesRuntime();
    const plain = buildLayout(rt.topology, {});
    const canvas = new CircCanvas(rt, { interactive: false, faces: attach });
    const d = chipNamed(canvas.getLayout().components, "d");

    expect(canvas.setFaceShown(d.id, false)).toBe(true);
    const off = chipNamed(canvas.getLayout().components, "d");
    const before = chipNamed(plain.components, "d");
    expect(off.id).toBe(d.id);
    expect([off.width, off.height, off.portLabels, off.faced]).toEqual([before.width, before.height, true, undefined]);
    expect(canvas.faces().find((f) => f.name === "d")!.state).toBe("hidden");
    // The other faces are untouched.
    expect(chipNamed(canvas.getLayout().components, "m").faced).toBe(true);

    expect(canvas.setFaceShown(d.id, true)).toBe(true);
    expect(chipNamed(canvas.getLayout().components, "d").height).toBe(9);
    // A component with no face has nothing to turn.
    expect(canvas.setFaceShown(chipNamed(canvas.getLayout().components, "g").id, false)).toBe(false);
  });

  test("a double-click on a faced chip toggles it and tells the host", async () => {
    const rt = await facesRuntime();
    const toggles: Array<[string, string, boolean]> = [];
    const canvas = new CircCanvas(rt, { faces: attach, onFaceToggle: (chip, shown) => void toggles.push([chip.name, chip.state, shown]) });
    const el = stub.created[0];
    const at = (name: string) => {
      const box = canvas.boxOf(chipNamed(canvas.getLayout().components, name).id)!;
      return { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
    };
    el.dispatchEvent("dblclick", at("d"));
    expect(chipNamed(canvas.getLayout().components, "d").faced).toBeUndefined();
    el.dispatchEvent("dblclick", at("d"));
    expect(chipNamed(canvas.getLayout().components, "d").faced).toBe(true);
    // A chip with no face ignores it.
    el.dispatchEvent("dblclick", at("g"));
    expect(toggles).toEqual([["d", "hidden", false], ["d", "shown", true]]);
  });

  test("a canvas without faces listens for no double-click", async () => {
    const rt = await facesRuntime();
    new CircCanvas(rt, {});
    expect(stub.created[0].listeners.has("dblclick")).toBe(false);
  });

  test("rebuildLayout asks the host again, so an attachment can change", async () => {
    const rt = await facesRuntime();
    let on = false;
    const canvas = new CircCanvas(rt, { interactive: false, faces: (chip) => (on ? attach(chip) : undefined) });
    expect(canvas.faces()).toEqual([]);
    on = true;
    canvas.rebuildLayout();
    expect(canvas.faces()).toHaveLength(3);
    expect(chipNamed(canvas.getLayout().components, "d").faced).toBe(true);
  });
});

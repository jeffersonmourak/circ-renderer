import { type Face, type FaceOptions, type FacePortValue, faceColor } from "./types";

/**
 * A number readout: the value on `value`, any width up to 64 bits, written
 * in decimal, hexadecimal or binary.
 *
 * Options: `base` is `dec` (the default), `hex` or `bin`.
 */

export type NumberBase = "dec" | "hex" | "bin";

export const baseOf = (options: FaceOptions): NumberBase =>
  options.base === "hex" || options.base === "bin" ? options.base : "dec";

/** How many characters the widest value of `width` bits takes in `base`. */
export function digitsFor(width: number, base: NumberBase): number {
  if (base === "bin") return width;
  if (base === "hex") return Math.ceil(width / 4);
  return ((1n << BigInt(width)) - 1n).toString().length;
}

/**
 * The text of a value. Hexadecimal and binary mark each digit that holds an
 * undefined bit with `?`; a decimal number with any undefined bit has no
 * digits to trust, so it is all `?`.
 */
export function formatNumber(port: FacePortValue | undefined, base: NumberBase): string {
  if (!port) return "?";
  const { width } = port;
  const mask = (1n << BigInt(width)) - 1n;
  const defined = port.defined & mask;
  const value = port.value & defined;
  const digits = digitsFor(width, base);
  if (base === "dec") {
    return defined === mask ? value.toString() : "?".repeat(digits);
  }
  const per = base === "hex" ? 4 : 1;
  let out = "";
  for (let d = digits - 1; d >= 0; d--) {
    const shift = BigInt(d * per);
    // The top digit may cover fewer bits than a full one.
    const digitMask = ((1n << BigInt(per)) - 1n) & (mask >> shift);
    const known = ((defined >> shift) & digitMask) === digitMask;
    out += known ? ((value >> shift) & digitMask).toString(per === 4 ? 16 : 2).toUpperCase() : "?";
  }
  return out;
}

const PREFIX: Record<NumberBase, string> = { dec: "", hex: "0x", bin: "0b" };

export const numberReadout: Face = {
  name: "number",
  ports: [{ name: "value", width: [1, 64] }],
  size(widths, options) {
    const base = baseOf(options);
    const chars = digitsFor(widths.value ?? 8, base) + PREFIX[base].length;
    // Two cells a character at the size the digits are drawn, and a margin.
    return { width: Math.max(6, Math.ceil(chars * 1.9) + 2), height: 5 };
  },
  draw(frame) {
    const { ctx, width, height, colors, ports, options } = frame;
    ctx.fillStyle = faceColor(colors, "faceBackground", "#15161a");
    ctx.fillRect(0, 0, width, height);

    const base = baseOf(options);
    const text = formatNumber(ports.value, base);
    const prefix = PREFIX[base];
    const known = !text.includes("?");
    const chars = digitsFor(ports.value?.width ?? 8, base) + prefix.length;

    // The digits fill the box: as tall as it allows, as wide as the widest value needs.
    const size = Math.min(height * 0.62, (width * 0.9) / (chars * 0.62));
    ctx.font = `600 ${size}px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    const right = width - (width - chars * size * 0.6) / 2;
    const y = height / 2 + size * 0.04;

    ctx.globalAlpha = known ? 1 : 0.6;
    ctx.fillStyle = known ? faceColor(colors, "faceOn", "#ff4d3d") : faceColor(colors, "faceUnknown", "#8a8f98");
    ctx.fillText(text, right, y);
    if (prefix) {
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = faceColor(colors, "faceLabel", "#8a8f98");
      ctx.fillText(prefix, right - ctx.measureText(text).width, y);
    }
    ctx.globalAlpha = 1;
  },
};

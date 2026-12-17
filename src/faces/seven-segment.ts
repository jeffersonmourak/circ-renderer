import { type Face, type FaceFrame, faceColor, screenCell } from "./types";

/**
 * A seven-segment digit. `seg[7]` lights the segments, bit 0 being segment
 * a and bit 6 segment g, in the usual order:
 *
 *      aaa
 *     f   b
 *      ggg
 *     e   c
 *      ddd  .dp
 *
 * The optional one-bit `dp` lights the decimal point.
 */

/** Each segment as a bar: its centre and whether it lies flat, in a unit
 * digit 1 wide and 2 tall. */
const BARS: ReadonlyArray<{ x: number; y: number; flat: boolean }> = [
  { x: 0.5, y: 0, flat: true }, // a
  { x: 1, y: 0.5, flat: false }, // b
  { x: 1, y: 1.5, flat: false }, // c
  { x: 0.5, y: 2, flat: true }, // d
  { x: 0, y: 1.5, flat: false }, // e
  { x: 0, y: 0.5, flat: false }, // f
  { x: 0.5, y: 1, flat: true }, // g
];

/** Below this many screen pixels per cell the bars lose their points. */
const SIMPLE_BELOW = 6;

type Lit = "on" | "off" | "unknown";

const bit = (port: { value: bigint; defined: bigint } | undefined, i: number): Lit => {
  if (!port) return "off";
  const mask = 1n << BigInt(i);
  if ((port.defined & mask) === 0n) return "unknown";
  return (port.value & mask) !== 0n ? "on" : "off";
};

function paint(frame: FaceFrame, lit: Lit): void {
  const { ctx, colors } = frame;
  if (lit === "on") {
    ctx.globalAlpha = 1;
    ctx.fillStyle = faceColor(colors, "faceOn", "#ff4d3d");
  } else if (lit === "unknown") {
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = faceColor(colors, "faceUnknown", "#8a8f98");
  } else {
    ctx.globalAlpha = 0.13;
    ctx.fillStyle = faceColor(colors, "faceOn", "#ff4d3d");
  }
}

export const sevenSegment: Face = {
  name: "seven-segment",
  ports: [
    { name: "seg", width: 7 },
    { name: "dp", width: 1, optional: true },
  ],
  size: () => ({ width: 6, height: 9 }),
  draw(frame) {
    const { ctx, width, height, colors, ports } = frame;
    ctx.fillStyle = faceColor(colors, "faceBackground", "#15161a");
    ctx.fillRect(0, 0, width, height);

    // The digit is 1 wide and 2 tall, with room at the right for the point.
    const pad = Math.min(width, height) * 0.16;
    const unit = Math.min((width - 2 * pad) / 1.45, (height - 2 * pad) / 2);
    const x0 = (width - unit * 1.45) / 2 + unit * 0.1;
    const y0 = (height - unit * 2) / 2;
    const thick = unit * 0.2;
    const long = unit - thick * 1.15;
    const simple = screenCell(frame) < SIMPLE_BELOW;

    BARS.forEach((bar, i) => {
      paint(frame, bit(ports.seg, i));
      const cx = x0 + bar.x * unit;
      const cy = y0 + bar.y * unit;
      const half = long / 2;
      const t = thick / 2;
      ctx.beginPath();
      if (simple) {
        if (bar.flat) ctx.rect(cx - half, cy - t, long, thick);
        else ctx.rect(cx - t, cy - half, thick, long);
      } else if (bar.flat) {
        ctx.moveTo(cx - half, cy);
        ctx.lineTo(cx - half + t, cy - t);
        ctx.lineTo(cx + half - t, cy - t);
        ctx.lineTo(cx + half, cy);
        ctx.lineTo(cx + half - t, cy + t);
        ctx.lineTo(cx - half + t, cy + t);
        ctx.closePath();
      } else {
        ctx.moveTo(cx, cy - half);
        ctx.lineTo(cx + t, cy - half + t);
        ctx.lineTo(cx + t, cy + half - t);
        ctx.lineTo(cx, cy + half);
        ctx.lineTo(cx - t, cy + half - t);
        ctx.lineTo(cx - t, cy - half + t);
        ctx.closePath();
      }
      ctx.fill();
    });

    paint(frame, bit(ports.dp, 0));
    ctx.beginPath();
    ctx.arc(x0 + unit * 1.3, y0 + unit * 2, thick * 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  },
};

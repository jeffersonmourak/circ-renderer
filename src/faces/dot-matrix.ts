import { type Face, type FaceOptions, faceColor, screenCell } from "./types";

/**
 * A small dot matrix driven by one bus, `px`, up to 64 bits wide. Bit 0 is
 * the top-left dot and the bits run along each row, left to right, then
 * down.
 *
 * Options: `columns` is the number of dots in a row. Absent, the matrix is
 * as near square as the width allows (8 by 8 for 64 bits, 5 by 7 for 35).
 */

/** The matrix's shape for a bus of `width` bits. */
export function matrixShape(width: number, options: FaceOptions): { columns: number; rows: number } {
  const asked = typeof options.columns === "number" ? Math.floor(options.columns) : Number.NaN;
  const columns = asked >= 1 && asked <= width ? asked : Math.max(1, Math.floor(Math.sqrt(width)));
  return { columns, rows: Math.ceil(width / columns) };
}

/** Below this many screen pixels per cell a dot is a square. */
const SIMPLE_BELOW = 6;

export const dotMatrix: Face = {
  name: "dot-matrix",
  ports: [{ name: "px", width: [1, 64] }],
  size(widths, options) {
    const { columns, rows } = matrixShape(widths.px ?? 64, options);
    return { width: Math.max(4, columns + 2), height: Math.max(3, rows + 2) };
  },
  draw(frame) {
    const { ctx, width, height, colors, ports, options } = frame;
    ctx.fillStyle = faceColor(colors, "faceBackground", "#15161a");
    ctx.fillRect(0, 0, width, height);
    const port = ports.px;
    if (!port) return;

    const { columns, rows } = matrixShape(port.width, options);
    const pitch = Math.min((width * 0.86) / columns, (height * 0.86) / rows);
    const x0 = (width - pitch * columns) / 2;
    const y0 = (height - pitch * rows) / 2;
    const r = pitch * 0.36;
    const simple = screenCell(frame) < SIMPLE_BELOW;
    const on = faceColor(colors, "faceOn", "#ff4d3d");
    const unknown = faceColor(colors, "faceUnknown", "#8a8f98");

    for (let i = 0; i < port.width; i++) {
      const mask = 1n << BigInt(i);
      const defined = (port.defined & mask) !== 0n;
      const lit = defined && (port.value & mask) !== 0n;
      ctx.globalAlpha = lit ? 1 : defined ? 0.13 : 0.55;
      ctx.fillStyle = defined ? on : unknown;
      const cx = x0 + ((i % columns) + 0.5) * pitch;
      const cy = y0 + (Math.floor(i / columns) + 0.5) * pitch;
      ctx.beginPath();
      if (simple) ctx.rect(cx - r, cy - r, 2 * r, 2 * r);
      else ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  },
};

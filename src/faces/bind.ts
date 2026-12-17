import type { ChipRef } from "../layout/types";
import type { Face, FaceAttachment, FacePortSpec } from "./types";

/** Where a face port is found on a chip. */
export interface BoundPort {
  /** The face's name for the port. */
  name: string;
  side: "in" | "out";
  /** Index among the chip's inputs or outputs. */
  index: number;
  width: number;
}

export type FaceBinding =
  | { ok: true; ports: BoundPort[]; widths: Record<string, number> }
  /** `problem` is a sentence for the reader: it names the face and what it lacks. */
  | { ok: false; problem: string };

const range = (w: FacePortSpec["width"]): readonly [number, number] => (typeof w === "number" ? [w, w] : w);

/** `seg[7]`, `value[1..64]`, or a bare name for a single bit. */
export function describePort(spec: FacePortSpec, as: string = spec.name): string {
  const [lo, hi] = range(spec.width);
  if (lo === hi) return lo === 1 ? as : `${as}[${lo}]`;
  return `${as}[${lo}..${hi}]`;
}

/**
 * Match a face's ports to a chip's, by name, through the attachment's map.
 * A required port the chip lacks, or one of the wrong width, fails the whole
 * binding: a face half bound would draw a display that lies.
 */
export function bindFace(attachment: FaceAttachment, chip: Pick<ChipRef, "inputs" | "outputs">): FaceBinding {
  const face: Face = attachment.face;
  const ports: BoundPort[] = [];
  const widths: Record<string, number> = {};
  const missing: string[] = [];
  const wrong: string[] = [];
  for (const spec of face.ports) {
    const wanted = attachment.ports?.[spec.name] ?? spec.name;
    let side: "in" | "out" = "in";
    let index = chip.inputs.findIndex((p) => p.name === wanted);
    if (index < 0) {
      side = "out";
      index = chip.outputs.findIndex((p) => p.name === wanted);
    }
    if (index < 0) {
      // An optional port named in the map was asked for, so its absence is an error.
      if (!spec.optional || attachment.ports?.[spec.name] !== undefined) missing.push(describePort(spec, wanted));
      continue;
    }
    const width = (side === "in" ? chip.inputs : chip.outputs)[index].width;
    const [lo, hi] = range(spec.width);
    if (width < lo || width > hi) {
      const need = lo === hi ? `${lo}` : `${lo} to ${hi}`;
      wrong.push(`${wanted} is ${width} bit${width === 1 ? "" : "s"} wide, needs ${need}`);
      continue;
    }
    ports.push({ name: spec.name, side, index, width });
    widths[spec.name] = width;
  }
  if (missing.length > 0) return { ok: false, problem: `${face.name}: needs ${missing.join(", ")}` };
  if (wrong.length > 0) return { ok: false, problem: `${face.name}: ${wrong.join("; ")}` };
  return { ok: true, ports, widths };
}

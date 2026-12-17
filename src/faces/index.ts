import { dotMatrix } from "./dot-matrix";
import { numberReadout } from "./number";
import { sevenSegment } from "./seven-segment";
import type { Face } from "./types";

export * from "./types";
export { bindFace, describePort, type BoundPort, type FaceBinding } from "./bind";
export { sevenSegment } from "./seven-segment";
export { numberReadout, formatNumber, digitsFor, baseOf, type NumberBase } from "./number";
export { dotMatrix, matrixShape } from "./dot-matrix";

/** The ready-made faces, by the name a host attaches them by. */
export const builtinFaces: Readonly<Record<string, Face>> = {
  [sevenSegment.name]: sevenSegment,
  [numberReadout.name]: numberReadout,
  [dotMatrix.name]: dotMatrix,
};

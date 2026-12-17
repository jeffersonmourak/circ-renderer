/**
 * Chip faces: a collapsed chip drawn as a display instead of a labelled box.
 *
 * A face is a function of plain data and a 2D drawing context. It reads no
 * DOM and no page global, so the same face can draw on an offscreen canvas
 * inside a worker. Everything it may know arrives in its `FaceFrame`.
 */

/** A 2D context a face may draw on: a canvas's, or an offscreen canvas's. */
export type FaceContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** One port a face reads. */
export interface FacePortSpec {
  /** The name the face reads the port by. An attachment may map it onto a
   * module port of another name. */
  name: string;
  /** The bit width the face accepts: one width, or an inclusive range. */
  width: number | readonly [number, number];
  /** An optional port may be absent from the module. */
  optional?: boolean;
}

/** The value on one port, with its undefined bits. */
export interface FacePortValue {
  value: bigint;
  /** A set bit is a defined bit. */
  defined: bigint;
  width: number;
  /**
   * Reserved: for each bit, the fraction of time it was high since the last
   * frame, for a display that is multiplexed faster than the frame rate. No
   * engine fills it yet, and no built-in face reads it.
   */
  duty?: readonly number[];
}

/**
 * Reserved: a memory a face may read, for a screen backed by a ram. Nothing
 * fills it yet. The words are a copy or a view, never a live runtime handle.
 */
export interface FaceMemory {
  width: number;
  addrWidth: number;
  words: BigUint64Array;
  defined: BigUint64Array;
}

/** The settings an attachment gives a face. */
export type FaceOptions = Readonly<Record<string, string | number | boolean>>;

/** Colours a face draws with. A face names a key and supplies its own fallback. */
export type FaceColors = Readonly<Record<string, string>>;

/** Everything a face may know when it draws. */
export interface FaceFrame {
  /** Translated to the face's top-left corner and clipped to its box. */
  ctx: FaceContext;
  /** The face's box, in the context's pixels. */
  width: number;
  height: number;
  /** Pixels per layout cell in the context's units. */
  cell: number;
  /** The view's zoom: `cell * scale` is a cell's size on the screen, which
   * tells a face when to simplify. */
  scale: number;
  colors: FaceColors;
  /** Port values by the face's own port names. An optional port the module
   * lacks is absent. */
  ports: Readonly<Record<string, FacePortValue | undefined>>;
  hovered: boolean;
  options: FaceOptions;
  /** Reserved: memories by name. See `FaceMemory`. */
  memory?: Readonly<Record<string, FaceMemory>>;
}

/** The box a face asks for, in cells. */
export interface FaceSize {
  width: number;
  height: number;
  /** Reserved: a row for a port, by the face's port name. Not read yet. */
  rows?: Record<string, number>;
}

export interface Face {
  /** The name a host attaches the face by. */
  name: string;
  ports: readonly FacePortSpec[];
  /** The box the face wants, given the bit width of each port it bound. */
  size(widths: Readonly<Record<string, number>>, options: FaceOptions): FaceSize;
  draw(frame: FaceFrame): void;
}

/** A face chosen for a chip. */
export interface FaceAttachment {
  face: Face;
  /** Face port name → module port name, for a module whose names differ. */
  ports?: Readonly<Record<string, string>>;
  options?: FaceOptions;
}

/** A colour by key, or the face's own fallback. */
export const faceColor = (colors: FaceColors, key: string, fallback: string): string => colors[key] ?? fallback;

/** A cell's size on the screen. */
export const screenCell = (frame: Pick<FaceFrame, "cell" | "scale">): number => frame.cell * frame.scale;

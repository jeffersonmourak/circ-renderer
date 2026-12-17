/**
 * circ-renderer — render and simulate the WASM artifacts produced by
 * `circ-compiler` in the browser.
 *
 *   import { renderCircuit } from "circ-renderer";
 *   const view = await renderCircuit({ url: "./adder.wasm" });
 *   document.body.appendChild(view.canvas);
 */

import { CircRuntime, type LoadOptions } from "./wasm/runtime";
import { CircCanvas, type RenderOptions } from "./render/canvas";

export * from "./wasm/topology";
export {
  CircRuntime,
  MEM_ABSENT,
  NoSettleError,
  NO_SETTLE_MESSAGE,
  PinRefusedError,
  PIN_DRIVEN,
  PIN_NOT_AN_INPUT,
} from "./wasm/runtime";
export type { LoadOptions, RuntimeExports, MemInfo, Memory, MemStatus } from "./wasm/runtime";

export {
  buildLayout,
  collapse,
  layer,
  order,
  plan,
  emit,
} from "./layout";
export type {
  LayoutGrid,
  LayoutOptions,
  PlacedComponent,
  RoutedWire,
  Segment,
  PortCoord,
  PortSlot,
  VirtualGraph,
  VirtualNode,
  NodeKind,
  ChipRef,
  ChipPort,
  ChipFaceSize,
} from "./layout";

export {
  builtinFaces,
  sevenSegment,
  numberReadout,
  dotMatrix,
  bindFace,
  describePort,
  formatNumber,
  matrixShape,
  faceColor,
  screenCell,
} from "./faces";
export type {
  Face,
  FaceAttachment,
  FaceBinding,
  BoundPort,
  FaceColors,
  FaceContext,
  FaceFrame,
  FaceMemory,
  FaceOptions,
  FacePortSpec,
  FacePortValue,
  FaceSize,
  NumberBase,
} from "./faces";

export { CircCanvas, junctionCells } from "./render/canvas";
export type { RenderOptions, PinEditRequest, NavigationOptions, FaceState } from "./render/canvas";
export { DEFAULT_ZOOM, zoomAbout, fitView } from "./render/view";
export type { View, Size } from "./render/view";

export {
  parsePinValue,
  formatPinValue,
  entryLength,
  UNKNOWN,
  type ValueFormat,
  type ParsedPinValue,
} from "./render/pin-value";

export { traceWire, wirePath, defaultArcRadius, type TraceOptions } from "./render/wire-path";

export {
  baseTheme,
  defaultColors,
  styleForSignal,
  wireStyleOf,
  wireColorKey,
  type CircTheme,
  type ThemeColorKey,
  type Skin,
  type SkinContext,
  type FaceSlot,
  type FaceRect,
  type WireDrawContext,
  type BackgroundContext,
  type PortMarkerContext,
  type FanOutMarkerContext,
  type BusValueContext,
  type HighlightContext,
  type SignalStyle,
  type WireStyle,
} from "./utils/theme";

export {
  defaultSkins,
  boxOutline,
  drawLabel,
  drawPortLabels,
  memoryLabel,
  color,
  fill,
  stroke,
  labelColor,
  drawPin,
  drawOutputPin,
  drawNot,
  drawAnd,
  drawLed,
  drawSlice,
  drawConcat,
  drawMemory,
  drawSubcircuit,
} from "./render/skins";

export interface RenderCircuitOptions<C extends string = string>
  extends RenderOptions<C> {
  /** WASM source — exactly one of these must be provided. */
  url?: string;
  bytes?: Uint8Array;
  load?: LoadOptions;
}

export interface CircView<C extends string = string> {
  runtime: CircRuntime;
  view: CircCanvas<C>;
  canvas: HTMLCanvasElement;
  destroy(): void;
}

export async function renderCircuit<C extends string = string>(
  opts: RenderCircuitOptions<C>
): Promise<CircView<C>> {
  if (!opts.url && !opts.bytes) {
    throw new Error("renderCircuit: provide either `url` or `bytes`");
  }
  const runtime = opts.bytes
    ? await CircRuntime.loadFromBytes(opts.bytes, opts.load)
    : await CircRuntime.loadFromUrl(opts.url!, opts.load);

  const view = new CircCanvas<C>(runtime, opts);
  return {
    runtime,
    view,
    canvas: view.canvas,
    destroy() {
      view.destroy();
      runtime.destroy();
    },
  };
}

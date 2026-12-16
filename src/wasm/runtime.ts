import {
  ComponentKind,
  decodeFullTopology,
  type BitValue,
  type FullComponent,
  type FullTopology,
  type Signal,
  signalOf,
  widthMask,
} from "./topology";

/** The `--sim` protocol's wording for an exhausted settle, reused verbatim so
 *  a host can show one message whichever face reported it. */
export const NO_SETTLE_MESSAGE = "settle work budget exceeded; reset required";

/**
 * A drive or memory mutation could not settle within the engine's work
 * budget. The runtime that threw this is finished: every value read from it
 * is a placeholder and every further mutation throws again, until the host
 * builds a fresh runtime from the same bytes.
 *
 * This is the typed form of the WASM trap the artifact raises. Without it a
 * settle failure is a bare `WebAssembly.RuntimeError` ("unreachable"),
 * indistinguishable from a genuine bug in the artifact.
 */
export class NoSettleError extends Error {
  constructor() {
    super(`E_NOSETTLE: ${NO_SETTLE_MESSAGE}`);
    this.name = "NoSettleError";
  }
}

/** `setPin` status: the id is out of range or is not an input pin. */
export const PIN_NOT_AN_INPUT = -1;
/** `setPin` status: the pin has a driver, so it is a sub-circuit's input pin. */
export const PIN_DRIVEN = -8;

/**
 * Thrown when the runtime refuses to drive a pin. A sub-circuit's input pin
 * names the signal that drives it; only a root input pin is the host's to
 * set. Nothing was driven and the circuit is unchanged.
 *
 * Only artifacts whose `setPin` returns a status can raise it. An older
 * artifact returns nothing and accepts the drive.
 */
export class PinRefusedError extends Error {
  constructor(
    readonly componentId: number,
    /** The runtime's status: `PIN_DRIVEN` or `PIN_NOT_AN_INPUT`. */
    readonly code: number
  ) {
    super(
      code === PIN_DRIVEN
        ? `E_PINDRIVEN: component ${componentId} is a sub-circuit's input pin; its driver sets it`
        : `E_NOTAPIN: component ${componentId} is not an input pin (status ${code})`
    );
    this.name = "PinRefusedError";
  }
}

/**
 * Exports of a per-circuit `.wasm` artifact emitted by `circ-compiler`
 * (see `templates/main.zig`). The host stages the topology blob into
 * linear memory via `topology_alloc` + memcpy, then calls `init()`. The
 * runtime parses it from there. Other lifecycle exports (`reset`,
 * `deinit`, …) are looked up best-effort — they may not exist yet.
 *
 * Two ABIs are supported, detected by which exports the module carries:
 *
 *  - **v2 (BitVecState)**, current compiler: `setPin(id, value, defined)` with
 *    the two halves crossing as i64 (`bigint` here), and paired
 *    `getOutputValue` / `getOutputDefined` getters.
 *  - **v1 (scalar)**, pre-2.0 artifacts: `setPin(id, state)` and a single
 *    `getOutputState(id)` returning a tri-state `0|1|2`. Width-1 only.
 *
 * Callers always use the width-aware `BitValue` surface; the v1 path adapts
 * to/from the scalar export transparently. The CIRF section version and the
 * runtime ABI are produced together, so they always agree.
 */
type RuntimeAbi = "v1" | "v2";

export interface RuntimeExports {
  memory: WebAssembly.Memory;
  /** Allocate `size` bytes in linear memory; returns a pointer the host
   * must write the topology blob to before calling `init()`. */
  topology_alloc: (size: number) => number;
  init: () => void;
  run: () => void;
  /** v2: (id, value:i64, defined:i64). v1: (id, state:i32). */
  /** Returns a status in current artifacts (0 driven, negative refused) and
   *  nothing in older ones. */
  setPin: (componentId: number, a?: number | bigint, b?: bigint) => number | void;
  // v2 ABI:
  getOutputValue?: (componentId: number) => bigint;
  getOutputDefined?: (componentId: number) => bigint;
  // v1 ABI:
  getOutputState?: (componentId: number) => number;
  // Topology v03 memory exports (rom/ram); absent on older artifacts. See
  // circ-compiler's DOCS/wasm-api.md for the status codes and the raw image
  // layout (`ceil(W/8)` little-endian bytes per word).
  getMemInfo?: (id: number) => number;
  memBuffer?: (id: number) => number;
  memLoad?: (id: number, len: number) => number;
  memStore?: (id: number) => number;
  memClear?: (id: number) => number;
  setMemWord?: (id: number, addr: number, value: bigint, defined: bigint) => number;
  getMemValue?: (id: number, addr: number) => bigint;
  getMemDefined?: (id: number, addr: number) => bigint;
  /**
   * Settle-budget status: `-1` before init, `0` usable, `1` the settle work
   * budget was exhausted. Absent on artifacts built before bounded settling,
   * so every call site must feature-detect. See circ-compiler's
   * DOCS/wasm-api.md.
   */
  getSimulationStatus?: () => number;
  /**
   * Bulk output read: `outputBuffer()` returns a pointer to one
   * `(value, defined)` pair of u64 per node, and `storeOutputs()` fills it
   * and returns the node count. Absent on older artifacts, so `snapshot()`
   * feature-detects and falls back to the paired getters.
   */
  outputBuffer?: () => number;
  storeOutputs?: () => number;
  // Optional / future:
  reset?: () => void;
  deinit?: () => void;
}

/** A memory's shape, as the runtime itself reports it. */
export interface MemInfo {
  kind: "rom" | "ram";
  /** W, the data width, 1..64. */
  width: number;
  /** A, the address width, 1..16. */
  addrWidth: number;
}

/** A declared memory the runtime confirms: its id, its source name, its shape. */
export interface Memory {
  id: number;
  name: string;
  info: MemInfo;
}

/**
 * What a memory mutator returns. `0` is success; the negative codes are the
 * runtime's own and are listed in circ-compiler's `DOCS/wasm-api.md`. One is
 * this module's: `MEM_ABSENT`, for an artifact built before memories existed,
 * which has no memory family to refuse with.
 */
export type MemStatus = number;
export const MEM_ABSENT: MemStatus = -100;

/** `(kind << 16) | (W << 8) | A`, or a negative for anything that is not a memory. */
function unpackMemInfo(packed: number): MemInfo | null {
  if (packed < 0) return null;
  const kind = (packed >> 16) & 0xff;
  const k = kind === ComponentKind.Rom ? "rom" : kind === ComponentKind.Ram ? "ram" : null;
  if (k === null) return null;
  return { kind: k, width: (packed >> 8) & 0xff, addrWidth: packed & 0xff };
}

export interface LoadOptions {
  /** Extra imports merged on top of the defaults (debug logging stubs). */
  imports?: WebAssembly.Imports;
  /** Skip the implicit init() after instantiation. */
  noAutoInit?: boolean;
  /**
   * After init, every root input pin is driven LOW and the circuit is
   * settled once. This boots the simulation into a defined state instead of
   * leaving every gate at `undefined`. A sub-circuit's own input pins are
   * left to their drivers. Set this to `true` to opt out and keep pins
   * floating.
   */
  noInitialPinDrive?: boolean;
}

function defaultImports(): WebAssembly.Imports {
  // The compiled artifact carries a static engine that may reference
  // log/state-change imports (`env.debugEnabled`, `env.onDebugLog`,
  // `env.onStateChange`) even though `runtime.zig` is pull-based. Stub
  // them so instantiation always succeeds; callers that want logs can
  // override via `opts.imports`.
  return {
    env: {
      debugEnabled: () => 0,
      onDebugLog: (_p: number, _l: number, _t: number) => {},
      onStateChange: () => {},
    },
  };
}

function mergeImports(
  base: WebAssembly.Imports,
  extra: WebAssembly.Imports | undefined
): WebAssembly.Imports {
  if (!extra) return base;
  const out: WebAssembly.Imports = { ...base };
  for (const [ns, nsObj] of Object.entries(extra)) {
    out[ns] = { ...(out[ns] ?? {}), ...nsObj };
  }
  return out;
}

/** The artifact's linear memory is little-endian; typed-array views are the
 *  host's. They agree everywhere a browser runs, and the bulk read is skipped
 *  where they do not. */
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

export class CircRuntime {
  private exports: RuntimeExports;
  /** Raw WASM module bytes — kept so we can re-extract the topology section. */
  private rawBytes: Uint8Array;
  private _topology: FullTopology;
  /** id → component, for width lookups when reading/driving by id. */
  private byId: Map<number, FullComponent>;
  /** Which export ABI this module exposes (detected at construction). */
  private abi: RuntimeAbi;
  /**
   * JS-side mirror of every `setPin` call. Kept so input-pin colors stay
   * correct even if the runtime returns undefined for a pin we've driven
   * (defensive — the current runtime echoes driven pins back).
   */
  private localPinStates = new Map<number, BitValue>();
  /**
   * The bulk snapshot's state: where the artifact's output buffer is, the
   * words last read from it, and the value built from them for each node. A
   * node whose words did not change keeps its `BitValue`, so a snapshot of a
   * circuit that barely moved allocates almost nothing. `null` until the
   * first snapshot; `false` when the artifact has no bulk export.
   */
  private bulk: { ptr: number; last: Uint32Array; values: (BitValue | undefined)[] } | false | null = null;

  constructor(
    instance: WebAssembly.Instance,
    rawBytes: Uint8Array,
    topology: FullTopology
  ) {
    this.exports = instance.exports as unknown as RuntimeExports;
    this.rawBytes = rawBytes;
    this._topology = topology;
    this.byId = new Map(topology.components.map((c) => [c.id, c]));
    this.abi =
      typeof this.exports.getOutputValue === "function" &&
      typeof this.exports.getOutputDefined === "function"
        ? "v2"
        : "v1";
  }

  /** Bit width of a component (1 if unknown). */
  private widthOf(componentId: number): number {
    return this.byId.get(componentId)?.width ?? 1;
  }

  static async loadFromUrl(url: string, opts: LoadOptions = {}): Promise<CircRuntime> {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`runtime: fetch ${url} failed: ${resp.status}`);
    const buf = new Uint8Array(await resp.arrayBuffer());
    return CircRuntime.loadFromBytes(buf, opts);
  }

  static async loadFromBytes(
    bytes: Uint8Array,
    opts: LoadOptions = {}
  ): Promise<CircRuntime> {
    const module = await WebAssembly.compile(bytes);
    const imports = mergeImports(defaultImports(), opts.imports);
    const instance = await WebAssembly.instantiate(module, imports);
    const exp = instance.exports as unknown as RuntimeExports;

    // The runtime parses a `circ.topology.v0.min` (CIRC) blob staged in
    // linear memory; we copy the artifact's own custom section into a
    // buffer obtained from `topology_alloc(size)` and then call `init()`.
    // The renderer continues to consume the richer `.v0.full` (CIRF)
    // section directly from the module bytes for names + origin chains.
    const minSections = WebAssembly.Module.customSections(module, "circ.topology.v0.min");
    if (minSections.length === 0) {
      throw new Error(
        "runtime: missing `circ.topology.v0.min` custom section — was this .wasm compiled with `circ-compiler`?"
      );
    }
    const minBytes = new Uint8Array(minSections[0]);

    if (typeof exp.topology_alloc !== "function") {
      throw new Error("runtime: `topology_alloc` export is missing — incompatible runtime");
    }
    const ptr = exp.topology_alloc(minBytes.length);
    if (!ptr) {
      throw new Error(`runtime: topology_alloc(${minBytes.length}) returned null`);
    }
    new Uint8Array(exp.memory.buffer).set(minBytes, ptr);

    if (!opts.noAutoInit) {
      try {
        exp.init();
      } catch (e) {
        throw new Error(`runtime: init() threw: ${(e as Error).message}`);
      }
    }

    const fullSections = WebAssembly.Module.customSections(module, "circ.topology.v0.full");
    if (fullSections.length === 0) {
      throw new Error(
        "runtime: missing `circ.topology.v0.full` custom section — needed for rendering"
      );
    }
    const topology = decodeFullTopology(new Uint8Array(fullSections[0]));
    const rt = new CircRuntime(instance, bytes, topology);

    // Boot every root input pin to LOW so downstream gates settle into
    // defined 0/1 states instead of `undefined` — otherwise the user has to
    // click every input once before the first interaction propagates. Root
    // pins only: a sub-circuit's input pin has a driver, and forcing it low
    // holds a value its driver never produced until that driver next changes.
    if (!opts.noAutoInit && !opts.noInitialPinDrive) {
      for (const c of topology.components) {
        if (c.kind === ComponentKind.InputPin && c.origin.length === 0) rt.setPinSignal(c.id, 0);
      }
      rt.run();
    }

    return rt;
  }

  get topology(): FullTopology {
    return this._topology;
  }

  /** Drain the event queue until the circuit settles.
   *  @throws {NoSettleError} if the circuit cannot settle within the budget. */
  run(): void {
    this.settling(() => this.exports.run());
  }

  /** Cold-start: every component's state returns to undefined. */
  reset(): void {
    this.exports.reset?.();
  }

  /**
   * Drive a root input pin with a full width-aware value. `value`/`defined`
   * are masked to the pin's width before crossing the boundary. Caller must
   * `run()` afterwards (or use `setValueAndRun`).
   *
   * @throws {PinRefusedError} if the runtime refuses the pin: it has a driver
   *   (a sub-circuit's input pin) or is not an input pin. Nothing is driven.
   */
  setValue(componentId: number, value: bigint, defined: bigint): void {
    const width = this.widthOf(componentId);
    const mask = widthMask(width);
    const v = value & mask;
    const d = defined & mask;
    const status = this.settling(() => {
      if (this.abi === "v2") {
        return this.exports.setPin(componentId, v, d);
      } else {
        // v1 scalar ABI: collapse to a tri-state (width-1 only).
        return this.exports.setPin(componentId, signalOf({ value: v, defined: d, width }));
      }
    });
    // An artifact that predates the status returns nothing, and drove the pin.
    if (typeof status === "number" && status < 0) throw new PinRefusedError(componentId, status);
    // Mirrored only after the boundary call returns. `setPin` settles the
    // circuit and traps when the settle budget is exhausted, so recording
    // first would leave a value the engine never accepted — and `readValue`
    // would then report that phantom as settled state.
    this.localPinStates.set(componentId, { value: v, defined: d, width });
  }

  /**
   * Drive an input pin from a single tri-state level, applied to every bit:
   * High → all-ones (fully defined), Low → all-zeros (fully defined),
   * Undefined → fully undefined. Convenient for click-to-toggle UIs.
   */
  setPinSignal(componentId: number, state: Signal): void {
    const mask = widthMask(this.widthOf(componentId));
    if (state === 2) this.setValue(componentId, 0n, 0n);
    else this.setValue(componentId, state === 1 ? mask : 0n, mask);
  }

  /**
   * Read the current settled value of a component as a width-aware
   * `BitValue`. Pairs the two boundary getters with the component's width.
   * Falls back to the JS-mirrored input-pin value if the runtime reports a
   * driven pin as fully undefined (defensive). The fallback is suppressed
   * once the settle budget is exhausted: a failed runtime masks every read
   * as undefined on purpose, and substituting the last driven value there
   * would paint a pin as settled while the rest of the circuit reads
   * undefined.
   */
  readValue(componentId: number): BitValue {
    const width = this.widthOf(componentId);
    const mask = widthMask(width);
    let bv: BitValue;
    if (this.abi === "v2") {
      const value = BigInt.asUintN(64, this.exports.getOutputValue!(componentId));
      const defined = BigInt.asUintN(64, this.exports.getOutputDefined!(componentId));
      bv = { value: value & mask, defined: defined & mask, width };
    } else {
      // v1 scalar ABI: 0/1 → defined bit, 2 → undefined (width-1).
      const s = this.exports.getOutputState!(componentId);
      bv = s === 2 ? { value: 0n, defined: 0n, width } : { value: BigInt(s & 1), defined: 1n, width };
    }
    if (bv.defined === 0n && !this.settleFailed()) {
      const fallback = this.localPinStates.get(componentId);
      if (fallback) return fallback;
    }
    return bv;
  }

  /**
   * The runtime's settle-budget status: `-1` before init, `0` usable, `1` the
   * settle work budget was exhausted and this runtime is finished — every
   * value read from it is a placeholder, and further drives trap.
   *
   * Artifacts built before bounded settling carry no status export and are
   * reported `0`: their behaviour is unknown, not known-failed.
   */
  simulationStatus(): number {
    return this.exports.getSimulationStatus?.() ?? 0;
  }

  /** Whether the runtime exhausted its settle work budget. */
  private settleFailed(): boolean {
    return this.simulationStatus() === 1;
  }

  /**
   * Run one boundary call that may exhaust the settle budget, reporting that
   * exhaustion as a `NoSettleError` instead of a bare WASM trap.
   *
   * Checked on both sides: before, because a runtime that already failed
   * refuses every mutation and would otherwise trap again with no context;
   * after, because the trap itself carries nothing identifying, and the
   * status export is the only way to tell it from an unrelated one. Anything
   * the status does not claim is rethrown untouched.
   */
  private settling<T>(call: () => T): T {
    if (this.settleFailed()) throw new NoSettleError();
    try {
      return call();
    } catch (error) {
      if (this.settleFailed()) throw new NoSettleError();
      throw error;
    }
  }

  /** Collapsed single-bit view of a component's value (for coloring). */
  getOutputState(componentId: number): Signal {
    return signalOf(this.readValue(componentId));
  }

  /** Drive an input pin (tri-state) and immediately settle. */
  setPinAndRun(componentId: number, state: Signal): void {
    this.setPinSignal(componentId, state);
    this.run();
  }

  /** Drive an input pin (full value) and immediately settle. */
  setValueAndRun(componentId: number, value: bigint, defined: bigint): void {
    this.setValue(componentId, value, defined);
    this.run();
  }

  /**
   * Read the settled value for every component in the topology, including
   * non-pin nodes — the renderer uses this to color wires and label buses.
   */
  snapshot(): Map<number, BitValue> {
    const out = new Map<number, BitValue>();
    const words = this.storeOutputs();
    if (words === null) {
      for (const c of this._topology.components) {
        out.set(c.id, this.readValue(c.id));
      }
      return out;
    }
    const { last, values } = this.bulk as Exclude<typeof this.bulk, false | null>;
    const nodes = words.length >> 2;
    // Asked at most once: the status cannot change while this loop runs.
    let failed: boolean | null = null;
    let wide: BigUint64Array | null = null;
    for (const c of this._topology.components) {
      const id = c.id;
      if (id < 0 || id >= nodes) {
        out.set(id, this.readValue(id));
        continue;
      }
      const w = id << 2;
      let bv = values[id];
      if (
        bv === undefined ||
        words[w] !== last[w] || words[w + 1] !== last[w + 1] ||
        words[w + 2] !== last[w + 2] || words[w + 3] !== last[w + 3]
      ) {
        wide ??= new BigUint64Array(words.buffer, words.byteOffset, nodes * 2);
        const width = this.widthOf(id);
        const mask = widthMask(width);
        bv = { value: wide[id << 1] & mask, defined: wide[(id << 1) + 1] & mask, width };
        values[id] = bv;
        last[w] = words[w]; last[w + 1] = words[w + 1];
        last[w + 2] = words[w + 2]; last[w + 3] = words[w + 3];
      }
      // The same fallback `readValue` applies, for the same reason.
      if (bv.defined === 0n && !(failed ??= this.settleFailed())) {
        out.set(id, this.localPinStates.get(id) ?? bv);
      } else {
        out.set(id, bv);
      }
    }
    return out;
  }

  /**
   * Have the artifact write every node's output into its bulk buffer, and
   * return a view of it as u32 words (four per node: value low, value high,
   * defined low, defined high). `null` when the artifact has no bulk export,
   * the call fails, or the host is big-endian; the caller then reads node by
   * node. The view is taken after the call, since an allocation inside the
   * artifact may have replaced `memory.buffer`.
   */
  private storeOutputs(): Uint32Array | null {
    if (this.bulk === false) return null;
    const { outputBuffer, storeOutputs, memory } = this.exports;
    if (this.bulk === null) {
      const ptr =
        LITTLE_ENDIAN && typeof outputBuffer === "function" && typeof storeOutputs === "function"
          ? outputBuffer()
          : -1;
      if (ptr <= 0 || ptr % 8 !== 0) {
        this.bulk = false;
        return null;
      }
      this.bulk = { ptr, last: new Uint32Array(0), values: [] };
    }
    const nodes = storeOutputs!();
    if (nodes < 0) return null;
    if (this.bulk.last.length !== nodes * 4) {
      this.bulk.last = new Uint32Array(nodes * 4);
      this.bulk.values = new Array(nodes);
    }
    return new Uint32Array(memory.buffer, this.bulk.ptr, nodes * 4);
  }

  /** Collapsed single-bit snapshot, for callers that only need tri-state. */
  signalSnapshot(): Map<number, Signal> {
    const out = new Map<number, Signal>();
    for (const c of this._topology.components) {
      out.set(c.id, signalOf(this.readValue(c.id)));
    }
    return out;
  }

  destroy(): void {
    try {
      this.exports.deinit?.();
    } catch {
      // ignore — the module may already be torn down
    }
  }

  // ---- memories ---------------------------------------------------------------
  //
  // A rom or ram carries its SHAPE in the artifact and nothing else: contents
  // are runtime state the host loads and reads back. The eight exports below
  // are the whole of that surface, typed here so a host never has to cast
  // through `raw` and re-derive the packed info word or the staging-buffer
  // dance itself. `memBuffer` may grow linear memory, so every byte view is
  // taken AFTER it and never held across it.

  /** Whether this artifact carries the memory family at all. */
  get hasMemory(): boolean {
    const e = this.exports;
    return (
      typeof e.getMemInfo === "function" &&
      typeof e.memBuffer === "function" &&
      typeof e.memLoad === "function" &&
      typeof e.getMemValue === "function" &&
      typeof e.getMemDefined === "function"
    );
  }

  /** A memory's shape from the runtime's own answer, or null for anything
   *  that is not a memory — including every id on an artifact without them. */
  memInfo(id: number): MemInfo | null {
    if (!this.exports.getMemInfo) return null;
    return unpackMemInfo(this.exports.getMemInfo(id));
  }

  /**
   * Every memory this circuit declares, by name, confirmed by the runtime.
   *
   * Top-level components only: a box with a non-empty `origin` came from
   * inside a macro, and its name is not one the reader wrote or can address.
   * A component the topology calls a memory but the runtime does not is a
   * disagreement, and it is skipped rather than guessed at. First wins on a
   * duplicate name, which is already a broken circuit.
   */
  memories(): Memory[] {
    const out: Memory[] = [];
    if (!this.hasMemory) return out;
    const seen = new Set<string>();
    for (const c of this._topology.components) {
      if (c.kind !== ComponentKind.Rom && c.kind !== ComponentKind.Ram) continue;
      if ((c.origin?.length ?? 0) !== 0 || !c.name || seen.has(c.name)) continue;
      const info = this.memInfo(c.id);
      if (!info) continue;
      const declared = c.kind === ComponentKind.Rom ? "rom" : "ram";
      if (info.kind !== declared) continue;
      seen.add(c.name);
      out.push({ id: c.id, name: c.name, info });
    }
    return out;
  }

  /** One cell, `(value, defined)` masked to the memory's width. A cell of a
   *  non-memory, or of an artifact without memories, reads as unknown. */
  readMemWord(id: number, addr: number): BitValue {
    const info = this.memInfo(id);
    if (!info || !this.exports.getMemValue || !this.exports.getMemDefined) {
      return { value: 0n, defined: 0n, width: info?.width ?? 1 };
    }
    const mask = widthMask(info.width);
    const value = BigInt.asUintN(64, this.exports.getMemValue(id, addr)) & mask;
    const defined = BigInt.asUintN(64, this.exports.getMemDefined(id, addr)) & mask;
    return { value: value & defined, defined, width: info.width };
  }

  /**
   * Write one cell. `defined` of zero makes it unknown again. Masked to the
   * width; the memory's own `out` follows at once, no `run()` needed.
   *
   * `MEM_ABSENT` means the artifact has no memory family at all. An id that
   * is not a memory on an artifact that has one is refused by the runtime in
   * its own code, so the two cases stay distinguishable.
   */
  writeMemWord(id: number, addr: number, value: bigint, defined: bigint): MemStatus {
    if (!this.hasMemory || !this.exports.setMemWord) return MEM_ABSENT;
    const info = this.memInfo(id);
    const mask = info ? widthMask(info.width) : widthMask(64);
    return this.settling(() =>
      this.exports.setMemWord!(id, addr, value & mask, defined & mask)
    );
  }

  /**
   * Replace a memory's whole contents from a raw image: `ceil(W/8)` bytes per
   * word, little-endian, at most `2^A` words. A shorter image leaves the rest
   * unknown; an empty one clears. The runtime validates the image and returns
   * its own code on refusal.
   */
  loadMemImage(id: number, bytes: Uint8Array): MemStatus {
    const e = this.exports;
    if (!this.hasMemory || !e.memBuffer || !e.memLoad) return MEM_ABSENT;
    if (bytes.length === 0) return this.clearMem(id);
    const ptr = e.memBuffer(id);
    if (ptr < 0) return ptr;
    // The view is taken here, after memBuffer, which may have grown memory;
    // one taken earlier would be detached and the copy would land nowhere.
    new Uint8Array(e.memory.buffer).set(bytes, ptr);
    return this.settling(() => e.memLoad!(id, bytes.length));
  }

  /** The memory's contents as an image in the same layout `loadMemImage`
   *  takes, with `value & defined` per word — an unknown word stores as
   *  zero, since the format cannot say otherwise. Null on refusal. */
  storeMemImage(id: number): Uint8Array | null {
    const e = this.exports;
    if (!this.hasMemory || !e.memBuffer || !e.memStore) return null;
    const n = e.memStore(id);
    if (n < 0) return null;
    const ptr = e.memBuffer(id);
    if (ptr < 0) return null;
    return new Uint8Array(e.memory.buffer, ptr, n).slice();
  }

  /** Every word becomes unknown. */
  clearMem(id: number): MemStatus {
    if (!this.hasMemory || !this.exports.memClear) return MEM_ABSENT;
    return this.settling(() => this.exports.memClear!(id));
  }

  /** Escape hatch for callers that need direct access to the WASM exports. */
  get raw(): RuntimeExports {
    return this.exports;
  }
}

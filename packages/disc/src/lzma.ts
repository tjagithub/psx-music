import {LZMA_WASM} from "./lzma-wasm";

// The decoder is lzma.c as WebAssembly: in Chromium, JavaScript took over three times as long.
interface Decoder {
  memory: WebAssembly.Memory;
  heap(): number;
  decode(src: number, n: number, out: number, size: number): number;
}
const PAGE = 65536;

let loading: Promise<Decoder> | undefined;
/** Loads the decoder. A failure here is the program's fault, not the data's. */
export const lzmaReady = (): Promise<Decoder> => (loading ??= load());

async function load(): Promise<Decoder> {
  const bytes = Uint8Array.from(atob(LZMA_WASM), (c) => c.charCodeAt(0));
  const {instance} = await WebAssembly.instantiate(bytes);
  return instance.exports as unknown as Decoder;
}

/** Fills `out` from a raw LZMA stream with the SDK's default lc 3, lp 0 and pb 2. */
export async function lzmaDecode(src: Uint8Array, out: Uint8Array): Promise<void> {
  const d = await lzmaReady();
  const from = d.heap();
  const to = from + src.length;
  const short = to + out.length - d.memory.buffer.byteLength;
  if (short > 0) d.memory.grow(Math.ceil(short / PAGE));
  const mem = new Uint8Array(d.memory.buffer);
  mem.set(src, from);
  if (d.decode(from, src.length, to, out.length))
    throw new Error("lzma: distance before the start");
  out.set(mem.subarray(to, to + out.length));
}

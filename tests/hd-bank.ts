// Makes Sony HD banks and the byte helpers their tests share.
export const text = (s: string) => new TextEncoder().encode(s);
export const words = (...v: number[]) => new Uint8Array(new Uint32Array(v).buffer);
export const half = (v: number) => [v & 0xff, v >> 8];
export const join = (...parts: ArrayLike<number>[]) =>
  Uint8Array.from(parts.flatMap((p) => Array.from(p)));
export const padded = (d: Uint8Array, unit: number) =>
  join(d, new Uint8Array(Math.ceil(d.length / unit) * unit - d.length));

/** A chunk of an HD header with one entry. */
const chunk = (type: string, ...body: ArrayLike<number>[]) => {
  const d = join(...body);
  return padded(join(text("IECS" + type), words(20 + d.length, 0, 20), d), 4);
};

/** A bank whose program 0 plays one sample at 24000 Hz, base note 60, on the given core. */
export function bank(core: 0 | 1, body: Uint8Array): Uint8Array {
  const program = [...words(36), 1, 20, 127, 64, 0, 0, ...new Uint8Array(26)];
  const split = [
    0,
    0,
    12,
    0,
    96,
    0,
    ...half(256),
    ...half(128),
    ...new Uint8Array(6),
    127,
    64,
    0,
    0,
  ];
  const sample = new Uint8Array(42);
  sample.set([0, 0, 0, 0, 127, 0], 0);
  sample.set([60, 0, 64, 0, 9, 100, 0, ...half(0x80ff), ...half(0x5fc0)], 11);
  sample[41] = core ? 0x2f : 0x1f;
  const chunks = [
    chunk("gorP", program, split),
    chunk("teSS", [0, 0, 127, 1, 0, 0]),
    chunk("lpmS", sample),
    chunk("igaV", words(0), half(24000), [0, 0]),
  ];
  const at = [0x40];
  for (const c of chunks) at.push(at.at(-1)! + c.length);
  const head = join(
    text("IECSsreV"),
    words(16, 0x20000),
    text("IECSdaeH"),
    words(0x30, at[4], body.length, ...at.slice(0, 4)),
  );
  return join(padded(head, 0x40), ...chunks, body);
}

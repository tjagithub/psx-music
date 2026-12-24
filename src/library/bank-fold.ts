// Finds banks that another bank of the same disc can stand in for.
import type {BankEntry} from "./library";

type Sounding = Pick<BankEntry, "mvol" | "programs" | "vagOffsets" | "vagSizes" | "vb" | "lfo">;

function fnv(d: Uint8Array): string {
  let h = 0x811c9dc5;
  for (const x of d) h = Math.imul(h ^ x, 0x1000193);
  return (h >>> 0).toString(36) + ":" + d.length;
}

const cache = new WeakMap<Sounding, Set<string>>();

/** One key per program, equal in two banks when the program plays the same in both. */
export function soundKeys(b: Sounding): Set<string> {
  let keys = cache.get(b);
  if (keys) return keys;
  const samples = b.vagOffsets.map((o, i) => fnv(b.vb.subarray(o, o + (b.vagSizes[i] ?? 0))));
  keys = new Set();
  for (const p of b.programs) {
    if (!p) continue;
    // Sample numbers and loop addresses depend on where the bank put the sample.
    const tones = p.tones.map((t) => ({
      ...t,
      prog: 0,
      vag: samples[t.vag] ?? "",
      loop: t.loop === undefined ? null : t.loop - (b.vagOffsets[t.vag] ?? 0),
      lfo: t.lfo === undefined ? null : Array.from(b.lfo?.[t.lfo] ?? []),
    }));
    keys.add(JSON.stringify([b.mvol, {...p, tones}]));
  }
  cache.set(b, keys);
  return keys;
}

/** Host id → the same disc's banks it has every program of; of equal banks the first hosts. */
export function foldBanks(banks: BankEntry[]): Map<number, BankEntry[]> {
  const out = new Map<number, BankEntry[]>();
  const hosts: BankEntry[] = [];
  for (const b of [...banks].sort((x, y) => soundKeys(y).size - soundKeys(x).size)) {
    const keys = [...soundKeys(b)];
    const host =
      keys.length > 0
        ? hosts.find((h) => h.origin === b.origin && keys.every((k) => soundKeys(h).has(k)))
        : undefined;
    if (host) out.get(host.id)?.push(b);
    else {
      hosts.push(b);
      out.set(b.id, []);
    }
  }
  return out;
}

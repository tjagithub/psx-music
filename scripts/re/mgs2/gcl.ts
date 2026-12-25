// Prints a compiled MGS2 stage script (GCL) as text. Layout: docs/konami-mgs2.md.
// usage: bun gcl.ts FILE@HEXOFFSET...  or  bun gcl.ts --check FILE@HEXOFFSET... for counts only.
import {spawnSync} from "node:child_process";

const WORDS = `chara trap mesg if print load return command vox talk foreach menu delay varsave demo light raiden
スネーク ライデン オタコン 大佐 ローズ プリスキン ピーター エマ オルガ ミスターＸ エイムズ 大統領 いる 入る ？ ＊ * ?
サウンドマネージャー ＢＧＭマネージャー`;
const euc = (s: string) =>
  spawnSync("iconv", ["-f", "UTF-8", "-t", "EUC-JP"], {input: s}).stdout as Uint8Array;
const hash = (b: Uint8Array) => b.reduce((h, c) => (((h << 5) | (h >>> 19)) + c) & 0xffffff, 0);
const NAMES = new Map(WORDS.split(/\s+/).map((w) => [hash(euc(w)), w]));
const text = new TextDecoder("euc-jp");
const hex = (n: number, w = 6) => n.toString(16).padStart(w, "0");
/** Learns names from a script's own strings (raw EUC-JP): the whole string and each word in it. */
const learn = (b: Uint8Array) => {
  const s = String.fromCharCode(...b);
  const words = s.match(
    /[A-Za-z_]\w+|(?:\xa5[\xa1-\xfe]|\xa1\xbc)+|(?:[\xb0-\xf4][\xa1-\xfe])+|[\xa1-\xfe]{2}/g,
  );
  for (const w of [s, ...(words ?? [])]) {
    const raw = Uint8Array.from(w, (c) => c.charCodeAt(0));
    if (raw.length > 1 && !NAMES.has(hash(raw))) NAMES.set(hash(raw), text.decode(raw));
  }
};
const name = (h: number) => NAMES.get(h) ?? "#" + hex(h);
/** Operators by low bits; only ==, != and = are confirmed by use, the rest follow MGS1's order. */
const OPS = "end neg ! ~ + - * / % << >> == != < <= > >= | & ^ || && =".split(" ");

class Bad extends Error {}

/** The text of a value, and where the next one starts. */
type Read = [text: string, next: number];

const byte = (r: Reader, p: number): Read => [String(r.u(p + 1, 1)), p + 2];
/** Values that hold no others, by tag. */
const SCALARS: Record<number, (r: Reader, p: number) => Read> = {
  1: (r, p) => [String((r.u(p + 1, 2) << 16) >> 16), p + 3],
  2: byte,
  3: byte,
  4: byte,
  6: (r, p) => [name(r.u(p + 1, 3)), p + 4],
  7: (r, p) => r.string(p),
  8: (r, p) => ["&" + name(r.u(p + 1, 3)), p + 4],
  9: (r, p) => {
    const v = r.u(p + 1, 4) | 0;
    return [Math.abs(v) < 1 << 20 ? String(v) : "0x" + hex(v >>> 0, 8), p + 5];
  },
  10: (r, p) => ["clip:" + r.u(p + 1, 4), p + 5],
  13: (r, p) => ["text:" + hex(r.u(p + 1, 4), 8), p + 5],
  14: (r, p) => ["line:" + r.u(p + 1, 2), p + 3],
  0x4f: (r, p) => ["$arg" + (15 + r.u(p + 1, 1)), p + 2],
};

/** Runs operator t on the stack. A unary one (1 to 3) drops the 0 below its value. */
function apply(t: number, s: string[]): void {
  const op = OPS[t & 31];
  if (!op) throw new Bad("operator " + hex(t, 2));
  const b = s.pop();
  const a = s.pop();
  if (a === undefined || b === undefined) throw new Bad("operator " + op + " lacks a value");
  s.push((t & 31) > 3 ? "(" + a + " " + op + " " + b + ")" : op + b);
}

class Reader {
  constructor(readonly d: Uint8Array) {}
  u = (p: number, n: number) => {
    if (p + n > this.d.length) throw new Bad("past the end at " + hex(p));
    let v = 0;
    for (let i = n - 1; i >= 0; i--) v = v * 256 + this.d[p + i]!;
    return v;
  };

  /** A length in the low half byte: D has it in the next byte, E in the next two, F in four. */
  span(p: number): [from: number, to: number] {
    const n = this.d[p]! & 15;
    const wide = n < 13 ? 0 : 1 << (n - 13);
    const from = p + 1 + wide;
    const to = from + (wide ? this.u(p + 1, wide) : n);
    if (to > this.d.length) throw new Bad("length past the end at " + hex(p));
    return [from, to];
  }

  string(p: number): Read {
    const to = p + 2 + this.u(p + 1, 1);
    if (this.u(to - 1, 1)) throw new Bad("string without its 0 at " + hex(p));
    const raw = this.d.subarray(p + 2, to - 1);
    learn(raw);
    return [JSON.stringify(text.decode(raw)), to];
  }

  variable = (p: number) => "$" + hex(this.d[p]! & 15, 1) + ":" + hex(this.u(p + 1, 3));

  element(p: number, pad: string): Read {
    const [size, a] = this.value(p + 4, pad);
    const [index, b] = this.value(a, pad);
    return [this.variable(p) + "[" + index + "/" + size + "]", b];
  }

  value(p: number, pad: string): Read {
    const t = this.u(p, 1);
    if (t >= 0xc0) return [String(t - 0xc1), p + 1];
    const scalar = SCALARS[t];
    if (scalar) return scalar(this, p);
    const kind = t >> 4;
    if (kind === 1) return [this.variable(p), p + 4];
    if (kind === 2) return this.element(p, pad);
    if (kind === 3) return this.expr(p, pad);
    if (kind === 4) return ["$arg" + (t & 15), p + 1];
    if (kind === 8) return this.block(p, pad);
    throw new Bad("value tag " + hex(t, 2));
  }

  /** Reverse Polish, ended by A0. A unary operator (1 to 3) has a 0 as its first value. */
  expr(p: number, pad: string): Read {
    const [from, to] = this.span(p);
    const s: string[] = [];
    for (let q = from; q < to;) {
      const t = this.d[q]!;
      if (t < 0xa0 || t >= 0xc0) {
        const [v, next] = this.value(q, pad);
        s.push(v);
        q = next;
        continue;
      }
      q++;
      if (t === 0xa0) {
        if (q !== to || s.length !== 1) throw new Bad("expression leaves " + s.length);
        return [s[0]!, to];
      }
      apply(t, s);
    }
    throw new Bad("expression without A0");
  }

  block(p: number, pad: string): Read {
    const [from, to] = this.span(p);
    const inner = pad + "  ";
    let out = "";
    for (let q = from; q < to;) {
      if (this.d[q] === 0 && q === to - 1) break;
      const [s, next] = this.statement(q, inner);
      if (next > to) throw new Bad("statement past its block");
      out += inner + s + "\n";
      q = next;
    }
    return ["{\n" + out + pad + "}", to];
  }

  /** Values from q until `to` or past it, each after a space. */
  values(q: number, to: number, pad: string): Read {
    let out = "";
    while (q < to) {
      const [v, next] = this.value(q, pad);
      out += " " + v;
      q = next;
    }
    return [out, q];
  }

  call(from: number, to: number, pad: string): Read {
    let out = "call " + name(this.u(from, 3));
    for (let q = from + 3; q < to;) {
      if (this.d[q] === 0 && q === to - 1) break;
      const [v, next] = this.value(q, pad);
      out += " " + v;
      q = next;
    }
    return [out, to];
  }

  option(p: number, pad: string): Read {
    if (this.d[p]! >> 4 !== 5) throw new Bad("option tag " + hex(this.d[p]!, 2));
    const [from, to] = this.span(p);
    const [out, end] = this.values(from + 1, to, pad);
    if (end !== to) throw new Bad("option runs over");
    return [" -" + String.fromCharCode(this.d[from]!) + out, to];
  }

  command(from: number, to: number, pad: string): Read {
    let q = from + 3;
    const title = name(this.u(from, 3));
    const wide = this.d[q]! & 0x80;
    const size = wide ? ((this.d[q]! & 0x7f) << 8) | this.u(q + 1, 1) : this.d[q]!;
    q += wide ? 2 : 1;
    const [values, options] = this.values(q, q + size, pad);
    if (options !== q + size) throw new Bad("values miss the options");
    let out = title + values;
    for (q = options; q < to - 1;) {
      const [s, next] = this.option(q, pad);
      out += s;
      q = next;
    }
    if (q !== to - 1 || this.d[q]) throw new Bad("command without its 0");
    return [out, to];
  }

  statement(p: number, pad: string): Read {
    const kind = this.d[p]! >> 4;
    if (kind === 3) return this.expr(p, pad);
    if (kind !== 6 && kind !== 7) throw new Bad("statement tag " + hex(this.d[p]!, 2));
    const [from, to] = this.span(p);
    return kind === 7 ? this.call(from, to, pad) : this.command(from, to, pad);
  }
}

const args = process.argv.slice(2);
const check = args[0] === "--check";
const errors = new Map<string, number>();
let good = 0;
let all = 0;
for (const arg of args.slice(check ? 1 : 0)) {
  const [file, offset] = arg.split("@");
  if (!check) console.log("// " + arg);
  const d = new Uint8Array(await Bun.file(file!).arrayBuffer()).subarray(parseInt(offset!, 16));
  const r = new Reader(d);
  const procs: [number, number][] = [];
  let p = 4;
  for (; r.u(p, 4); p += 8) procs.push([r.u(p, 4), r.u(p + 4, 4)]);
  // The text section, the size of the procedures, the procedures, then the main block and its size.
  const code = p + 8 + r.u(p + 8, 4) + 4;
  const blocks = procs.map(([h, o]) => ["proc " + name(h), code + o] as const);
  blocks.push(["main", code + r.u(code - 4, 4) + 4]);
  // A first pass for the names, since a string can come after the hash that it names.
  if (!check) for (const [, at] of blocks) r.block(at, "");
  for (const [title, at] of blocks) {
    all++;
    try {
      const [s] = r.block(at, "");
      good++;
      if (!check) console.log(title + " " + s + "\n");
    } catch (e) {
      if (!(e instanceof Bad)) throw e;
      errors.set(e.message, (errors.get(e.message) ?? 0) + 1);
      if (!check) console.log(title + " // " + e.message + " at " + hex(at) + "\n");
    }
  }
}
console.error("procedures", all, "read", good);
for (const [m, n] of [...errors].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.error(n, m);

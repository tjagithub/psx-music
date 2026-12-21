// Compares docs/formats/*.ksy with our MGS parser: bun ksy-check.ts JS DATA. JS holds the compiled
// structs (with kaitai-struct installed beside them), DATA the files extract.ts wrote.
import {parseClipHead, parseRadio} from "@psx/formats/mgs";

const [js, data] = process.argv.slice(2);
const load = async (name: string) => (await import(`${js}/${name}.js`)).default[name];
const KaitaiStream = (await import(`${js}/../node_modules/kaitai-struct/KaitaiStream.js`)).default;
const read = async (file: string) =>
  new Uint8Array(await Bun.file(`${data}/${file}`).arrayBuffer());

const chunksLength = (clip: any): number =>
  clip.chunks.reduce((n: number, c: any) => n + c.lenChunk, 0) + clip.padding.length;

/** Clips whose audio header, audio size or subtitle line count differ. */
async function checkStream(file: string) {
  const bytes = await read(file);
  const Stream = await load("MgsVox");
  const {clips} = new Stream(new KaitaiStream(bytes));
  const off = {header: 0, audioSize: 0, lineCount: 0, linesMissing: 0};
  let at = 0;
  for (const clip of clips) {
    const head = parseClipHead(bytes.subarray(at, at + 8192));
    const audio = clip.chunks.find((c: any) => c.type === 2)?.body;
    const size = clip.chunks
      .filter((c: any) => c.type === 1)
      .reduce((n: number, c: any) => n + c.lenChunk - 4, 0);
    const lines = clip.chunks
      .filter((c: any) => c.type === 3)
      .flatMap((c: any) => c.body.entries.filter((e: any) => e.text[0]));
    if (head?.audioBytes !== audio?.audioBytes || head?.channels !== audio?.channels) off.header++;
    if (size !== audio?.audioBytes) off.audioSize++;
    const missing = lines.length - (head?.lines.length ?? 0);
    if (missing) off.lineCount++;
    off.linesMissing += missing;
    at += chunksLength(clip);
  }
  console.log(file, "clips", clips.length, "bytes", at, "of", bytes.length, "differ", off);
}

/** The scripts a call runs inside: its if, else and random arms. */
function inner(c: any): any[] {
  const marked = (list: any[]) => list.filter((x) => x.marker).map((x) => x.script);
  if (c.type === 0x02) return [c.body.script];
  if (c.type === 0x10) return [c.body.then, ...marked(c.body.arms)];
  return c.type === 0x30 ? marked(c.body.choices) : [];
}

/** Clip offsets a block can play, through its if, else and random arms. */
function sectors(block: any, out = new Set<number>()): Set<number> {
  for (const c of block.body.items) {
    if (!c.marker) continue;
    if (c.type === 0x02) out.add(c.body.clipSector);
    for (const script of inner(c)) sectors(script, out);
  }
  return out;
}

async function checkRadio() {
  const bytes = await read("RADIO.DAT");
  const Radio = await load("MgsRadio");
  const stream = new KaitaiStream(bytes);
  // calls are not quite contiguous, so find each header the way the scan does
  const starts = (p: number) => {
    const freq = (bytes[p] << 8) | bytes[p + 1];
    return freq >= 14000 && freq <= 14299 && bytes[p + 8] === 0x80 && bytes[p + 11] === 0xff;
  };
  const theirs: Set<number>[] = [];
  let skipped = 0;
  while (stream.pos < bytes.length) {
    let next = stream.pos;
    while (next < bytes.length && !starts(next)) next++;
    skipped += next - stream.pos;
    if (next >= bytes.length) break;
    stream.seek(next);
    theirs.push(sectors(new Radio.Call(stream, null, null).script));
  }
  const ours = parseRadio(bytes);
  console.log("RADIO.DAT calls", theirs.length, "ours", ours.length, "bytes skipped", skipped);
  const only = ours.flatMap((c, i) => c.clips.filter((s) => !theirs[i]?.has(s)));
  console.log("clip offsets only the parser finds", [...new Set(only)], "times", only.length);
}

await checkStream("VOX.DAT");
await checkStream("DEMO.DAT");
await checkRadio();

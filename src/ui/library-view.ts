import type { BankEntry, Library, Named, SongEntry, TrackEntry } from '../library/library';
import { fmtBytes, fmtTime, h } from './dom';

const copiesNote = (c: string[]): string =>
  c.length ? 'Identical copies merged here (' + c.length + '): ' + c.slice(0, 4).join(', ') + (c.length > 4 ? ', …' : '') : '';

export type Pick = { kind: 'song' | 'bank' | 'vag' | 'track'; id: number };

type Entry = Named & { id: number; part?: { set: string; name: string } };

/** Sidebar: sources, then songs, banks and samples grouped by disc → file/folder. */
export class LibraryView {
  readonly el = h('aside', { class: 'library' });
  private filter = '';
  /** The filter as typed, for naming an album export. */
  query = '';
  private list = h('div', { class: 'lib-lists' });
  private closed = new Set<string>();
  private touched = new Set<string>();
  selected: Pick | null = null;
  playing = -1;
  onPick: (p: Pick) => void = () => {};

  constructor(private lib: Library) {
    const search = h('input', {
      type: 'search',
      placeholder: 'Filter…',
      class: 'lib-filter',
      oninput: () => {
        this.query = search.value;
        this.filter = search.value.toLowerCase();
        this.render();
      },
    });
    this.el.append(search, this.list);
  }

  private item(p: Pick, title: string, meta: string, tip: string, sub?: HTMLElement): HTMLElement {
    const sel = this.selected?.kind === p.kind && this.selected.id === p.id;
    const cls = 'lib-item' + (sel ? ' sel' : '') + ((p.kind === 'song' || p.kind === 'track') && p.id === this.playing ? ' playing' : '');
    return h(
      'button',
      { class: cls, title: tip, onclick: () => this.onPick(p) },
      h('span', { class: 'lib-row' }, h('span', { class: 'lib-name' }, title), h('span', { class: 'lib-meta' }, meta)),
      sub ?? '',
    );
  }

  private fold(key: string, cls: string, title: string, count: number, body: HTMLElement[], open = true): HTMLElement {
    const isOpen = this.touched.has(key) ? !this.closed.has(key) : open;
    // Only clicks count: <details> also fires 'toggle' when it is created open.
    const sum = h('summary', { title }, title, h('span', { class: 'count' }, count));
    const d = h('details', { class: cls, open: isOpen }, sum, ...body);
    sum.addEventListener('click', () => {
      this.touched.add(key);
      if (d.open) this.closed.add(key);
      else this.closed.delete(key);
    });
    return d;
  }

  /** Rows of one group. A set nests under its first entry when that entry is the set's song, else in a closed fold. */
  private rows<T extends Entry>(key: string, list: T[], row: (x: T, under?: T) => HTMLElement): HTMLElement[] {
    const out: HTMLElement[] = [];
    for (let i = 0; i < list.length; ) {
      const p = list[i].part;
      let j = i + 1;
      while (p && j < list.length && list[j].part?.set === p.set) j++;
      const set = list.slice(i, j);
      if (!p || set.length === 1) out.push(row(list[i]));
      else if (p.name === p.set) out.push(row(list[i]), h('div', { class: 'lib-parts' }, ...set.slice(1).map((x) => row(x, list[i]))));
      else out.push(this.fold(key + '/' + p.set, 'set', p.set, set.length, set.map((x) => row(x, x)), false));
      i = j;
    }
    return out;
  }

  /** Nests entries by shelf (only when there are several) and then by group. */
  private grouped<T extends Entry>(kind: string, items: T[], row: (x: T, under?: T) => HTMLElement): HTMLElement[] {
    const shelves = new Map<string, Map<string, T[]>>();
    for (const it of items) {
      const g = shelves.get(it.shelf) ?? new Map<string, T[]>();
      shelves.set(it.shelf, g);
      g.set(it.group, [...(g.get(it.group) ?? []), it]);
    }
    const many = shelves.size > 1;
    const out: HTMLElement[] = [];
    for (const [shelf, groups] of shelves) {
      const inner = [...groups].map(([g, list]) => {
        const rows = this.rows(kind + shelf + g, list.slice(0, 2000), row);
        return !g || (groups.size === 1 && !many) ? h('div', {}, ...rows) : this.fold(kind + shelf + g, 'grp', g, list.length, rows);
      });
      if (many) out.push(this.fold(kind + shelf, 'org', shelf, [...groups.values()].reduce((n, l) => n + l.length, 0), inner));
      else out.push(...inner);
    }
    return out;
  }

  /** under: the set's first entry when this row is nested (shows the part name; the bank only if it differs). */
  private songRow(s: SongEntry, under?: SongEntry): HTMLElement {
    const b: BankEntry | undefined = this.lib.bank(s.bankId);
    const short = under && s.part ? s.part.name : s.short;
    const title = s.title && s.title !== s.short ? short + ' — ' + s.title : short;
    const tip = [s.label, s.format + ' in ' + s.name, s.origin, b ? 'Bank: ' + b.label + (s.manual ? ' (chosen by you)' : ' (auto-matched)') : 'No bank', copiesNote(s.copies)].filter(Boolean).join('\n');
    const sub = h('span', { class: 'lib-bank' + (b ? '' : ' none') + (s.manual ? ' manual' : '') }, b ? '♪ ' + b.label : 'no bank');
    const same = under && under !== s && under.bankId === s.bankId;
    return this.item({ kind: 'song', id: s.id }, title, fmtTime(s.timeline.duration), tip, same ? undefined : sub);
  }

  private trackRow(t: TrackEntry): HTMLElement {
    const x = t.xa;
    const what = x
      ? 'XA-ADPCM in ' + x.path + ', channel ' + x.channel + ' (file ' + x.fileNo + '), ' + t.rate / 1000 + ' kHz'
      : 'Red Book audio, ' + t.sectors + ' sectors' + (t.guessed ? '\nNo .cue was loaded, so this track was split at silences: load the .cue too for exact tracks' : '');
    return this.item({ kind: 'track', id: t.id }, t.short, (t.guessed || t.estimated ? '≈ ' : '') + fmtTime(t.duration), t.label + '\n' + what);
  }

  private bankRow(b: BankEntry): HTMLElement {
    const n = b.programs.filter(Boolean).length;
    const used = this.lib.songs.filter((s) => s.bankId === b.id).length;
    const warn = b.fit < 0.5 ? '⚠ ' : '';
    const tip = [b.label, b.format + ' in ' + b.name, b.origin, 'Samples: ' + (b.vbFrom === 'inline' ? 'after the header' : b.vbFrom) + ' (fit ' + Math.round(b.fit * 100) + '%)', b.role ? 'Looks like ' + b.role + ' (from its name)' : '', used + ' song(s) use it', copiesNote(b.copies)].filter(Boolean).join('\n');
    return this.item({ kind: 'bank', id: b.id }, warn + b.short, (b.role ? b.role + ' · ' : '') + n + 'p · ' + fmtBytes(b.vb.length), tip);
  }

  private match = (e: Named & { name: string; title?: string }) =>
    !this.filter || (e.label + ' ' + e.group + ' ' + e.name + ' ' + (e.title ?? '')).toLowerCase().includes(this.filter);

  /** The songs the filter shows, in sidebar order (by shelf, then group). */
  visibleSongs(): SongEntry[] {
    const shelves = new Map<string, Map<string, SongEntry[]>>();
    for (const s of this.lib.songs.filter(this.match)) {
      const g = shelves.get(s.shelf) ?? new Map<string, SongEntry[]>();
      shelves.set(s.shelf, g);
      g.set(s.group, [...(g.get(s.group) ?? []), s]);
    }
    return [...shelves.values()].flatMap((g) => [...g.values()].flat());
  }

  render(): void {
    const match = this.match;
    const lib = this.lib;
    const songs = lib.songs.filter(match);
    const banks = lib.banks.filter(match);
    const vags = lib.vags.filter(match);
    const tracks = lib.tracks.filter((t) => !t.xa && match(t));
    const xa = lib.tracks.filter((t) => t.xa && match(t));
    const sources = lib.sources.map((s) =>
      h(
        'div',
        { class: 'src' + (s.error ? ' err' : ''), title: s.error ?? s.kind },
        h('b', {}, s.tags?.game ? s.tags.game + ' — ' + s.name : s.name),
        h('span', {}, s.error ? 'error: ' + s.error : s.kind + ' — ' + s.counts[0] + ' songs, ' + s.counts[1] + ' banks, ' + s.counts[2] + ' samples' + (s.tracks ? ', ' + s.tracks + ' CD tracks' : '') + (s.xa ? ', ' + s.xa + ' XA streams' : '')),
      ),
    );
    const top = (key: string, title: string, total: number, body: HTMLElement[], open = true) => this.fold(key, 'top', title, total, body, open);
    const srcOpen = sources.length <= 3 || lib.sources.some((s) => s.error);
    this.list.replaceChildren(
      ...(sources.length ? [top('src', 'Sources', sources.length, sources, srcOpen)] : []),
      ...(lib.tracks.some((t) => !t.xa) ? [top('cd', 'CD audio', tracks.length, this.grouped('t', tracks, (t) => this.trackRow(t)))] : []),
      ...(lib.tracks.some((t) => t.xa) ? [top('xa', 'XA audio', xa.length, this.grouped('x', xa, (t) => this.trackRow(t)))] : []),
      top('songs', 'Songs', songs.length, this.grouped('s', songs, (s) => this.songRow(s))),
      top('banks', 'Sound banks', banks.length, this.grouped('b', banks, (b) => this.bankRow(b))),
      ...(lib.vags.length
        ? [top('vags', 'Samples (VAG)', vags.length, this.grouped('v', vags, (v) => this.item({ kind: 'vag', id: v.id }, v.short, v.rate + ' Hz', v.name)))]
        : []),
    );
  }
}

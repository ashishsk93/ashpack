import { parseInline } from './markdown'
import type { Palette } from './skins'

// Cards the desktop app draws as images: code, tables, diffs and shell output. Pure:
// the data each card shows, then its SVG. A card is an outline with no fill, so the page
// shows through, with faint tints on some rows. It is still: the desktop app re-mounts a
// message's first tree on every layout change, so an entry animation would replay.

// ── what the cards show ──

export type Hunk = { oldStart: number; newStart: number; lines: string[] }
export type Diff = { path: string; hunks: Hunk[]; added: number; removed: number; isNew: boolean }
export type Shell = { command: string; stdout: string; stderr: string; status: 'ok' | 'failed' | 'interrupted' | 'timed out' }
export type Table = { header: string[]; rows: string[][] }

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {})

// An Edit's or Write's result as a diff; a new file is every line added.
export const diffOf = (output: unknown): Diff | null => {
  const o = record(output)
  if (typeof o.filePath !== 'string') return null
  const patch = Array.isArray(o.structuredPatch) ? o.structuredPatch.map(record) : []
  const hunks: Hunk[] =
    o.type === 'create' && typeof o.content === 'string'
      ? [{ oldStart: 0, newStart: 1, lines: o.content.replace(/\n$/, '').split('\n').map(l => `+${l}`) }]
      : patch.map(h => ({
          oldStart: Number(h.oldStart) || 0,
          newStart: Number(h.newStart) || 0,
          lines: Array.isArray(h.lines) ? h.lines.filter((l): l is string => typeof l === 'string') : [],
        }))
  if (hunks.length === 0) return null
  const all = hunks.flatMap(h => h.lines)
  return {
    path: o.filePath,
    hunks,
    added: all.filter(l => l.startsWith('+')).length,
    removed: all.filter(l => l.startsWith('-')).length,
    isNew: o.type === 'create',
  }
}

// A ```diff fence as a diff: its hunks by their `@@` lines (lines before any, a hunk from 0
// on both sides: no line numbers), the file from its `+++`/`---` lines. Null when it changes nothing.
export const diffFence = (text: string): Diff | null => {
  // The file: the new side's name, or the old side's for a deleted one; several files say so.
  const names = [...text.matchAll(/^\+\+\+ (?:b\/)?(.+)$/gm)].map(m => m[1]?.trim() ?? '')
  const old = /^--- (?:a\/)?(.+)$/m.exec(text)?.[1]?.trim() ?? ''
  const path = names.length > 1 ? `${names.length} files` : names[0] && names[0] !== '/dev/null' ? names[0] : old === '/dev/null' ? '' : old
  // A file's header (diff, index, ---, +++) runs until its first @@; a removed `-- x` line after one stays a line.
  const HEADER = /^(diff |index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode)/
  const hunks: Hunk[] = []
  let inHeader = true
  for (const line of text.replace(/\n+$/, '').split('\n')) {
    const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (at) {
      hunks.push({ oldStart: Number(at[1]), newStart: Number(at[2]), lines: [] })
      inHeader = false
    } else if (line.startsWith('diff ')) inHeader = true
    else if (!(inHeader && HEADER.test(line))) {
      if (hunks.length === 0) hunks.push({ oldStart: 0, newStart: 0, lines: [] })
      // Tabs as four spaces: the card's text and the terminal both draw them as one otherwise.
      const kept = line.replace(/\t/g, '    ')
      hunks.at(-1)?.lines.push(/^[+\- ]/.test(kept) ? kept : ` ${kept}`)
    }
  }
  const all = hunks.flatMap(h => h.lines)
  const added = all.filter(l => l.startsWith('+')).length
  const removed = all.filter(l => l.startsWith('-')).length
  return added + removed > 0 ? { path, hunks, added, removed, isNew: false } : null
}

// The code after the change: the diff's kept and added lines, their marks off.
export const newSide = (d: Diff): string =>
  d.hunks.flatMap(h => h.lines.filter(l => !l.startsWith('-')).map(l => l.slice(1))).join('\n')

// A shell call's result. A failed call's output is the text the model read: an `Exit code N`
// line, then what the command printed.
export const shellOf = (output: unknown, command: string, isErrored: boolean): Shell | null => {
  if (typeof output === 'string') return isErrored ? { command, stdout: '', stderr: output.replace(/^Exit code -?\d+[^\n]*\n?/, ''), status: 'failed' } : null
  const o = record(output)
  if (typeof o.stdout !== 'string' || typeof o.stderr !== 'string') return null
  const status = o.interrupted === true ? 'interrupted' : typeof o.timedOutAfterMs === 'number' ? 'timed out' : isErrored ? 'failed' : 'ok'
  return { command, stdout: o.stdout, stderr: o.stderr, status }
}

// What a card cannot draw and the desktop refuses in an alt: OSC strings (titles, links) to
// their BEL or ST, CSI (colours, cursor moves), other escapes (`ESC ( B`), then any other control.
const CONTROL = /\u001b\][^\u0007\u001b\u009c\n]*(?:\u0007|\u001b\\|\u009c)?|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[ -/]*[0-~]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffe\uffff]/g
export const clean = (t: string): string => t.replace(CONTROL, '')

export type Line = { text: string; isErr: boolean } | { fold: number }

// A stream as a terminal leaves it: each line what its last `\r` wrote (progress output),
// the blank lines at its end dropped.
const streamLines = (text: string, isErr: boolean) => {
  const lines = clean(text)
    .split('\n')
    .map(l => l.split('\r').filter(s => s !== '').at(-1) ?? '')
  const last = lines.map(l => l.trim() !== '').lastIndexOf(true)
  return lines.slice(0, last + 1).map(line => ({ text: line, isErr }))
}

// Output lines, stderr after stdout; a long run folded to its head and tail.
export const outputLines = (s: Shell, head = 8, tail = 8): Line[] => {
  const kept = [...streamLines(s.stdout, false), ...streamLines(s.stderr, true)]
  return kept.length <= head + tail + 1 ? kept : [...kept.slice(0, head), { fold: kept.length - head - tail }, ...kept.slice(-tail)]
}

// All the output as the card reads it, nothing folded: what its Copy takes.
export const shellText = (s: Shell): string =>
  [s.stdout, s.stderr]
    .map(t => streamLines(t, false).map(l => l.text).join('\n'))
    .filter(t => t.trim() !== '')
    .join('\n')

// A markdown table's cells as plain text: marks off, a link as its text, `<br>` a space.
export const tableOf = (markdown: string): Table => {
  const cells = (line: string) =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/(?<!\\)\|$/, '')
      .split(/(?<!\\)\|/)
      .map(c =>
        parseInline(c.replace(/<br\s*\/?>/gi, ' '))
          .map(s => s.text)
          .join('')
          .replace(/\\\|/g, '|')
          .trim(),
      )
  const [head = '', , ...rest] = markdown.split('\n').filter(l => l.trim() !== '')
  const header = cells(head)
  return { header, rows: rest.map(cells).map(r => Array.from({ length: header.length }, (_, i) => r[i] ?? '')) }
}

// Each column's width in cells, to fit `room` with `gap` between them: a column within its
// share of the room keeps its longest cell, the wider ones split what is left and wrap. At least 3.
export const columnWidths = (t: Table, room: number, gap: number): number[] => {
  const natural = t.header.map((h, c) => Math.max(cells(h), ...t.rows.map(r => cells(r[c] ?? ''))))
  const widths = [...natural]
  let left = room - gap * (natural.length - 1)
  natural
    .map((w, c) => ({ w, c }))
    .sort((a, b) => a.w - b.w)
    .forEach(({ w, c }, i) => {
      widths[c] = Math.max(3, Math.min(w, Math.floor(left / (natural.length - i))))
      left -= widths[c]
    })
  return widths
}

// A table row as the lines it takes: each line the row's cells side by side, each cell
// wrapped to its column's width, so no cell loses text.
export const rowLines = (r: readonly string[], widths: readonly number[]): string[][] => {
  const wrapped = r.map((v, c) => wrapWords(v, widths[c] ?? 3))
  return Array.from({ length: Math.max(1, ...wrapped.map(w => w.length)) }, (_, k) => wrapped.map(w => w[k] ?? ''))
}

// How many of `heights` (a line and its wraps, a table row and its lines) fit in `room`
// rows, whole; one at least, so a card always shows something.
const fitting = (heights: readonly number[], room: number): number => {
  let used = 0
  let n = 0
  while (n < heights.length && used + (heights[n] ?? 0) <= room) used += heights[n++] ?? 0
  return Math.max(n, Math.min(1, heights.length))
}

// ── text width, in cells ──

// CJK, Hangul, fullwidth forms and emoji take two cells; combining marks, joiners and
// variation selectors none.
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}/u
const ZERO = /\p{M}|\p{Emoji_Modifier}|[\u200b-\u200f\u2060\ufe00-\ufe0f]/u
const ASCII = /^[\x20-\x7e]*$/

// How many cells `t` takes in a terminal (and in monospace on the card): a glyph a ZWJ
// joins on shares its neighbour's.
export const cells = (t: string): number => {
  if (ASCII.test(t)) return t.length
  let n = 0
  let isJoined = false
  for (const ch of t) {
    n += isJoined || ZERO.test(ch) ? 0 : WIDE.test(ch) ? 2 : 1
    isJoined = ch === '\u200d'
  }
  return n
}

// The widest of some lines, in cells.
export const widest = (lines: readonly string[]): number => lines.reduce((a, l) => Math.max(a, cells(l)), 0)

// `t` in at most `n` cells, marked `…` where it lost text; never half a glyph.
export const clip = (t: string, n: number): string => {
  if (cells(t) <= n) return t
  if (n <= 0) return ''
  let out = ''
  let w = 0
  for (const ch of t) {
    const cw = cells(ch)
    if (w + cw > n - 1) break
    out += ch
    w += cw
  }
  return `${out}…`
}

// A word wider than `max` cells in pieces that fit: a long name, or a run of CJK text.
export const pieces = (word: string, max: number): string[] => {
  if (cells(word) <= max) return [word]
  const out: string[] = []
  let cur = ''
  let w = 0
  for (const ch of word) {
    const cw = cells(ch)
    if (w + cw > max && cur) {
      out.push(cur)
      cur = ''
      w = 0
    }
    cur += ch
    w += cw
  }
  return [...out, cur]
}

// Words to lines of at most `max` cells; past `lines` lines, the last ends in `…`.
export const wrapWords = (t: string, max: number, lines = Infinity): string[] => {
  const all = t
    .split(' ')
    .flatMap(word => pieces(word, max))
    .reduce<string[]>((acc, word) => {
      const last = acc.at(-1)
      return last !== undefined && cells(`${last} ${word}`) <= max ? [...acc.slice(0, -1), `${last} ${word}`] : [...acc, word]
    }, [])
  return all.length <= lines ? all : [...all.slice(0, lines - 1), clip(`${all[lines - 1] ?? ''}…`, max).replace(/\s+…$/, '…')]
}

// ── a little syntax colouring for code cards ──

export type Token = { text: string; role: 'plain' | 'comment' | 'string' | 'number' | 'keyword' }

const KEYWORDS = new Set(
  'const let var function return if else for while do switch case break continue import from export default class new async await yield def fn pub use mod impl struct enum type interface extends implements in of try catch finally throw raise with as and or not is None True False true false null undefined nil self this'.split(
    ' ',
  ),
)
const HASH_COMMENTS = new Set(['py', 'python', 'sh', 'bash', 'zsh', 'fish', 'shell', 'console', 'rb', 'ruby', 'yaml', 'yml', 'toml', 'r', 'pl', 'perl', 'dockerfile', 'makefile', 'make', 'nix', 'ini', 'conf', 'powershell', 'ps1', 'pwsh'])
const DASH_COMMENTS = new Set(['sql', 'psql', 'plsql', 'pgsql', 'plpgsql', 'postgres', 'postgresql', 'mysql', 'sqlite', 'tsql', 'mssql', 'lua', 'hs', 'haskell', 'elm', 'ada'])

export const tokens = (line: string, lang: string): Token[] => {
  const comment = HASH_COMMENTS.has(lang) ? '#.*$' : DASH_COMMENTS.has(lang) ? '--.*$' : lang === 'mermaid' ? '%%.*$' : '\\/\\/.*$|\\/\\*.*?\\*\\/'
  const re = new RegExp(`(${comment})|("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`(?:\\\\.|[^\`\\\\])*\`)|(\\b\\d[\\d_.]*\\b)|([A-Za-z_$][\\w$]*)`, 'g')
  const out: Token[] = []
  let at = 0
  for (const m of line.matchAll(re)) {
    const i = m.index ?? 0
    if (i > at) out.push({ text: line.slice(at, i), role: 'plain' })
    const role = m[1] ? 'comment' : m[2] ? 'string' : m[3] ? 'number' : KEYWORDS.has(m[4] ?? '') ? 'keyword' : 'plain'
    out.push({ text: m[0], role })
    at = i + m[0].length
  }
  if (at < line.length) out.push({ text: line.slice(at), role: 'plain' })
  return out
}

// A line's tokens in rows of at most `max` cells, cut where a row fills, each piece
// keeping its token's colour. An empty line is one empty row.
export const wrapTokens = (toks: readonly Token[], max: number): Token[][] => {
  const rows: Token[][] = [[]]
  let w = 0
  for (const t of toks)
    for (const ch of t.text) {
      const cw = cells(ch)
      if (w + cw > max && w > 0) {
        rows.push([])
        w = 0
      }
      const row = rows[rows.length - 1]!
      const last = row.at(-1)
      if (last?.role === t.role) row[row.length - 1] = { ...last, text: last.text + ch }
      else row.push({ text: ch, role: t.role })
      w += cw
    }
  return rows
}

// A token's colour in the skin, on the cards and the terminal alike.
export const roleColor = (p: Palette, role: Token['role']): string =>
  ({ plain: p.text, comment: p.muted, string: p.green, number: p.yellow, keyword: p.purple })[role]

// ── the SVG ──

export const MONO = `ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace`
const SIZE = 12.5
export const CHAR = SIZE * 0.6
const LINE = 20
const HEAD = 38
export const PAD = 16

// Text for SVG: controls out, markup characters escaped.
export const escape = (t: string): string => clean(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// How many cells of monospace fit in `width` px.
const cellsIn = (width: number): number => Math.max(1, Math.floor(width / CHAR))

// Cut to `width` px of monospace, marked where it lost text.
export const fit = (t: string, width: number): string => clip(t, cellsIn(width))

// The room a card takes, from the cells the surface reports, in a range it reads well at.
export const cardWidth = (columns: number | undefined): number => Math.round(Math.min(1100, Math.max(480, (columns ?? 100) * 6.4)))

// A run of text, in the font the card sets once on its root.
export const text = (x: number, y: number, t: string, color: string, extra = '') =>
  `<text x="${x}" y="${y}" style="fill:${color}" xml:space="preserve"${extra}>${escape(t)}</text>`

export type Card = { source: string; width: number; height: number; alt: string }

// A small rounded badge at the header's right edge: its text over a faint tint of its colour.
const badge = (right: number, label: string, color: string) => {
  const w = label.length * CHAR + 16
  return (
    `<rect x="${right - w}" y="${HEAD / 2 - 10}" width="${w}" height="20" rx="10" fill="${color}" fill-opacity=".14"/>` +
    text(right - w / 2, HEAD / 2 + 4, label, color, ' text-anchor="middle"')
  )
}

// The px the header leaves its title, beside the badge.
const titleRoom = (width: number, mark: string | null): number => width - PAD * 2 - (mark ? mark.length * CHAR + 32 : 0)

// The card: a header (a title, a badge), a hairline, then its body, `bodyHeight` tall,
// drawn from y = 0 under the header. No entry animation: the desktop app keeps a
// message's first tree and re-mounts it on every layout change.
export const panel = (p: Palette, width: number, title: string, mark: [string, string] | null, body: string, bodyHeight: number, alt: string): Card => {
  const height = HEAD + bodyHeight
  const source =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${MONO}" font-size="${SIZE}">` +
    text(PAD, HEAD / 2 + 4, fit(title, titleRoom(width, mark?.[0] ?? null)), p.muted) +
    (mark ? badge(width - PAD, mark[0], mark[1]) : '') +
    `<line x1="0" y1="${HEAD - 0.5}" x2="${width}" y2="${HEAD - 0.5}" stroke="${p.muted}" stroke-opacity=".3"/>` +
    `<g transform="translate(0 ${HEAD})">${body}</g>` +
    `<rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="10" fill="none" stroke="${p.muted}" stroke-opacity=".45"/>` +
    `</svg>`
  return { source, width, height, alt: clean(alt).replace(/\r/g, '') } // a CRLF file's lines too
}

// A card of text rows, LINE apart.
const frame = (p: Palette, width: number, title: string, mark: [string, string] | null, rows: string[], alt: string): Card =>
  panel(p, width, title, mark, `<g transform="translate(0 ${-HEAD})">${rows.join('')}</g>`, 8 + Math.max(1, rows.length) * LINE + 10, alt)

const top = (i: number) => HEAD + 8 + i * LINE
const baseline = (i: number) => top(i) + 14
const band = (i: number, width: number, color: string, opacity: number, rows = 1) =>
  `<rect x="1" y="${top(i)}" width="${width - 2}" height="${LINE * rows}" fill="${color}" fill-opacity="${opacity}"/>`
const lineNo = (i: number, no: number, digits: number, p: Palette) => text(PAD, baseline(i), String(no).padStart(digits), p.muted, ' fill-opacity=".7"')
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

// The rows a code or table card draws before it folds the rest (its Copy keeps them): with
// the fold's row, as tall as the app draws an image (4096 px).
const MAX_ROWS = 200

// One text per row, a span per coloured token; plain tokens take the line's colour. A long
// line wraps onto rows of its own, its number on the first.
export const codeSvg = (lang: string, code: string, p: Palette, width: number): Card => {
  const lines = code.replace(/\t/g, '    ').split('\n')
  const digits = String(Math.min(lines.length, MAX_ROWS)).length
  const gutter = digits * CHAR + 14
  const wrapped = lines.map(l => wrapTokens(tokens(l, lang), cellsIn(width - PAD * 2 - gutter)))
  const n = fitting(wrapped.map(w => w.length), MAX_ROWS)
  const shown = wrapped
    .slice(0, n)
    .flatMap((rows, i) => rows.map((toks, j) => ({ no: j === 0 ? i + 1 : 0, toks })))
    .slice(0, MAX_ROWS)
  const span = (t: Token) =>
    t.role === 'plain' ? escape(t.text) : `<tspan style="fill:${roleColor(p, t.role)}${t.role === 'comment' ? ';font-style:italic' : ''}">${escape(t.text)}</tspan>`
  const rows = shown.map(
    ({ no, toks }, i) =>
      (no > 0 ? lineNo(i, no, digits, p) : '') +
      `<text x="${PAD + gutter}" y="${baseline(i)}" style="fill:${p.text}" xml:space="preserve">${toks.map(span).join('')}</text>`,
  )
  const fold = lines.length > n ? [`⋯ ${plural(lines.length - n, 'more line')}`] : []
  const folded = [...rows, ...fold.map(f => text(PAD, baseline(rows.length), f, p.muted))]
  return frame(p, width, lang || 'code', [plural(lines.length, 'line'), p.muted], folded, [...lines.slice(0, n), ...fold].join('\n'))
}

// The header in the accent, then the rows, every other one banded; a cell too long for its
// column wraps, and its row grows to hold it.
export const tableSvg = (t: Table, p: Palette, width: number): Card => {
  const gap = 18
  const widths = columnWidths(t, (width - PAD * 2) / CHAR, gap / CHAR)
  const xs = widths.map((_, c) => PAD + widths.slice(0, c).reduce((a, w) => a + w * CHAR + gap, 0))
  const head = rowLines(t.header, widths)
  const body = t.rows.map(r => rowLines(r, widths))
  const n = fitting(body.map(r => r.length), MAX_ROWS - head.length)
  const out: string[] = []
  const put = (lines: string[][], color: string, extra = '', isBanded = false) =>
    lines.forEach((line, k) =>
      out.push(
        (isBanded && k === 0 ? band(out.length, width, p.text, 0.05, lines.length) : '') +
          line.map((v, c) => (v ? text(xs[c] ?? PAD, baseline(out.length), v, color, extra) : '')).join(''),
      ),
    )
  put(head, p.accent, ' font-weight="600"')
  body.slice(0, n).forEach((r, i) => put(r, p.text, '', i % 2 === 0))
  const fold = t.rows.length > n ? [`⋯ ${plural(t.rows.length - n, 'more row')}`] : []
  const rows = [...out, ...fold.map(f => text(PAD, baseline(out.length), f, p.muted))]
  const alt = [...[t.header, ...t.rows.slice(0, n)].map(r => r.join(' | ')), ...fold].join('\n')
  return frame(p, width, 'table', [plural(t.rows.length, 'row'), p.muted], rows, alt)
}

export const diffSvg = (d: Diff, shownPath: string, p: Palette, width: number, max = 60): Card => {
  // Each line with the number it has in the new file (or the old, for a removed line); none
  // in a hunk from 0 on both sides, which had no `@@` to count from.
  const numbered = d.hunks.flatMap((h, hi) => {
    const hasNumbers = h.oldStart > 0 || h.newStart > 0
    let oldNo = h.oldStart
    let newNo = h.newStart
    const lines = h.lines.map(l => {
      const no = l.startsWith('-') ? oldNo++ : newNo++
      if (l.startsWith(' ')) oldNo++
      return { no: hasNumbers ? no : 0, l }
    })
    return hi > 0 ? [{ no: 0, l: '⋯' }, ...lines] : lines
  })
  const shown = numbered.length > max ? [...numbered.slice(0, max), { no: 0, l: `⋯ ${numbered.length - max} more lines` }] : numbered
  const highest = Math.max(0, ...shown.map(s => s.no))
  const digits = String(highest).length
  const gutter = highest > 0 ? digits * CHAR + 14 : 0
  // A long line wraps onto rows of its own, tinted like it, its number on the first.
  const rows = shown
    .flatMap(({ no, l }) => pieces(l, cellsIn(width - PAD * 2 - gutter)).map((part, k) => ({ no: k === 0 ? no : 0, l, part })))
    .map(({ no, l, part }, i) => {
      const isAdd = l.startsWith('+')
      const isDel = l.startsWith('-')
      const color = isAdd ? p.green : isDel ? p.red : l.startsWith('⋯') ? p.muted : p.text
      const tint = isAdd || isDel ? band(i, width, color, 0.1) : ''
      const num = no > 0 ? lineNo(i, no, digits, p) : ''
      return tint + num + text(PAD + gutter, baseline(i), part, color)
    })
  const mark: [string, string] = d.isNew ? [`new · ${d.added}`, p.green] : [`+${d.added} −${d.removed}`, d.removed > d.added ? p.red : p.green]
  return frame(p, width, shownPath, mark, rows, d.hunks.flatMap(h => h.lines).join('\n'))
}

const STATUS = (p: Palette, s: Shell['status']) => (s === 'ok' ? p.green : s === 'failed' ? p.red : p.yellow)

// The command in the header, or, when too long for it, wrapped over the output's first rows;
// a long output line wraps too.
export const terminalSvg = (s: Shell, p: Palette, width: number): Card => {
  const lines = outputLines(s)
  const cols = cellsIn(width - PAD * 2)
  const command = s.command ? `$ ${s.command}` : ''
  const isTitled = !command.includes('\n') && cells(command) <= cellsIn(titleRoom(width, s.status))
  const commandRows = isTitled ? [] : command.split('\n').flatMap(l => pieces(l, cols).map(t => ({ t, color: p.muted })))
  const outRows = (lines.length === 0 ? [{ text: 'no output', isErr: false }] : lines).flatMap(l =>
    'fold' in l
      ? [{ t: `⋯ ${l.fold} more lines`, color: p.muted }]
      : pieces(l.text.replace(/\t/g, '  '), cols).map(t => ({ t, color: lines.length === 0 ? p.muted : l.isErr ? p.red : p.text })),
  )
  const rows = [...commandRows, ...outRows].map((r, i) => text(PAD, baseline(i), r.t, r.color))
  const alt = [`$ ${s.command}`, ...lines.map(l => ('fold' in l ? `… ${l.fold} more lines` : l.text))].join('\n')
  return frame(p, width, isTitled && command ? command : 'shell', [s.status, STATUS(p, s.status)], rows, alt)
}

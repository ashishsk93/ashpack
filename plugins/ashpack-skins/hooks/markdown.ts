// A small markdown reader for skinned replies: blocks, and inline spans to color. A table
// comes out whole, as its lines, for the table card and grid to read.

// Bold, italic and struck are marks on a span, so `**`code`**` stays code, in bold.
export type Inline = { text: string; kind: 'plain' | 'code' | 'link'; href?: string; bold?: true; italic?: true; struck?: true }

export type Block =
  | { kind: 'heading'; level: number; spans: Inline[] }
  | { kind: 'para'; spans: Inline[] }
  // indent: the columns before its marker, under its parent's own text. check: a task item, done or not.
  | { kind: 'item'; marker: string; indent: number; spans: Inline[]; check?: boolean }
  | { kind: 'quote'; lines: Inline[][] } // a row per line
  | { kind: 'alert'; type: AlertType; lines: Inline[][] }
  | { kind: 'code'; lang: string; code: string; isClosed: boolean }
  | { kind: 'rule' }
  | { kind: 'table'; text: string }

export type AlertType = 'note' | 'tip' | 'important' | 'warning' | 'caution'

const ALERT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i
const TASK = /^\[([ xX])\]\s+(.*)$/

// A fence opens with its indent, then three or more backticks (whose info holds no
// backtick) or tildes; its language is the info's first word.
const FENCE = /^(\s*)(?:(`{3,})([^`]*)|(~{3,})(.*))$/
const HEADING = /^(#{1,6})\s+(.*)$/
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const QUOTE = /^\s*>\s?(.*)$/
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

// Backslash escapes, code ticks, ***both***, **bold**, __bold__, ~~struck~~, <https://url>,
// [links](url) and ![images](url), *italic* and _italic_ (not inside snake_case). An address
// may hold one level of brackets, and a title after it is dropped.
const INLINE = new RegExp(
  [
    /\\(?<escaped>[!-/:-@[-`{-~])/,
    /(?<ticks>`+)(?<code>[^`]+?)\k<ticks>/,
    /\*\*\*(?<both>.+?)\*\*\*/,
    /\*\*(?<bold>.+?)\*\*|__(?<bold2>[^_]+?)__/,
    /~~(?<struck>.+?)~~/,
    /<(?<address>https?:\/\/[^\s<>]+)>/,
    /(?<image>!)?\[(?<label>[^\]]*)\]\((?<href>(?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/,
    /(?<![\w*])\*(?<italic>[^*\s][^*]*?)\*(?![\w*])|(?<!\w)_(?<italic2>[^_\s][^_]*?)_(?!\w)/,
  ]
    .map(r => r.source)
    .join('|'),
  'gs',
)

const marked = (text: string, marks: Pick<Inline, 'bold' | 'italic' | 'struck'>): Inline[] => parseInline(text).map(s => ({ ...s, ...marks }))

const spansOf = (m: RegExpMatchArray): Inline[] => {
  const g = m.groups ?? {}
  if (g.escaped !== undefined) return [{ text: g.escaped, kind: 'plain' }]
  if (g.code !== undefined) return [{ text: g.code, kind: 'code' }]
  if (g.address !== undefined) return [{ text: g.address, kind: 'link', href: g.address }]
  // A link draws its label as one run of text, the label's own marks and line breaks off; an
  // image, as a link to it.
  if (g.href !== undefined) {
    const label = parseInline(g.label ?? '').map(s => s.text).join('').replace(/\n/g, ' ')
    return [{ text: label || (g.image ? 'image' : g.href), kind: 'link', href: g.href }]
  }
  if (g.both !== undefined) return marked(g.both, { bold: true, italic: true })
  if (g.struck !== undefined) return marked(g.struck, { struck: true })
  const bold = g.bold ?? g.bold2
  return bold !== undefined ? marked(bold, { bold: true }) : marked(g.italic ?? g.italic2 ?? '', { italic: true })
}

export const parseInline = (text: string): Inline[] => {
  const matches = [...text.matchAll(INLINE)]
  const endOf = (m: RegExpMatchArray | undefined) => (m ? (m.index ?? 0) + m[0].length : 0)
  const plain = (from: number, to?: number): Inline[] => {
    const t = text.slice(from, to)
    return t ? [{ text: t, kind: 'plain' }] : []
  }
  return [...matches.flatMap((m, i) => [...plain(endOf(matches[i - 1]), m.index), ...spansOf(m)]), ...plain(endOf(matches.at(-1)))]
}

// A fenced block from line `i`: its language, its lines less the opener's indent, and the
// line after it. It closes on a run of the same mark at least as long; a fence still
// streaming (no closing line yet) is code to the end.
const fenced = (lines: readonly string[], i: number, f: RegExpExecArray) => {
  const [, indent = '', ticks, tickInfo, tildes, tildeInfo] = f
  const run = ticks ?? tildes ?? '```'
  const closer = new RegExp(`^\\s*${run[0]}{${run.length},}\\s*$`)
  const unindent = new RegExp(`^[ \\t]{0,${indent.length}}`)
  const close = lines.findIndex((l, j) => j > i && closer.test(l))
  const end = close === -1 ? lines.length : close
  const lang = /^[\w+#.-]*/.exec((tickInfo ?? tildeInfo ?? '').trim())?.[0] ?? ''
  const block: Block = { kind: 'code', lang: lang.toLowerCase(), code: lines.slice(i + 1, end).map(l => l.replace(unindent, '')).join('\n'), isClosed: close !== -1 }
  return { block, next: end + 1 }
}

const untab = (line: string): string => line.replace(/\t/g, '    ')

// A run of `>` lines from line `i`, a row each: an alert when it opens with `[!NOTE]` and the
// like, else a quote.
const quoted = (lines: readonly string[], i: number) => {
  const rest = lines.slice(i + 1).findIndex(l => !QUOTE.test(l))
  const end = rest === -1 ? lines.length : i + 1 + rest
  const body = lines.slice(i, end).map(l => untab(QUOTE.exec(l)?.[1] ?? '').trimEnd())
  const alert = ALERT.exec(body[0] ?? '')
  const rows = (alert ? [alert[2] ?? '', ...body.slice(1)] : body).filter(l => l.trim() !== '').map(parseInline)
  const block: Block = alert ? { kind: 'alert', type: (alert[1] ?? 'note').toLowerCase() as AlertType, lines: rows } : { kind: 'quote', lines: rows }
  return { block, next: end }
}

// The paragraph or list item still taking lines: its spans are read once it closes.
type Open = { lines: string[]; isItem: boolean; close: (spans: Inline[]) => Block }

// The items a list line may nest in, outermost first: where each was written, and where its
// own text is drawn.
type Parent = { column: number; text: number }

// The reply as blocks. Line breaks stay as written, so a copy of the drawing keeps them.
export const parseBlocks = (md: string): Block[] => {
  const lines = md.split('\n')
  const blocks: Block[] = []
  let open: Open | null = null
  let parents: Parent[] = []
  const flush = () => {
    if (open) blocks.push(open.close(parseInline(open.lines.join('\n'))))
    open = null
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    const fence = FENCE.exec(line)
    if (fence) {
      flush()
      const { block, next } = fenced(lines, i, fence)
      blocks.push(block)
      i = next - 1
      continue
    }
    if (line.includes('|') && TABLE_SEP.test(lines[i + 1] ?? '')) {
      flush()
      const rest = lines.slice(i + 2).findIndex(l => !l.includes('|') || l.trim() === '')
      const end = rest === -1 ? lines.length : i + 2 + rest
      blocks.push({ kind: 'table', text: lines.slice(i, end).join('\n') })
      i = end - 1
      continue
    }
    const heading = HEADING.exec(line)
    const item = ITEM.exec(line)
    if (!item && /^\S/.test(line)) parents = [] // text at the margin ends the list
    if (line.trim() === '') flush()
    else if (heading) {
      flush()
      blocks.push({ kind: 'heading', level: heading[1]?.length ?? 1, spans: parseInline(heading[2] ?? '') })
    } else if (RULE.test(line)) {
      flush()
      blocks.push({ kind: 'rule' })
    } else if (item) {
      flush()
      const source = item[2] ?? '-'
      const marker = /\d/.test(source) ? source : '-' // not `•`, which is no markdown where it is pasted
      const task = TASK.exec(item[3] ?? '')
      const column = untab(item[1] ?? '').length
      parents = parents.filter(p => column >= p.column + 2)
      const indent = parents.at(-1)?.text ?? 0
      parents = [...parents, { column, text: indent + marker.length + 1 }]
      open = {
        lines: [task ? (task[2] ?? '') : (item[3] ?? '')],
        isItem: true,
        close: spans => ({ kind: 'item', marker, indent, spans, ...(task ? { check: task[1] !== ' ' } : {}) }),
      }
    } else if (QUOTE.test(line)) {
      flush()
      const { block, next } = quoted(lines, i)
      blocks.push(block)
      i = next - 1
    } else if (open !== null && (!open.isItem || /^\s/.test(line))) {
      // A paragraph takes the next line; a list item takes an indented one.
      open.lines.push(open.isItem ? line.trim() : untab(line).trimEnd())
    } else {
      flush()
      open = { lines: [untab(line).trimEnd()], isItem: false, close: spans => ({ kind: 'para', spans }) }
    }
  }
  flush()
  return blocks
}

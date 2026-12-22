import type { EngineInterface, RenderInput, RenderSurface } from 'claude-code'

import type { Block, Inline } from './markdown'
import { ALERT_TITLE, alertColor, fenceOf, isUrl, SHELLS, taskRun } from './reply'
import type { Card, Table } from './cards'
import { cardWidth, cells, codeSvg, columnWidths, diffFence, diffSvg, newSide, roleColor, rowLines, tableOf, tableSvg, tokens } from './cards'
import { chartRows, chartTitle } from './chart-cells'
import { chartCard } from './charts'
import type { Chart } from './mermaid'
import { parseChart } from './mermaid'
import { toolIcon } from './icons'
import type { Kind, Palette, Skin } from './skins'
import { KIND_NAME, kindColor, kindOf, stateColor, took, toolLabel } from './skins'

// What a skin draws in the transcript: replies block by block, the cards, tool rows. The
// engine follows `$` into another file only through a `function` declaration, so every
// function here that takes `$` is one.

// The app refuses a whole reply over one Svg past 131,072 characters or 4096 px across or
// down; a card past these is left to Claude Code's own drawing (a chart, to its code card).
const MAX_SVG = 120_000
const MAX_PX = 4096

export type Active = { skin: Skin; p: Palette }
export type Remote = Exclude<RenderSurface, 'terminal'> // the desktop app, and the other surfaces drawing as it does

type DrawInput =
  | RenderInput<'AssistantMessage'>
  | RenderInput<'ToolResult'>
  | RenderInput<'ToolUse'>
  | RenderInput<'ToolGroup'>
  | RenderInput<'Spinner'>
  | RenderInput<'ContextMenu'>

// The cells a drawing on the terminal has across: the transcript's, less its margins.
const roomOf = (e: RenderInput<'AssistantMessage'>): number => Math.max(20, (e.viewport?.columns ?? 100) - 8)

export function copyText($: EngineInterface, e: DrawInput, text: string): void {
  void $.ui
    .copy({ text, surface: e.surface })
    .then(r => $.ui.toast(r.isCopied ? 'Copied' : 'Could not copy here'))
    .catch(err => $.ui.log(`ashpack-skins: copy: ${String(err)}`, { to: 'debug' }))
}

type Extra = { label: string; text: string } // a second copy under a card, such as a diff's new side

// A card image, and a Copy under it (an image's text cannot be selected). Null for a card
// too big for the app, which would refuse the whole reply: the caller draws its own block.
export function cardTree($: EngineInterface, e: RenderInput<'AssistantMessage' | 'ToolResult', Remote>, c: Card, copy: string, key: string, extra?: Extra) {
  if (c.source.length > MAX_SVG || c.width > MAX_PX || c.height > MAX_PX) return null
  const { Box, Button, Svg } = $.ui.resolve(e)
  return (
    <Box key={`card-${key}`} flexDirection="column" marginY={1} alignSelf="flex-start">
      {/* Keyed, so a redraw of the transcript keeps the same image instead of rebuilding it. */}
      <Svg key={`svg-${key}`} source={c.source} alt={c.alt} width={c.width} height={c.height} />
      <Box justifyContent="flex-end" columnGap={2}>
        {extra ? <Button key={`copy-extra-${key}`} plain dimColor label={extra.label} onPress={() => copyText($, e, extra.text)} /> : null}
        <Button key={`copy-${key}`} plain dimColor label="Copy" onPress={() => copyText($, e, copy)} />
      </Box>
    </Box>
  )
}

// Code on the terminal in the skin's colours: the language, then the lines, then the copies.
// No frame and no line numbers, so a mouse selection takes only the code.
function codeLines($: EngineInterface, e: RenderInput<'AssistantMessage'>, p: Palette, lang: string, code: string, key: string, extra?: Extra) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const isDiff = lang === 'diff' || lang === 'patch'
  const lineColor = (line: string) =>
    /^(\+\+\+|---) /.test(line) ? p.muted : line.startsWith('+') ? p.green : line.startsWith('-') ? p.red : line.startsWith('@@') ? p.cyan : p.text
  return (
    <Box flexDirection="column">
      {lang ? <Text color={p.muted}>{lang}</Text> : null}
      {code.replace(/\t/g, '    ').split('\n').map((line, i) => (
        <Text key={`${key}-line-${i}`}>
          {line === ''
            ? ' '
            : isDiff
              ? <Text color={lineColor(line)}>{line}</Text>
              : tokens(line, lang).map((t, j) => (
                  <Text key={`${key}-tok-${i}-${j}`} color={roleColor(p, t.role)} italic={t.role === 'comment'}>
                    {t.text}
                  </Text>
                ))}
        </Text>
      ))}
      <Box justifyContent="flex-end" columnGap={2}>
        {extra ? <Button key={`copy-extra-${key}`} plain dimColor label={extra.label} onPress={() => copyText($, e, extra.text)} /> : null}
        <Button key={`copy-${key}`} plain dimColor label="Copy" onPress={() => copyText($, e, code)} />
      </Box>
    </Box>
  )
}

// A chart on the terminal: an outline, its name in the accent, then its rows of cells; a Copy
// under it takes the Mermaid source.
function chartBox($: EngineInterface, e: RenderInput<'AssistantMessage'>, p: Palette, chart: Chart, source: string, key: string) {
  const { Box, Button, Text } = $.ui.resolve(e)
  return (
    <Box flexDirection="column" alignSelf="flex-start">
      <Box flexDirection="column" borderStyle="round" borderColor={p.muted} paddingX={1}>
        <Text color={p.accent} bold>
          {chartTitle(chart)}
        </Text>
        {chartRows(chart, p, roomOf(e)).map((row, i) => (
          <Text key={`${key}-row-${i}`} wrap="truncate-end">
            {row.length === 0
              ? ' '
              : row.map((r, j) => (
                  <Text key={`${key}-run-${i}-${j}`} color={r.color} bold={r.bold}>
                    {r.text}
                  </Text>
                ))}
          </Text>
        ))}
      </Box>
      <Box justifyContent="flex-end">
        <Button key={`copy-${key}`} plain dimColor label="Copy" onPress={() => copyText($, e, source)} />
      </Box>
    </Box>
  )
}

// A ```mermaid fence as a chart: a card on the desktop, cells on the terminal. Null, so the
// fence stays code, when it is no chart this draws, too big for a card, or fails to draw.
function chartTree($: EngineInterface, e: RenderInput<'AssistantMessage'>, p: Palette, code: string, width: number, key: string) {
  try {
    const chart = parseChart(code)
    if (!chart) return null
    if (e.surface === 'terminal') return chartBox($, e, p, chart, code, key)
    // No card when it would draw too small to read: the fence stays code.
    const card = chartCard(chart, p, width)
    return card ? cardTree($, e, card, code, key) : null
  } catch (err) {
    $.ui.log(`ashpack-skins: chart: ${String(err)}`, { to: 'debug' })
    return null
  }
}

// A table on the terminal: an outline, the column names in the accent, the cells lined up.
// A cell too long for its column wraps; then a rule parts the rows, so each reads as one.
// A Copy under it takes the markdown, not the drawn grid.
function tableGrid($: EngineInterface, e: RenderInput<'AssistantMessage'>, p: Palette, t: Table, source: string, key: string) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const widths = columnWidths(t, roomOf(e), 2)
  const line = (cs: string[]) => cs.map((v, c) => v + ' '.repeat(Math.max(0, (widths[c] ?? 3) - cells(v)))).join('  ')
  const head = rowLines(t.header, widths)
  const body = t.rows.map(r => rowLines(r, widths))
  const isWrapped = [head, ...body].some(r => r.length > 1)
  const rule = '─'.repeat(widths.reduce((a, w) => a + w, 0) + 2 * (widths.length - 1))
  return (
    <Box flexDirection="column" alignSelf="flex-start">
      <Box flexDirection="column" borderStyle="round" borderColor={p.muted} paddingX={1}>
        {head.map((l, k) => (
          <Text key={`head-${k}`} color={p.accent} bold>
            {line(l)}
          </Text>
        ))}
        {body.flatMap((r, i) => [
          ...(isWrapped ? [<Text key={`rule-${i}`} color={p.muted}>{rule}</Text>] : []),
          ...r.map((l, k) => (
            <Text key={`row-${i}-${k}`} color={p.text}>
              {line(l)}
            </Text>
          )),
        ])}
      </Box>
      <Box justifyContent="flex-end">
        <Button key={`copy-${key}`} plain dimColor label="Copy" onPress={() => copyText($, e, source)} />
      </Box>
    </Box>
  )
}

// A tool row on the desktop: its icon, the tool, what it touched, lines changed and time taken.
export function toolRowTree($: EngineInterface, e: RenderInput<'ToolUse', Remote>, p: Palette, kind: Kind, target: string, meta: { ms?: number; added?: number; removed?: number }) {
  const { Box, Svg, Text } = $.ui.resolve(e)
  const s = e.props
  return (
    <Box flexDirection="row" columnGap={1} alignItems="center">
      <Svg source={toolIcon(kind, stateColor(p, kind, s), s.isRunning)} alt={KIND_NAME[kind]} width={16} height={16} />
      <Text wrap="truncate-end">
        <Text color={kindColor(p, kind)} bold>
          {toolLabel(s.tool)}
        </Text>
        {target ? <Text color={s.isErrored ? p.red : p.muted}>{`  ${target}`}</Text> : null}
        {meta.added || meta.removed ? <Text color={p.green}>{`   +${meta.added ?? 0}`}</Text> : null}
        {meta.added || meta.removed ? <Text color={p.red}>{` −${meta.removed ?? 0}`}</Text> : null}
        {meta.ms !== undefined ? <Text color={p.muted}>{`   ${took(meta.ms)}`}</Text> : null}
        {s.isInterrupted ? <Text color={p.muted}> · interrupted</Text> : null}
      </Text>
    </Box>
  )
}

// A run of calls folded into one row on the desktop, the most frequent kind first beside its
// icon: `Read 3 · Run 2`. Null when no call in it is one a skin draws.
export function groupRowTree($: EngineInterface, e: RenderInput<'ToolGroup', Remote>, p: Palette) {
  const kinds = e.props.calls.map(c => kindOf(c.tool)).filter((k): k is Kind => k !== null)
  const counts = [...new Set(kinds)].map(k => [k, kinds.filter(x => x === k).length] as const).sort((a, b) => b[1] - a[1])
  const lead = counts[0]?.[0]
  if (!lead) return null
  const state = {
    isRunning: e.props.calls.some(c => c.isRunning),
    isErrored: e.props.calls.some(c => c.isErrored),
    isInterrupted: e.props.calls.some(c => c.isInterrupted),
  }
  const { Box, Svg, Text } = $.ui.resolve(e)
  return (
    <Box flexDirection="row" columnGap={1} alignItems="center">
      <Svg source={toolIcon(lead, stateColor(p, lead, state), state.isRunning)} alt={KIND_NAME[lead]} width={16} height={16} />
      <Text wrap="truncate-end">
        {counts.map(([k, n], i) => (
          <Text key={`kind-${k}`}>
            {i > 0 ? <Text color={p.muted}> · </Text> : null}
            <Text color={kindColor(p, k)} bold>
              {KIND_NAME[k]}
            </Text>
            <Text color={p.muted}>{` ${n}`}</Text>
          </Text>
        ))}
      </Text>
    </Box>
  )
}

// A reply's blocks in the skin's colors; code and tables as cards, a closed ```mermaid fence
// it can read as a chart (while charts are on).
export function replyBlocks($: EngineInterface, e: RenderInput<'AssistantMessage'>, a: Active, blocks: readonly Block[], charts: boolean) {
  const { p } = a
  const columns = e.viewport?.columns ?? 100
  const width = cardWidth(columns)
  const { Box, Link, Markdown, Text } = $.ui.resolve(e)
  // A Link needs a URL the surface opens; a relative path ([README.md](README.md)) stays text, underlined.
  const spans = (list: readonly Inline[], key: string, color: string) =>
    list.map((s, i) =>
      s.kind === 'link' && s.href && isUrl(s.href, e.surface) ? (
        <Link key={`${key}-${i}`} href={s.href} label={s.text} />
      ) : (
        <Text
          key={`${key}-${i}`}
          {...(s.kind === 'link' ? { color: p.blue, underline: true } : { color: s.kind === 'code' ? p.cyan : color })}
          bold={s.bold}
          italic={s.italic}
          strikethrough={s.struck}
        >
          {s.text}
        </Text>
      ),
    )
  const draw = (b: Block, k: string, i: number) => {
    switch (b.kind) {
      case 'heading':
        return (
          <Text bold color={b.level <= 2 ? p.accent : p.purple}>
            {spans(b.spans, k, b.level <= 2 ? p.accent : p.purple)}
          </Text>
        )
      case 'para':
        return <Text color={p.text}>{spans(b.spans, k, p.text)}</Text>
      case 'item': {
        // A task item: ✓ done, ○ still to do, after its bullet, so it copies as a list; the
        // first of a list says how many are done.
        const isTask = b.check !== undefined
        const run = isTask ? taskRun(blocks, i) : null
        // The terminal's indent is text, so a selection takes it; an app lays it out.
        const isText = e.surface === 'terminal'
        const row = (
          <Box paddingLeft={isText ? 0 : b.indent}>
            <Box flexShrink={0}>
              <Text color={isTask ? (b.check ? p.green : p.muted) : p.accent}>
                {`${isText ? ' '.repeat(b.indent) : ''}${b.marker} ${isTask ? (b.check ? '✓ ' : '○ ') : ''}`}
              </Text>
            </Box>
            <Box flexShrink={1}>
              <Text color={b.check ? p.muted : p.text}>{spans(b.spans, k, b.check ? p.muted : p.text)}</Text>
            </Box>
          </Box>
        )
        return run && run.total > 1 ? (
          <Box flexDirection="column">
            <Text color={p.muted}>{`${run.done} of ${run.total} done`}</Text>
            {row}
          </Box>
        ) : (
          row
        )
      }
      case 'alert': {
        const color = alertColor(p, b.type)
        return (
          <Box flexDirection="column" borderStyle="round" borderColor={color} paddingX={1} flexGrow={1}>
            <Text bold color={color}>
              {ALERT_TITLE[b.type]}
            </Text>
            {b.lines.map((line, j) => (
              <Text key={`${k}-alert-${j}`} color={p.text}>
                {spans(line, `${k}-alert-${j}`, p.text)}
              </Text>
            ))}
          </Box>
        )
      }
      case 'quote':
        return (
          // The terminal's margin is the markdown's own `>`, so a selection copies a quote.
          <Box flexDirection="column" paddingLeft={e.surface === 'terminal' ? 0 : 2}>
            {b.lines.map((line, j) => (
              <Text key={`${k}-quote-${j}`} italic color={p.muted}>
                {e.surface === 'terminal' ? '> ' : ''}
                {spans(line, `${k}-quote-${j}`, p.muted)}
              </Text>
            ))}
          </Box>
        )
      case 'code': {
        const chart = charts && b.lang === 'mermaid' && b.isClosed ? chartTree($, e, p, b.code, width, k) : null
        if (chart) return chart
        // A diff fence: the diff card on the desktop, its lines in green and red on the
        // terminal; both with a second copy of the code after the change.
        const diff = (b.lang === 'diff' || b.lang === 'patch') && b.isClosed ? diffFence(b.code) : null
        const extra = diff ? { label: 'Copy new', text: newSide(diff) } : undefined
        if (e.surface === 'terminal') return codeLines($, e, p, b.lang, b.code, k, extra)
        // The desktop's own block for a shell fence (its Run button), and for a card too big to draw.
        const own = <Markdown text={fenceOf(b.lang, b.code)} />
        if (diff) return cardTree($, e, diffSvg(diff, diff.path || 'diff', p, width), b.code, k, extra) ?? own
        return SHELLS.has(b.lang) ? own : (cardTree($, e, codeSvg(b.lang, b.code, p, width), b.code, k) ?? own)
      }
      case 'rule':
        return <Text color={p.muted}>{'─'.repeat(Math.max(1, Math.min(columns - 4, 80)))}</Text>
      case 'table': {
        // A card on the desktop (the app's own table when too big for one), an outlined grid on the terminal.
        const table = tableOf(b.text)
        if (e.surface === 'terminal') return tableGrid($, e, p, table, b.text, k)
        return cardTree($, e, tableSvg(table, p, width), b.text, k) ?? <Markdown text={b.text} />
      }
    }
  }
  // A blank line between blocks, none between the items of one list.
  return blocks.map((b, i) => (
    <Box key={`block-${i}`} marginTop={i > 0 && !(b.kind === 'item' && blocks[i - 1]?.kind === 'item') ? 1 : 0}>
      {draw(b, `block-${i}`, i)}
    </Box>
  ))
}


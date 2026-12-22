import type { EngineInterface, RenderInput } from 'claude-code'

import type { Activity, CallKind, ChipId, StatusData } from '../types'
import type { ActivityView } from './activity'
import { CALL_ROWS, callsSvg, chartSvg, contextRow, heroAlt, heroRows, heroSvg, kindColor, SVG_ROWS, TAG, tilesAlt, tilesSvg, timelineRow, turnLabel } from './activity'
import type { Colors, Row, TextSpan } from './format'
import { barPx, barSpans, barSvg, callRowOf, chipBarWidth, chunks, ellipsis, isBar, statusChips, wave, waveSvg } from './format'

// What the chips, the popup and the Activity page draw. The engine follows `$` into another
// file only through a `function` declaration, so every function here that takes `$` is one.

const LOADER_PX = 120 // the desktop loader's width, in CSS pixels
const LOADER_CELLS = 12 // the terminal loader's width at most

export type StatusSite = RenderInput<'PromptHint'> | RenderInput<'AbovePrompt'>
export type PaneInput = RenderInput<'Pane'>
type Site = StatusSite | PaneInput

// What the Activity page's buttons do: the hooks' file writes the values they change.
export type Presses = { turn: (n: number | null) => unknown; kind: (k: CallKind | 'all') => unknown; more: () => unknown; copy: () => unknown }

// A span of text, as a chip, a row or the Activity page draws it.
function spanText($: EngineInterface, e: Site, sp: TextSpan, key: string) {
  const { Text } = $.ui.resolve(e)
  return <Text key={key} color={sp.color} dimColor={sp.dim} bold={sp.bold}>{sp.text}</Text>
}

// A row: its spans cut to fit (in `width` when given), what sits at its right after them.
function rowView($: EngineInterface, e: Site, row: Row, key: string, width?: number) {
  const { Box, Text } = $.ui.resolve(e)
  const spans = <Text wrap="truncate-end">{row.spans.map((sp, i) => spanText($, e, sp, `${key}-${i}`))}</Text>
  return (
    <Box key={key} justifyContent="space-between" columnGap={1}>
      {width === undefined ? spans : <Box width={width}>{spans}</Box>}
      {row.right ? spanText($, e, row.right, `${key}-right`) : null}
    </Box>
  )
}

// The chips as a tree. The desktop: one row, the bars as images (its font sets the
// segment glyphs at odd heights), wide gaps between the chips. The terminal: a spaced
// row of text. Both wrap when the row is short.
export function drawChips($: EngineInterface, e: StatusSite, data: StatusData, now: number, total: number, colors: Colors, shown: readonly ChipId[]) {
  const { Box, Text } = $.ui.resolve(e)
  const isTerminal = e.surface === 'terminal'
  const chips = statusChips(data, now, chipBarWidth(total), colors, isTerminal, shown)
  // Svg is not in the terminal's table: resolved only off it.
  const Svg = e.surface === 'terminal' ? null : $.ui.resolve(e).Svg
  return (
    <Box flexWrap="wrap" columnGap={isTerminal ? 2 : 3} rowGap={isTerminal ? 0 : 1}>
      {chips.map(({ id, cell }, c) => (
        <Box key={`ashpack-chip:${id}`} alignItems="center">
          {cell.map((sp, i) => {
            const key = `cell-${c}-${i}`
            if (!isBar(sp)) return spanText($, e, sp, key)
            if (isTerminal || !Svg) return <Text key={key}>{barSpans(sp).map((t, j) => spanText($, e, t, `${key}-${j}`))}</Text>
            return <Svg key={key} source={barSvg(sp.bar, sp.width, sp.color)} alt={`${Math.round(sp.bar)}%`} width={barPx(sp.width)} height={7} />
          })}
        </Box>
      ))}
    </Box>
  )
}

// The running section's loader: redrawn per frame on the terminal; an SVG that
// animates itself elsewhere, so the desktop never redraws for it.
export function loader($: EngineInterface, e: RenderInput<'AbovePrompt'>, f: number, cells: number, color: string) {
  if (e.surface !== 'terminal') {
    const { Svg } = $.ui.resolve(e)
    return <Svg key="loader" source={waveSvg(color, LOADER_PX)} alt="Working" />
  }
  const { Text } = $.ui.resolve(e)
  return <Text key="loader" color={color}>{wave(f, Math.min(cells, LOADER_CELLS))}</Text>
}

// The kinds of the turn in view as filters for its calls (All first); the one on, bright. On
// the terminal each has a key: its card's letter, `l` for All.
function callFilters($: EngineInterface, e: PaneInput, v: ActivityView, on: Presses) {
  const { Box, Button } = $.ui.resolve(e)
  if (!v.shown || v.kinds.length === 0) return null
  const all = { id: 'all' as const, label: `All ${v.shown.calls.length}`, hotkey: 'l' }
  return (
    <Box key="activity-filters" flexWrap="wrap" columnGap={2}>
      {[all, ...v.kinds.map(k => ({ id: k.kind, label: `${k.label} ${k.count}`, hotkey: k.hotkey }))].map(k => (
        <Button key={`filter-${k.id}`} plain {...(e.surface === 'terminal' ? { hotkey: k.hotkey } : {})} dimColor={k.id !== v.kind} label={k.label} onPress={() => on.kind(k.id)} />
      ))}
    </Box>
  )
}

// The calls before the ones listed, as a button that lists CALL_ROWS more.
function moreCalls($: EngineInterface, e: PaneInput, v: ActivityView, on: Presses) {
  const { Button } = $.ui.resolve(e)
  const label = `+ ${v.earlier} earlier · show ${Math.min(CALL_ROWS, v.earlier)} more`
  return v.earlier > 0 ? <Button key="activity-more" plain dimColor label={label} onPress={on.more} /> : null
}

// Every kept turn, the newest first, each a button that brings it into view.
function turnRows($: EngineInterface, e: PaneInput, v: ActivityView, on: Presses, chars: number) {
  const { Box, Button } = $.ui.resolve(e)
  return (
    <Box key="activity-turns" flexDirection="column">
      {[...v.bars].reverse().map(b => {
        const isLive = 'isLive' in b
        const mark = b.n === v.shown?.n ? '▸' : isLive ? '●' : ' '
        return <Button key={`turn-${b.n}`} plain dimColor={b.n !== v.shown?.n} label={`${mark} ${turnLabel({ ...b, ms: isLive ? undefined : b.ms }, chars - 2)}`} onPress={() => on.turn(isLive ? null : b.n)} />
      })}
    </Box>
  )
}

function activityBack($: EngineInterface, e: PaneInput, on: Presses) {
  const { Button } = $.ui.resolve(e)
  return <Button key="activity-now" plain {...(e.surface === 'terminal' ? { hotkey: 'b' } : {})} label="← Back to now" onPress={() => on.turn(null)} />
}

// Copies the turn in view as markdown.
function copySummary($: EngineInterface, e: PaneInput, v: ActivityView, on: Presses) {
  const { Button } = $.ui.resolve(e)
  return v.shown ? <Button key="activity-copy" plain dimColor {...(e.surface === 'terminal' ? { hotkey: 'y' } : {})} label="Copy summary" onPress={on.copy} /> : null
}

// The desktop: SVG cards (the head, the calls, the tiles, the chart), the filters and the
// turns as buttons between them, since a drawing takes no presses. The cards take no size:
// each is its markup's own, shrunk to fit a narrower pane. A long list of calls is several
// cards, each small enough for the desktop to draw.
export function activityDesktop($: EngineInterface, e: PaneInput, v: ActivityView, on: Presses, w: number) {
  if (e.surface === 'terminal') return null
  const { Box, Svg, Text } = $.ui.resolve(e)
  return (
    <Box key="ashpack-page:Activity" flexDirection="column" rowGap={1}>
      {v.pick !== null ? activityBack($, e, on) : null}
      <Svg key="activity-hero" source={heroSvg(v.shown, v.c, w).source} alt={heroAlt(v.shown)} />
      {copySummary($, e, v, on)}
      {callFilters($, e, v, on)}
      {moreCalls($, e, v, on)}
      {chunks(v.calls, SVG_ROWS).map((part, i) => (
        <Svg key={`activity-calls-${i}`} source={callsSvg(part, 0, v.c, w).source} alt={part.map(x => `${x.state} ${x.kind} ${ellipsis(x.target, 60)}`).join('; ')} />
      ))}
      <Text key="activity-session-head" bold>This session</Text>
      <Svg key="activity-tiles" source={tilesSvg(v.tiles, v.context, v.c, w).source} alt={tilesAlt(v.tiles)} />
      {v.bars.length > 0 ? <Svg key="activity-chart" source={chartSvg(v.bars, v.c, w, v.pick).source} alt={`${v.bars.length} turns`} /> : null}
      {turnRows($, e, v, on, Math.floor(w / 7.5))}
    </Box>
  )
}

// The terminal: the same page in text, the head in a rounded box.
export function activityTerminal($: EngineInterface, e: PaneInput, v: ActivityView, on: Presses, cols: number) {
  const { Box, Text } = $.ui.resolve(e)
  const hero = heroRows(v.shown, v.now, cols - 4, v.c)
  return (
    <Box key="ashpack-page:Activity" flexDirection="column" rowGap={1}>
      {v.pick !== null ? activityBack($, e, on) : null}
      <Box key="activity-hero" flexDirection="column" borderStyle="round" borderColor={hero.tone} paddingX={1}>
        {hero.rows.map((row, i) => rowView($, e, row, `hero-${i}`))}
      </Box>
      {copySummary($, e, v, on)}
      {callFilters($, e, v, on)}
      {v.calls.length > 0 ? (
        <Box key="activity-calls" flexDirection="column">
          {moreCalls($, e, v, on)}
          {v.calls.map(call => rowView($, e, callRowOf(call, v.c, { text: `${TAG[call.kind].padEnd(5)} `, color: kindColor(call.kind, v.c) }), `call-${call.id}`, Math.max(10, cols - 8)))}
        </Box>
      ) : null}
      <Text bold>This session</Text>
      <Box key="activity-tiles" flexWrap="wrap" rowGap={1}>
        {v.tiles.map(t => (
          <Box key={`tile-${t.label}`} flexDirection="column" width={Math.floor(cols / 3)}>
            <Text dimColor>
              {t.label.toUpperCase()}
              {t.sub ? <Text color={t.sub.color}>{` ${t.sub.text}`}</Text> : null}
            </Text>
            <Text bold>{t.value.map((sp, i) => spanText($, e, sp, `v-${t.label}-${i}`))}</Text>
          </Box>
        ))}
      </Box>
      {v.context !== undefined ? rowView($, e, { spans: contextRow(Math.round(v.context), cols, v.c) }, 'activity-context') : null}
      {v.bars.length > 0 ? rowView($, e, { spans: timelineRow(v.bars, cols, v.c, v.pick) }, 'activity-timeline') : null}
      {turnRows($, e, v, on, cols)}
    </Box>
  )
}

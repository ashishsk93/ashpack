import { atom, memberOf, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderInput } from 'claude-code'

import type { SharedPalette } from '../types'
import { parseBlocks } from './markdown'
import { CHARTS_NOTE, withBlock } from './reply'
import { cardWidth, diffOf, diffSvg, shellOf, shellText, terminalSvg } from './cards'
import type { Palette, Skin } from './skins'
import { cardLayout, duration, isLightTheme, kindOf, OFF, paletteOf, pick, pixelRows, pixelSvg, pixelWidth, SKINS, skinById, stateColor, targetOf, themeFor, toolLabel } from './skins'
import type { Active } from './draw'
import { copyText, replyBlocks, toolRowTree, groupRowTree, cardTree } from './draw'

// AshPack Skins. Recolors the prompt, the replies, tool rows, spinner words and turn
// footer in a skin's colors. On the desktop app (any surface but the terminal) it also
// draws tool rows and group rows (a line icon, the target, lines changed, time taken),
// edits as diff cards, shell output in a terminal card, and code and tables as cards.
// On both, a ```mermaid fence draws as a chart. The terminal keeps plain rows and Claude
// Code's own diffs and output. The picker is a page of the AshPack drawer (`/skin` opens
// it there), or a pane of its own without AshPack. Dark or light picks the palette and
// Claude Code's theme. What the model reads and the stored conversation are untouched.

const PANE = 'ashpack-skins' // the picker's own pane, for sessions without AshPack
const DRAWER = 'ashpack' // the AshPack drawer's pane, where the picker is a page
const ASHPACK = 'ashpack@ashpack'
const SKIN_KEY = 'skin' // $.store keys: the picked skin, whether skins are on, dark or light
const ON_KEY = 'on'
const MODE_KEY = 'mode'
const CHARTS_KEY = 'charts'
const DEFAULT_SKIN = SKINS[0]?.id ?? ''
const HOTKEYS = '123456789abcdefg'
const CARD_GAP = 2
const MAX_PROMPT = 4000 // a longer paste keeps Claude Code's folding
const MAX_REPLY = 20_000 // a longer reply keeps Claude Code's drawing
const BANNER = 'ASHPACK SKINS'
const SHORT_BANNER = 'SKINS'
const BANNER_PX = 6 // the desktop banner's pixel, in CSS pixels

// Only a person's own typing becomes a skinned prompt row.
const TYPED = new Set(['composer', 'bridge', 'sdk'])

const chosen = atom({ plugin: 'ashpack-skins', key: 'skin' } as const, DEFAULT_SKIN)
const isOn = atom({ plugin: 'ashpack-skins', key: 'isOn' } as const, true)
const isLight = atom({ plugin: 'ashpack-skins', key: 'isLight' } as const, false)
const hasImages = atom({ plugin: 'ashpack-skins', key: 'images' } as const, false)
const callOf = atom({ plugin: 'ashpack-skins', key: 'call' } as const, null as { ms: number; command: string } | null) // per tool call, once it ends
const sharedAccent = atom({ plugin: 'ashpack-skins', key: 'accent' } as const, '') // read by AshPack's loader
const sharedPalette = atom({ plugin: 'ashpack-skins', key: 'palette' } as const, null as SharedPalette | null) // read by ashpack-status
const chartsOn = atom({ plugin: 'ashpack-skins', key: 'charts' } as const, true)

// Whether this conversation's Claude has had the note; a reload sends it again.
let chartsNoted = false
// The markdown of the replies the desktop has drawn, by row id, for its right-click menu: a
// message may draw several blocks under one id. The latest MAX_REPLIES. A reload forgets those not drawn again.
const replies = new Map<string, string[]>()
const MAX_REPLIES = 500
const keepReply = (id: string, text: string): void => {
  const blocks = withBlock(replies.get(id) ?? [], text)
  replies.delete(id) // set again, so it counts as the latest
  replies.set(id, blocks)
  const [oldest] = replies.keys()
  if (replies.size > MAX_REPLIES && oldest !== undefined) replies.delete(oldest)
}
const EDITS = new Set(['Edit', 'Write', 'MultiEdit'])
const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])

// ashpack-status' compact mode hides tool rows: skins step aside for them, whatever the
// plugin order. The spinner stays the skin's. Read while drawing, so a flip redraws them.
const COMPACT = { plugin: 'ashpack-status', key: 'compact' } as const

async function isCompact($: EngineInterface): Promise<boolean> {
  const held = await $.state.get(COMPACT as never).catch(() => undefined)
  return held?.value === true
}

async function active($: EngineInterface): Promise<Active | null> {
  const [id, skinsOn, light] = await Promise.all([read($, chosen), read($, isOn), read($, isLight)])
  const skin = skinsOn ? skinById(id) : undefined
  return skin ? { skin, p: paletteOf(skin, light) } : null
}

// The setters below write a value only when it changed: each write redraws every reader,
// and on the desktop lays the transcript out again. (The engine's scan needs each atom named
// at its read and update, so the check is spelled out at each.)

// Other mods wear the active skin: the host its accent, the status chips and popup its palette.
async function shareAccent($: EngineInterface): Promise<void> {
  const a = await active($)
  const accent = a?.p.accent ?? ''
  const palette: SharedPalette | null = a
    ? { ok: a.p.green, warn: a.p.yellow, hot: a.p.red, accent: a.p.accent, blue: a.p.blue, muted: a.p.muted, bg: a.p.bg, text: a.p.text, cyan: a.p.cyan, pink: a.p.pink, purple: a.p.purple }
    : null
  if ((await read($, sharedAccent)) !== accent) await update($, sharedAccent, () => accent)
  if (JSON.stringify(await read($, sharedPalette)) !== JSON.stringify(palette)) await update($, sharedPalette, () => palette)
}

async function load($: EngineInterface): Promise<void> {
  const [stored, storedOn, mode, storedCharts] = await Promise.all([$.store.get(SKIN_KEY), $.store.get(ON_KEY), $.store.get(MODE_KEY), $.store.get(CHARTS_KEY)])
  await update($, chartsOn, () => storedCharts !== false)
  // 0.1.0 stored 'off' as the skin itself.
  await update($, chosen, () => (typeof stored === 'string' && skinById(stored) ? stored : DEFAULT_SKIN))
  await update($, isOn, () => (typeof storedOn === 'boolean' ? storedOn : stored !== OFF))
  if (mode === 'light' || mode === 'dark') await update($, isLight, () => mode === 'light')
  else await followTheme($)
  await shareAccent($)
}

const themeOf = async ($: EngineInterface): Promise<unknown> => (await $.config.list()).find(r => r.key === 'theme')?.value

// The person changed Claude Code's theme (/theme): the skin's mode follows it.
async function followTheme($: EngineInterface): Promise<void> {
  const light = isLightTheme(await themeOf($))
  if ((await read($, isLight)) !== light) await update($, isLight, () => light)
  await $.store.set(MODE_KEY, light ? 'light' : 'dark')
  await shareAccent($)
}

// Dark or light: the skin's palette, and Claude Code's own theme to match. Setting the theme
// comes back through this mod's own `config.set` hook, which then finds nothing to change.
async function setLight($: EngineInterface, light: boolean): Promise<void> {
  if ((await read($, isLight)) !== light) await update($, isLight, () => light)
  await $.store.set(MODE_KEY, light ? 'light' : 'dark')
  await shareAccent($)
  const theme = await themeOf($)
  const wanted = themeFor(theme, light)
  if (wanted === theme) return
  const result = await $.config.set({ key: 'theme', value: wanted })
  if (result.deny !== undefined) $.ui.log(`ashpack-skins: theme stays ${String(theme)}: ${result.deny}`, { to: 'debug' })
}

async function setOn($: EngineInterface, value: boolean): Promise<void> {
  if ((await read($, isOn)) !== value) await update($, isOn, () => value)
  await $.store.set(ON_KEY, value)
  await shareAccent($)
}

async function setCharts($: EngineInterface, value: boolean): Promise<void> {
  if ((await read($, chartsOn)) !== value) await update($, chartsOn, () => value)
  await $.store.set(CHARTS_KEY, value)
}

// Picking a skin turns skins on.
async function choose($: EngineInterface, id: string): Promise<void> {
  if ((await read($, chosen)) !== id) await update($, chosen, () => id)
  await $.store.set(SKIN_KEY, id)
  await setOn($, true)
}

// The picker: the AshPack drawer's Skins page, or its own pane without AshPack.
async function openPicker($: EngineInterface): Promise<void> {
  const settings = await $.settings.read()
  const hasDrawer = (settings.enabledPlugins as Record<string, unknown> | undefined)?.[ASHPACK] === true
  if (hasDrawer) {
    // A command hook may not run another command (it would wait on itself): hand off just after.
    $.clock.after(0, () => void $.command.run({ command: 'ashpack', args: 'skins' }).catch(err => $.ui.log(`ashpack-skins: ${String(err)}`, { to: 'debug' })))
    return
  }
  await $.ui.open({ id: PANE, title: 'Skins', focus: true, closeOnEscape: true })
}

// One small mock of a turn in the skin's colors, on its own background. The title and
// the whole mock are buttons that pick it.
function card($: EngineInterface, e: RenderInput<'Pane'>, skin: Skin, index: number, width: number, isPicked: boolean, isOnNow: boolean, light: boolean) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const p = paletteOf(skin, light)
  const pickIt = () => choose($, skin.id)
  const hotkey = HOTKEYS[index]
  // Each line of the mock as colored spans.
  const lines: [string, string, boolean?][][] = [
    [[p.accent, 'fix the login bug']],
    [[p.blue, 'Read', true], [p.muted, ' src/auth.ts']],
    [[p.yellow, 'Edit', true], [p.muted, ' auth.ts '], [p.green, '+4 '], [p.red, '−1']],
    [[p.green, 'Bash', true], [p.muted, ' npm test']],
    [[p.accent, `${skin.words[0]}…`]],
  ]
  const spans = (line: [string, string, boolean?][], r: number, end: string) =>
    line.map(([color, text, bold], i) => (
      <Text key={`${skin.id}-${r}-${i}`} color={color} bold={bold}>
        {i === line.length - 1 ? text + end : text}
      </Text>
    ))
  const mark = isPicked ? (isOnNow ? 'in use' : 'off') : ''
  const pickButton = <Button key={`skin-${skin.id}`} plain {...(hotkey ? { hotkey } : {})} label={skin.label} onPress={pickIt} />
  const frame = { flexDirection: 'column', borderStyle: 'round', borderColor: isPicked ? p.accent : p.muted, backgroundColor: p.bg, paddingX: 1 } as const
  // The terminal: the title inside the card, and the whole mock one button.
  if (e.surface === 'terminal') {
    return (
      <Box key={`card-${skin.id}`} width={width} {...frame}>
        <Box justifyContent="space-between">
          {pickButton}
          <Text color={isOnNow ? p.green : p.muted}>{mark}</Text>
        </Box>
        <Button key={`mock-${skin.id}`} plain onPress={pickIt}>
          {lines.flatMap((line, r) => spans(line, r, r < lines.length - 1 ? '\n' : ''))}
        </Button>
      </Box>
    )
  }
  // The desktop draws its buttons in its own colors, unreadable on a dark card, and a
  // Button holding Text as nothing: the title button sits above the card, the mock is text.
  return (
    <Box key={`card-${skin.id}`} flexDirection="column" width={width}>
      <Box justifyContent="space-between">
        {pickButton}
        <Text bold>{mark}</Text>
      </Box>
      <Box key={`mock-${skin.id}`} {...frame}>
        {lines.map((line, r) => (
          <Text key={`${skin.id}-line-${r}`} wrap="truncate-end">
            {spans(line, r, '')}
          </Text>
        ))}
      </Box>
    </Box>
  )
}

// The pane's pixel-art title, each letter in a color of the picked skin; a narrow pane gets the short one.
// The terminal draws it in half blocks; the desktop as an SVG, since it spaces text lines apart.
function banner($: EngineInterface, e: RenderInput<'Pane'>, p: Palette, columns: number) {
  const word = pixelWidth(BANNER) <= columns ? BANNER : SHORT_BANNER
  const colors = [p.accent, p.pink, p.purple, p.blue, p.cyan, p.green, p.yellow]
  if (e.surface !== 'terminal') {
    const { Svg } = $.ui.resolve(e)
    return <Svg key="banner" source={pixelSvg(word, colors, BANNER_PX)} alt={word} />
  }
  const { Box, Text } = $.ui.resolve(e)
  return (
    <Box key="banner" flexDirection="column">
      {pixelRows(word).map((letters, r) => (
        <Text key={`banner-${r}`} wrap="truncate-end">
          {letters.map((glyph, i) => (
            <Text key={`px-${r}-${i}`} color={colors[i % colors.length]}>
              {i === 0 ? glyph : ` ${glyph}`}
            </Text>
          ))}
        </Text>
      ))}
    </Box>
  )
}

// The picker: the banner, the switches (on/off, dark/light, charts), then a card per skin, a few to a row.
async function skinsPage($: EngineInterface, e: RenderInput<'Pane'>, columns: number) {
  const [id, skinsOn, light, charts] = await Promise.all([read($, chosen), read($, isOn), read($, isLight), read($, chartsOn)])
  const { Box, Button, Text } = $.ui.resolve(e)
  const { perRow, width } = cardLayout(columns, CARD_GAP)
  const rows = Array.from({ length: Math.ceil(SKINS.length / perRow) }, (_, r) => SKINS.slice(r * perRow, (r + 1) * perRow))
  const picked = skinById(id) ?? SKINS[0]
  return (
    <Box flexDirection="column" alignItems="center" rowGap={1}>
      {picked ? banner($, e, paletteOf(picked, light), columns) : null}
      <Box columnGap={3}>
        <Button key="skin-toggle" plain hotkey="0" label={skinsOn ? 'Skins on' : 'Skins off'} onPress={() => setOn($, !skinsOn)} />
        <Button key="skin-mode" plain hotkey="m" label={light ? 'Light' : 'Dark'} onPress={() => setLight($, !light)} />
        <Button key="skin-charts" plain label={charts ? 'Charts on' : 'Charts off'} onPress={() => setCharts($, !charts)} />
        <Text dimColor>{skinsOn ? picked?.label : "Claude Code's own"}</Text>
      </Box>
      {rows.map((row, r) => (
        <Box key={`cards-${r}`} columnGap={CARD_GAP}>
          {row.map((skin, c) => card($, e, skin, r * perRow + c, width, skin.id === picked?.id, skinsOn, light))}
        </Box>
      ))}
      <Text dimColor>Click a card or press its key</Text>
    </Box>
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'skin',
      description: 'Pick a skin in the AshPack drawer, or /skin <name | on | off | dark | light | charts on | charts off>',
      argumentHint: `[${[...SKINS.map(s => s.id), 'on', OFF, 'dark', 'light', 'charts on', 'charts off'].join(' | ')}]`,
      immediate: true,
    })
    await load($)
    return next(e)
  })

  // Not classic.SessionStart or prompt.compose: a Team org's built-in cc-plugin-sec-default runs
  // first and sends both past every installed plugin.
  // /clear and /resume reset $.state to its defaults and skip session.start; load once the reset is done.
  on('session.end', ($, e, next) => {
    if (e.reason === 'clear' || e.reason === 'resume') {
      chartsNoted = false
      $.clock.after(0, () => void load($).catch(err => $.ui.log(`ashpack-skins: ${String(err)}`, { to: 'debug' })))
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // While a skin draws charts, Claude hears once per conversation that ```mermaid fences draw
  // (never headless, with nothing to draw on).
  on('prompt.submit', async ($, e, next) => {
    if (chartsNoted || e.command || e.isMeta || !(await read($, chartsOn)) || !(await active($))) return next(e)
    if ((await $.session.surfaces()).length === 0) return next(e)
    chartsNoted = true
    return next({ ...e, context: [...(e.context ?? []), CHARTS_NOTE] })
  }).catch(($, e, next) => next(e))

  on('config.set', async ($, e, next) => {
    const result = await next(e)
    if (e.key === 'theme' && result.deny === undefined) await followTheme($)
    return result
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'skin' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === '') {
      await openPicker($)
      return {}
    }
    if (arg === 'dark' || arg === 'light') {
      await setLight($, arg === 'light')
      return { text: `Skins: ${arg}.` }
    }
    const charts = /^charts(?:\s+(on|off))?$/.exec(arg)
    if (charts) {
      const value = charts[1] ? charts[1] === 'on' : !(await read($, chartsOn))
      await setCharts($, value)
      return { text: value ? 'Charts on: ```mermaid fences draw as charts.' : 'Charts off: ```mermaid fences stay code.' }
    }
    if (arg === 'on' || arg === OFF) {
      await setOn($, arg === 'on')
      return { text: arg === 'on' ? 'Skins on.' : "Skins off: Claude Code's own drawing." }
    }
    const skin = SKINS.find(s => s.id === arg || s.label.toLowerCase() === arg)
    if (!skin) return { text: `No skin "${arg}". Skins: ${SKINS.map(s => s.id).join(', ')}; or on, off.` }
    await choose($, skin.id)
    return { text: `Skin: ${skin.label}.` }
  })

  // The Skins page of the AshPack drawer: drawn after the pages of the mods beneath.
  // The drawer is the host's pane: `plugin: '*'`, as a hook naming no plugin hears its own panes alone.
  on('ui.render', { component: 'Pane', requestId: DRAWER, plugin: '*' }, async ($, e, next) => {
    const below = await next(e)
    const { Box } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {below}
        <Box key="ashpack-page:Skins" flexDirection="column">
          {await skinsPage($, e, e.props.bodyColumns - 2)}
        </Box>
      </Box>
    )
  })

  // Without AshPack the picker is a pane of its own.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => skinsPage($, e, e.props.bodyColumns))

  // Notes which prompts carried images, so their row keeps Claude Code's drawing of them.
  on('session.append', { door: 'prompt' }, async ($, e, next) => {
    const stored = await next(e)
    if (stored.uuid !== undefined && e.message.content.some(b => b.type === 'image')) {
      await update($, memberOf(hasImages, { requestId: stored.uuid }), () => true)
    }
    return stored
  }).catch(($, e, next) => next(e))

  // Your prompt in the skin's colour, in a rounded outline sized to what you typed.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const a = await active($)
    if (!a || !TYPED.has(e.props.origin.kind) || e.props.text.length > MAX_PROMPT || (await read($, memberOf(hasImages, e)))) {
      return next(e)
    }
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column" alignItems="flex-start" marginY={1}>
        <Box borderStyle="round" borderColor={a.p.muted} paddingX={1} flexShrink={1}>
          <Text color={a.p.text}>{e.props.text}</Text>
        </Box>
      </Box>
    )
  })

  // Times each call a skin draws a row for, and keeps a shell call's command for its terminal
  // card: one write once it ends (a call the engine abandons mid-way may lose both). None
  // while only the terminal draws, which shows neither.
  on('tool.call', async ($, e, next) => {
    if (!kindOf(e.tool) || !(await $.session.surfaces()).some(s => s !== 'terminal')) return next(e)
    const { command } = e as { command?: unknown }
    const startedAt = await $.clock.now()
    try {
      return await next(e)
    } finally {
      const ms = (await $.clock.now()) - startedAt
      await update($, memberOf(callOf, { requestId: e.tool_use_id }), () => ({ ms, command: SHELL_TOOLS.has(e.tool) && typeof command === 'string' ? command : '' }))
    }
  }).catch(($, e, next) => next(e))

  // A tool row: on the desktop its icon, the tool, its target, lines changed and time
  // taken; on the terminal the tool and its target.
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if (await isCompact($)) return next(e)
    const kind = kindOf(e.props.tool)
    const a = kind ? await active($) : null
    if (!kind || !a) return next(e)
    const { p } = a
    const target = targetOf(e.props.tool, e.props.input, await $.session.cwd())
    if (e.surface !== 'terminal') {
      const ms = (await read($, memberOf(callOf, e)))?.ms
      const diff = diffOf(e.props.output)
      const meta = { ...(ms !== undefined && !e.props.isRunning ? { ms } : {}), ...(diff ? { added: diff.added, removed: diff.removed } : {}) }
      return toolRowTree($, e, p, kind, target, meta)
    }
    const { Text } = $.ui.resolve(e)
    const labelColor = stateColor(p, kind, e.props)
    return (
      <Text wrap="truncate-end">
        <Text color={labelColor} bold>
          {toolLabel(e.props.tool)}
        </Text>
        {target ? <Text color={p.muted}> {target}</Text> : null}
        {e.props.isInterrupted ? <Text color={p.muted}> · interrupted</Text> : null}
      </Text>
    )
  })

  // A run of calls folded into one line: our row on the desktop, Claude Code's on the terminal.
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    if (e.surface === 'terminal' || e.props.isExpanded || (await isCompact($))) return next(e)
    const a = await active($)
    return (a && groupRowTree($, e, a.p)) ?? next(e)
  })

  // On the desktop, an edit's result as a diff card and a shell command's in a terminal
  // card (a failed one too). The terminal keeps Claude Code's own diff and output.
  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    if (e.surface === 'terminal' || (await isCompact($))) return next(e)
    const a = await active($)
    if (!a) return next(e)
    const width = cardWidth(e.viewport?.columns)
    const diff = EDITS.has(e.props.tool) && !e.props.isErrored ? diffOf(e.props.output) : null
    if (diff) {
      const path = targetOf('Edit', { file_path: diff.path }, await $.session.cwd())
      const card = diffSvg(diff, path, a.p, width)
      return cardTree($, e, card, card.alt, e.requestId) ?? next(e)
    }
    const shell = SHELL_TOOLS.has(e.props.tool) ? shellOf(e.props.output, (await read($, memberOf(callOf, e)))?.command ?? '', e.props.isErrored) : null
    if (!shell) return next(e)
    return cardTree($, e, terminalSvg(shell, a.p, width), shellText(shell), e.requestId) ?? next(e)
  })

  // A reply in the skin's colors, block by block. A summary row keeps Claude Code's.
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface === 'desktop' && !e.props.isSummary) keepReply(e.requestId, e.props.text)
    const a = await active($)
    if (!a || e.props.isSummary || e.props.text.length > MAX_REPLY) return next(e)
    const { Box } = $.ui.resolve(e)
    return (
      <Box flexDirection="column" flexGrow={1} flexShrink={1}>
        {replyBlocks($, e, a, parseBlocks(e.props.text), await read($, chartsOn))}
      </Box>
    )
  })

  // The desktop's right-click menu on a reply: its markdown, whole, where a selection of the
  // drawing loses the marks and the indents.
  on('ui.render', { component: 'ContextMenu' }, ($, e, next) => {
    const text = e.props.row?.component === 'AssistantMessage' ? replies.get(e.props.row.requestId)?.join('\n\n') : undefined
    if (text === undefined) return next(e)
    const { Button } = $.ui.resolve(e)
    return <Button key="copy-markdown" label="Copy as markdown" onPress={() => copyText($, e, text)} />
  }).catch(($, e, next) => next(e))

  // The spinner has no wave of its own (AshPack's popup keeps one). In the desktop app a live
  // run of tool calls draws the app's own row (orange dots) whatever a mod answers, so a
  // skinned spinner there flipped back and forth: the app keeps its own. The terminal keeps
  // Claude Code's line and says the skin's word.
  on('ui.render', { component: 'Spinner' }, async ($, e, next) => {
    const a = e.surface === 'terminal' && e.props.message === null ? await active($) : null
    return a ? next({ ...e, props: { ...e.props, word: pick(a.skin.words, e.props.word) } }) : next(e)
  })

  on('ui.render', { component: 'TurnDuration' }, async ($, e, next) => {
    const a = await active($)
    if (!a) return next(e)
    const { Text } = $.ui.resolve(e)
    return (
      <Text color={a.p.muted}>
        {pick(a.skin.done, e.props.word)} for {duration(e.props.durationMs)}
      </Text>
    )
  })
}

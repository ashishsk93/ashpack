# Give your mod a place in AshPack

AshPack is a host. It owns one shared space so that mods do not each take one of their own:

- **The drawer**: a side panel with a tab per mod. Click `◆ AshPack ▸` in the footer, or run `/ashpack <page>`.

A mod joins with a keyed Box. There is nothing to import: mods run in sandboxes of their own, and the host only reads the trees that the mods beneath it draw.

## A page in the drawer

Hook the drawer's pane (id `ashpack`), keep the tree of the mods beneath you, and add one Box keyed `ashpack-page:<Label>`:

```tsx
on('ui.render', { component: 'Pane', requestId: 'ashpack', plugin: '*' }, async ($, e, next) => {
  const below = await next(e) // the pages of the mods after yours
  const { Box, Text } = $.ui.resolve(e)
  return (
    <Box flexDirection="column">
      {below}
      <Box key="ashpack-page:Hello" flexDirection="column">
        <Text>Your page: any tree, Buttons included.</Text>
      </Box>
    </Box>
  )
})
```

The label is the tab. The host draws the page when its tab is open; its Buttons run your own handlers. Always return `below`, or the pages of the mods after yours are lost. Keep `plugin: '*'`: the drawer is the host's pane, and since Claude Code 2.1.332 a pane hook that names no plugin hears only the panes its own plugin opened. `/ashpack hello` opens the drawer on your page.

### Draw only while your tab is open

The drawer runs every mod's page hook each time it redraws, whichever tab is open. A page that reads live state (a turn's progress, a timer) then redraws the whole drawer while another tab is up. The host keeps the tab in view as its own state, `{ plugin: 'ashpack', key: 'page' }`: the page's id, which is its label lower-cased (`hello`), or `home`. Read it, and while your tab is hidden return your keyed Box alone, so the host still lists the tab:

```tsx
// Another mod's state is not in your types: read it as unknown.
const shown: unknown = (await $.state.get({ plugin: 'ashpack', key: 'page' } as never).catch(() => undefined))?.value
const page = shown === 'hello' ? <Box key="ashpack-page:Hello">{await drawHello($, e)}</Box> : <Box key="ashpack-page:Hello" />
```

Reading the host's state while drawing subscribes your page to it, so the page draws in full when its tab opens. Catch your own page's errors and return the keyed Box: a hook that throws costs the drawer every page beneath it.

## Without the host

The page is a plain tree, so a mod draws the same without AshPack: the page can go in a pane of the mod's own. Read `enabledPlugins["ashpack@ashpack"]` with `$.settings.read()` to tell the two apart:

```tsx
const hasHost = (settings.enabledPlugins as Record<string, unknown> | undefined)?.['ashpack@ashpack'] === true
if (hasHost) $.clock.after(0, () => void $.command.run({ command: 'ashpack', args: 'hello' })) // a command hook may not run another command: hand off just after
else await $.ui.open({ id: 'hello', title: 'Hello', focus: true, closeOnEscape: true })
```

A `ui.render` hook on `{ component: 'Pane', requestId: ['ashpack', 'hello'], plugin: '*' }` then draws the page in either pane. To leave the footer while the host is on, `return next(e)` from your `SessionMode` hook when `hasHost`.

`scripts/new-mod.sh <name> "description" --page` scaffolds all of this.

## Plugin order

Claude Code runs the plugins of the user tier in the order of `enabledPlugins` in `~/.claude/settings.json` (under `CLAUDE_CONFIG_DIR` when it is set). The first entry runs first, outermost. The host sees the pages of the mods beneath it only, so `"ashpack@ashpack"` must be the first entry. When it is not, the drawer's Home page says so and offers `↑ move AshPack first`, which rewrites the order and puts `/reload-plugins` in the prompt box.

## Colors

The host reads the active skin's accent (`ashpack-skins`' `accent` state) for its `◆` and tab bar. A mod can do the same with `$.state.get({ plugin: 'ashpack-skins', key: 'accent' })`; the value is `''` while skins are off.

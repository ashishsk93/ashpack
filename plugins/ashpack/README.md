# ashpack

The host. One drawer, shared by every mod that adopts it, so mods stop fighting for the footer.

<p align="center"><img src="../../docs/ashpack.webp" alt="AshPack: the chips gather in one strip above the prompt, the drawer opens with a tab per mod, each mod's page, and the install command" width="880"></p>

## Drawer

Click `◆ AshPack ▸` in the footer, or run `/ashpack`. The panel docks beside the transcript in the desktop app and in a fullscreen terminal, and sits above the prompt on the terminal's main screen.

- Tabs: **Home**, then one per mod page (**Status** and **Activity**, **Skins**, **Baton**, yours).
- `/ashpack <page>` opens a page (`/ashpack skins`). `/ashpack close` and Esc close the drawer.
- On the terminal, `n` and `p` step through the tabs.
- The page shown and whether the drawer was open are kept across sessions.
- **Home** lists the pages, says when the plugin order is wrong, and shows how to adopt.

## Plugin order

Claude Code runs the plugins of the user tier in the order of `enabledPlugins` in `~/.claude/settings.json` (under `CLAUDE_CONFIG_DIR` when it is set), first entry outermost. The host sees the pages of the mods beneath it only, so `"ashpack@ashpack"` must be the first entry. When it is not, Home offers `↑ move AshPack first`, which rewrites the order and hands the prompt `/reload-plugins`.

## Colors

The `◆` and the tab bar take the active skin's accent when [ashpack-skins](../ashpack-skins) is on.

## For your mod

A page is one Box keyed `ashpack-page:<Label>` in the drawer's pane, hooked with `plugin: '*'`. See [ADOPTING.md](../../ADOPTING.md). `scripts/new-mod.sh <name> "description" --page` scaffolds a mod that already has one and a pane of its own for sessions without the host.

## Install

```
/plugin install ashpack --marketplace ashishsk93/ashpack
```

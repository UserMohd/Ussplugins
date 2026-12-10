# cursor-themes

Vencord plugin that changes Discord's mouse cursor. Works with PNG, GIF and animated `.ani` files.
Themes are loaded from this repo, so adding one here shows up for everyone using the plugin without rebuilding Vencord.

## Install

Needs Vencord built from source.

```
cd Vencord/src/userplugins
git clone https://github.com/UserMohd/cursor-themes cursorThemes
cd ../..
pnpm build
pnpm inject
```

Restart Discord and turn on CursorThemes in Settings > Vencord > Plugins.
To update the plugin itself run `git pull` in `src/userplugins/cursorThemes` and `pnpm build` again.

## Adding a theme

Put the cursor file in `cursors/` (png, gif, webp, cur or ani, max 3 MB) and add an entry to `themes.json`:

```json
{
  "id": "mytheme",
  "name": "My Theme",
  "normal": "cursors/my-normal.png",
  "pointer": "cursors/my-pointer.png",
  "normalHotspot": [0, 0],
  "pointerHotspot": [0, 0]
}
```

- `id`: letters, numbers, `-` and `_` only
- `pointer`: optional, used over buttons and links
- hotspots: optional, where the click lands in the image. `.ani` files carry their own
- `animated`: set to `true` for animated gif/webp. `.ani` is picked up automatically

The plugin checks for new themes when Discord starts and every 30 minutes. GitHub can take around 5 minutes to serve a new push.
Online themes show up with `[online]` in the plugin settings.

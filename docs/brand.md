# Songbird logo

Trevor picked the "mic bird" on 2026-12-03: the bird's head is the microphone ball, the gold band is the grille ring, and the name is set in the neon sign's script font. The concepts and variants he chose from are at https://claude.ai/artifact/XHhBGcQmTra3FMhQw7gi44 and https://claude.ai/artifact/KiDSG6cHVXHPAAd8aFXqxq.

The logo is the only custom drawing in the app. Buttons and other symbols come from Lucide (`src/lib/ui/icons.ts`).

## Where it lives

| File | What it is |
| --- | --- |
| `src/lib/brand/mark.ts` | The one source: name, caption, colours and the mark's shapes, plus the functions that write the icon SVGs. |
| `src/lib/brand/join-qr.ts` | The join QR code with the mark in the middle and the room code under it (level H error correction; `join-qr.test.ts` decodes it). The stage, the host screen and the shared image (`src/lib/client/qr-image.ts`) all draw it. |
| `src/lib/brand/Logo.svelte` | The logo in the app: mark, name, optional caption, optional neon glow or flicker. |
| `scripts/make-icons.ts` | `bun run icons`: writes the files below from `mark.ts`. |
| `src-tauri/icons/app-icon.svg` | The app icon source (mark on a rounded dark tile, 1024 px). |
| `src-tauri/icons/*.png, icon.icns, icon.ico` | Every desktop icon size, made from the source by `tauri icon` ([Tauri docs](https://v2.tauri.app/develop/icons/)). |
| `static/favicon.svg` | The browser tab icon for the phone and host pages. |
| `static/icons/*.png` | Phone home screen icons (192 and 512 px, a 512 px maskable one with the mark inside the middle 80% circle, and a 180 px iPhone icon), made from `PHONE_ICONS` in `mark.ts` with `tauri icon --png`. |
| `static/manifest.webmanifest` | The web app manifest phones read to install Songbird (`webManifest()` in `mark.ts`). See [phones.md](phones.md). |

## Changing the logo

1. Edit `src/lib/brand/mark.ts`. Colours are in `BRAND.colors`; the drawing is `MARK_SHAPES`, five shapes in a 100 by 100 box. A new drawing from Figma or Inkscape can be pasted in as `path` shapes, one per colour role (`body`, `trim`, `ink`).
2. Run `bun run icons`.
3. Run `bun run test`. `src/lib/brand/mark.test.ts` fails if the icon files or the manifest do not match `mark.ts`, so a forgotten step 2 shows up in CI.

If the drawing's size changes, update `MARK_CENTER` so the app icon stays centred.

## Using it

```svelte
<Logo size={30} neon="flicker" />      <!-- stage header -->
<Logo size={26} />                     <!-- host and phone headers -->
<Logo size={64} caption neon="glow" /> <!-- a splash or about screen -->
```

`neon` is `off` (plain name in the surrounding text colour), `glow` (lit sign) or `flicker`. In `flicker` the two tubes, "Song" and "bird" (`BRAND.nameParts`), stutter on when the logo appears, and "bird" buzzes briefly every 11 seconds. Each tube flashes at most twice in a second; WCAG 2.3.1 allows three ([W3C](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html)). Flicker stops when the system asks for reduced motion. The timings are the `ignite` and `buzz` keyframes in `Logo.svelte`.

Colours can be overridden where the logo is used with `--logo-body`, `--logo-trim`, `--logo-ink` and `--logo-name`.

## Fonts

| Use | Font | Licence |
| --- | --- | --- |
| Name | Pacifico 400, by Vernon Adams and others | SIL Open Font License 1.1 ([Google Fonts](https://github.com/google/fonts/tree/main/ofl/pacifico)), bundled through `@fontsource/pacifico` |
| Caption | Space Grotesk 500, by Florian Karsten (already the app's heading font) | SIL Open Font License 1.1 ([Google Fonts](https://github.com/google/fonts/tree/main/ofl/spacegrotesk)) |

The OFL allows using the fonts in an app and a logo; it only forbids selling the font files on their own ([OFL text](https://openfontlicense.org/open-font-license-official-text/)).

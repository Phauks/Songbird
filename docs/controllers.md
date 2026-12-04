# Game controllers

Trevor, 2026-12-03: "would love a linux build as well so i could run it on my steam deck. Let's add controller navigation support?" and "we should allow controllers in all types". Read as: every kind of controller (Xbox, PlayStation, Switch, Steam Deck, generic pads) on Windows, macOS and Linux, on every screen. The options, sources and the approved mockup are in the [controller plan](https://claude.ai/artifact/1wi56nbKu8B6AE2irjiZCi); Trevor took all three recommended picks on 2026-12-03.

## How presses reach a screen

`ControllerSource` in `src/lib/core/ports.ts`, adapters in `src/lib/client/pad-sources.ts`:

- **`NativePadSource`** (the desktop app). `src-tauri/src/gamepad.rs` reads controllers with [gilrs](https://gitlab.com/gilrs-project/gilrs) on a thread of its own and sends each press to the focused Songbird window as a `songbird://pad` event (the host window when none is focused). gilrs works on Windows, macOS and Linux and reads Steam's controller mappings from `SDL_GAMECONTROLLERCONFIG`, so a Deck under Steam works. Commands: `pad_status`, `pad_rumble`, `pad_steam_keyboard`, allowed for the app's own windows by `src-tauri/capabilities/controller.json`.
- **`WebPadSource`** (the phone page, a Songbird Box in a browser, or the app if gilrs could not open the controllers). Polls the browser's [Gamepad API](https://w3c.github.io/gamepad/) each frame. Only pads with the "standard" mapping get buttons; others get the left stick only.

Why the app does not just use its webview's Gamepad API: on Linux, WebKitGTK only has it when it was built with libmanette, and some builds (Ubuntu's) leave it out ([sunshine-apps-ui issue 91](https://github.com/4o66/sunshine-apps-ui/issues/91)). Arch, which SteamOS is built on, links it ([Arch package](https://archlinux.org/packages/extra/x86_64/webkit2gtk-4.1/)), but the app's Linux package decides which WebKitGTK it gets. One WebKitGTK version also spins the CPU when a controller event arrives before any page has called `getGamepads()` ([RecompLauncher issue 709](https://github.com/elripalda/RecompLauncher/issues/709)), so the app pages call it once at start.

On Linux, gilrs reads `/dev/input/event*` and needs libudev (CI installs `libudev-dev`). If it cannot open them, the page falls back to the webview's Gamepad API.

## What the buttons do

Rules in `src/lib/core/controller/pad.ts` (tested in `pad.test.ts`). Buttons are named by position, as gilrs and the W3C standard mapping see them. Our own layout, from the approved mockup:

| Button (Xbox name) | Does |
| --- | --- |
| D-pad or left stick | Move the focus ring; held, it repeats. On a slider or menu, left and right change it |
| A (bottom) | Select. On a text box, open the controller keyboard |
| B (right) | Back: closes the keyboard, a dialog or a panel (sends Escape) |
| Y (top) | Find a song: opens the song search with the controller keyboard, on the phone and on the host screen |
| X (left) | On the host screen's queue: pick up a song, move it with up and down, drop it; B puts it back |
| LB, RB | Previous or next section (`<section>` or `[data-pad-section]`) |
| LT, RT | Scroll |
| Menu (start) | Pause or resume the song |
| View | Help |
| Guide | Left to Steam and the system |

"Select button: Right button (Nintendo style)" swaps A and B. Stick hysteresis, repeat timing and the Steam virtual pad rule (`ignoredPads`) are our own tuning.

Moving between controls is `src/lib/core/controller/spatial.ts`, modelled on [CSS Spatial Navigation Level 1](https://www.w3.org/TR/css-nav-1/): only controls past the focused one's edge count, then the nearest wins, sideways distance counting four times as much (our tuning). `src/lib/client/pad-nav.svelte.ts` measures the controls and moves focus; pages add their own buttons with `pad.layer({ handlers, hints })`.

## Pictures, keyboard and settings

- **Button pictures:** [Kenney Input Prompts](https://kenney.nl/assets/input-prompts) 1.5A, CC0, in `static/pad/` (Xbox, Switch and Steam Deck sets; licence in `static/pad/LICENSE-kenney.txt`). The free download used here ([OpenGameArt copy](https://opengameart.org/node/159839)) has no PlayStation set, so PlayStation face buttons are Lucide's x, circle, square and triangle in a disc, and its other buttons their printed names. Kenney's full pack has PlayStation pictures; dropping them in `static/pad/playstation/` and adding a file map in `PadGlyph.svelte` would switch them over.
- **Controller keyboard** (`PadKeyboard.svelte`): types into the box through `input` events, so `typing()` still runs (docs/languages.md); Done sends Enter. Latin letters only for now; real keyboards and input methods keep working.
- **Steam keyboard:** Steam does not open its keyboard on its own for apps it did not install ([steam-for-linux issue 12195](https://github.com/ValveSoftware/steam-for-linux/issues/12195)). With the setting on, selecting a text box also runs `steam -ifrunning steam://open/keyboard`, the command the [steamdeck-keyboard-opener](https://github.com/saidinesh5/steamdeck-keyboard-opener) shortcut uses. Off by default; untested on a Deck.
- **Button layout** (`PadLayout.svelte`, rules in `padLayout`): the Controller card draws every button with what it does, in the picked button pictures, with the left and right halves of the controller side by side. Buttons Songbird leaves alone (stick presses, the right stick, the guide button) are not shown (Trevor, 2026-12-04). It follows "Select button", and with "Match my controller" it matches a controller as soon as it connects (Trevor, 2026-12-04: "for controller button pictures, show what buttons would be used").
- **Settings** (host screen, "Controller" card): use controllers, hints, button pictures, which button selects, Songbird keyboard, Steam keyboard, vibrate on press. Kept per device in local storage (`songbird.pad`).

## Steam Deck notes

- In Game Mode, owners report that a plugged-in TV turns the Deck's own screen off ([Steam Community](https://steamcommunity.com/app/1675200/discussions/0/3454842150482124239), [SteamOS issue 1504](https://github.com/ValveSoftware/SteamOS/issues/1504)). Host controls on the Deck with lyrics on the TV needs Desktop Mode for now.
- In Desktop Mode Steam applies its desktop layout (mouse and keys) to apps it did not install ([report](https://www.answeroverflow.com/m/1318889994865086597)). Adding Songbird to Steam with a gamepad layout avoids that.
- Nothing here has been tried on a real Deck yet.

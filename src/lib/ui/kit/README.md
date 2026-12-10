# The look of Songbird: where to change things

Everything that decides how Songbird looks starts in this folder.

| To change | Open | Notes |
| --- | --- | --- |
| A color everywhere (background, cards, text, pink accent, status colors) | `tokens.css` | Every screen reads these. Change `--accent` and every pink button, switch and checkbox follows. |
| Card title and note text sizes | `tokens.css` (`--text-title`, `--text-note`) | |
| Fonts | `tokens.css` (`--font-body`, `--font-display`) | A new font also needs its `@fontsource` import in `src/routes/+layout.svelte`. |
| Space around and between cards: the screen's edge to the first card, between two cards, inside a card | `tokens.css` (`--page-pad`, `--card-gap`, `--card-pad`) | Kept small so the cards get the screen (Trevor, 2026-12-07). Smaller again under 900px. The Soundstage keeps a roomier `--card-pad` for cards read from across the room. |
| Corner roundness, tap size | `tokens.css` (`--radius`, `--radius-card`, `--radius-pill`, `--tap`) | Keep `--tap` at 44px or more so fingers can hit it. |
| Status colors (ready, needs a look, failed, info) | `tokens.css` (`--good*`, `--warn*`, `--danger`, `--bad*`, `--info*`) | One text, background and border color per status. |
| The Songbird logo bar at the top of every screen (host, Soundstage, guest): its height, the space before the logo, and the logo size | `BrandBar.svelte`, sizes `--bar-h`, `--bar-pad` and `--brand-size` in `tokens.css` | Every screen puts its logo here, so it sits in the same place at the same size everywhere. Narrower than 900px the bar is shorter. The logo itself is `src/lib/brand/Logo.svelte`. |
| Card titles | `CardTitle.svelte` (size `--text-title`, icon color `--title-icon`) | Every card title, with its optional icon. |
| The on/off switch | `Switch.svelte` (sizes in `tokens.css`) | |
| A slider with its name and value in one row | `Slider.svelte` | The slider color is `--accent`, set once for every input in `classes.css`. |
| A slider that rests in the middle, with a word at each end (Bass, Treble) | `CenterSlider.svelte` | 0 is the middle and changes nothing. Sends its value when let go. |
| An upright mixer fader with its set level, an optional live meter beside it, an `absent` look for a part the song lacks, and a value under it (Mix card) | `Fader.svelte` | `max` sets the top (100 by default; song parts and Master use 150). The lines behind a row of faders are `FaderScale.svelte`, with the same `max`. Set `--fader-width` on a parent to make faders slimmer (60px by default). `locked` holds the fader: it keeps its place, faded, and takes no touch. |
| Each song part's color (the mixer's output wave and the dot over each fader name) | `tokens.css` (`--part-vocals` to `--part-mics`, `--part-muted`) | The wave itself is `src/lib/ui/OutputWave.svelte`. |
| The level under a fader that mutes and unmutes it | `MuteLevel.svelte` | |
| A named value with −, + and back to the original, in one short row (Key, Tempo) | `StepRow.svelte` | `locked` (a sentence for screen readers) shows the value in gold with a lock and turns the buttons off. |
| Preset tiles with small level bars, a tick on the one in use and a Save tile | `PresetTiles.svelte` | Tiles wrap; they never scroll sideways. |
| A part of a card that folds away, showing what is picked while folded | `Fold.svelte` | `remember` keeps it open or folded in this browser. Bind `open` to open it from outside. `keep` leaves what is inside running while folded (live mic inputs). `look="title"` makes a whole card fold under its card title (Intros, breaks and length). |
| A heading inside a card with an icon square and a line (Song, Mics) | `SectionTitle.svelte` | `end` puts a control at the end of the row, such as the Play through speakers switch. |
| A setting row: title, note and switch (for example Even volume, Automatic mute) | `SwitchRow.svelte` | `sub` indents it under the row above; `divided` adds the thin line above rows outside a `SettingGroup`. |
| Any other setting: name and note on the left, its control on the right (a pick list, segments, a stepper, a button) | `SettingRow.svelte` | The control goes under the words in a narrow space or with `wide`. `sub` indents, `dim` greys the name. A pick list gets the row's id to use as `aria-labelledby`. |
| A group of setting rows in Settings, with a small heading, lines between rows and a footnote | `SettingGroup.svelte` | Every Settings section is made of these, so they all look the same. |
| Checkboxes with words | `Checkbox.svelte` | |
| Pick-one buttons, chips and tiles (for example How loud, Crossfade, Button pictures) | `Choices.svelte` | One part, four looks: `buttons`, `chips`, `tiles`, `segments` (a joined bar, as in Echo speed). |
| A small label above a pick list, slider or text box | `Field.svelte` | Every pick list (`select`) shares one look, set in `classes.css`. |
| A value with − and + on either side in one row (Wait before it starts) | `Stepper.svelte` | With a name and a reset button, use `StepRow.svelte`. |
| A panel with a title and close button (Save to playlist, Lyrics details, presets) | `Sheet.svelte` | Under 640px it slides up from the bottom; from 640px it is a box in the middle: `size="narrow"` (default) for a short form, `size="wide"` for more, `size="large"` for two columns (Change recording). The dim layer behind it is `--scrim` in `tokens.css`. |
| The side menu on wide screens, 900px and up (host screen, guest page) | `SideRail.svelte`, `RailPlace.svelte` | The logo at the top, places as `RailPlace` (icon, name, `here`, an optional badge after the name), a `foot` snippet. Hidden below 900px, where each screen has its own narrow navigation. With `collapse` (the host screen) a button at its foot collapses it to icons and expands it; collapsed, an icon's name shows beside it under the pointer, or with `collapse.hover` the whole menu opens over the page. Words inside it wear the class `name`, so the collapsed menu can hide them; a part that needs to know calls `railState()`. |
| A list of sections beside the open section (Settings, Games) | `SectionsPlace.svelte` | Each section is a `PlaceSection`: icon, name, line, an optional group `heading`, an optional `toggle` (its switch in the list) and a `body` snippet. From 900px the place fills the screen under the top bar and the list and the open section scroll separately; a section always opens from its top. Under 900px the list shows first and a section opens over it, with Back. `wide` gives a wider list for rows with a switch. |
| A "..." button with a menu or a few settings (queue rows, song rows, Queue settings, the player) | `Menu.svelte` | Below the button on wide screens (above it when there is no room below), a panel at the bottom on narrow ones. Items are `<button role="menuitem">`, `<hr />` between groups, `class="danger"` for red; `pick(run)` from the children snippet runs a choice and closes. `kind="dialog"` with a `title` holds settings; `bind:open` to close it yourself. A `trigger` snippet replaces the "..." with a named pill button (the player's End button), `tone="warn"` makes it gold (a level held by Games) and `align="start"` opens the menu from the button's start edge. |
| Pick lists (`select`): the box, its pink chevron and the open list with its rows and tick | `classes.css` (`select`, `::picker(select)`, `option`) | Colors are `--select-list-bg` and `--select-icon` in `tokens.css`. Use a plain `<select>`; Chrome, Edge and Safari 27 draw the open list in Songbird colors, other browsers show their own dark list. |
| Scrollbars on every screen | `tokens.css` (`--scrollbar-thumb`, `--scrollbar-thumb-hover`, `--scrollbar-track`, `--scrollbar-size`) | The rules are in `scrollbars.css`; the relay's own page uses them too. |
| Buttons, chips, cards, the pink eyebrow line, pick lists | `classes.css` | Plain classes, used as `class="btn primary"`. No button has a border (Trevor, 2026-12-05, "Soft fills"). `.btn` alone is a second action (soft fill), `.primary` the main action (one per card or sheet), `.ghost` a quiet one, `.icon` an icon with no box and a round halo under the pointer (`.icon.filled` keeps a soft square, for + and - beside a number), `.danger` and `.danger-soft` a step that takes something away and the step before it, `.selected` the picked one. The fills are the `--btn-*` tokens in `tokens.css`. Use these instead of styling a `<button>` yourself. |
| Loading shapes: a part drawn at its real size while it loads, so nothing moves when the content arrives | `classes.css` (`.skel`, `.skel line`, `.skel round`) | Still, never shimmering. Draw the shape inside the same part (for example `SongRow` with no song), so it keeps the part's sizes. |
| One screen's layout | that screen's part in `src/lib/ui`, or its page in `src/routes` | Pages: `src/routes/+page.svelte` (phones), `admin/` (host), `stage/` (TV). |

## Rules for new screens

- Use a token (`var(--surface)`) instead of typing a color or size. Add a token here if a value will be used in more than one place.
- Use the parts here (`BrandBar`, `CardTitle`, `Switch`, `Checkbox`, `Choices`, `Field`, `SwitchRow`, `SettingRow`, `SettingGroup`, `Sheet`, `Menu`, `SideRail`, `RailPlace`, `SectionsPlace`, `Stepper`, `Slider`, `CenterSlider`, `Fader`, `PresetTiles`, `Fold`, `SectionTitle`) instead of copying their markup and styles.
- Icons come from Lucide (`@lucide/svelte`), never hand-drawn. Only the logo is custom (`src/lib/brand`).
- Text people see goes in `messages/en.json` (see `docs/languages.md`).

The tokens' values come from the approved mockups (2026-12-03). Which tokens and parts exist, and that they are used in place of copies, is our own consolidation (2026-12-04).

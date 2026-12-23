# Languages and keyboards

Trevor, 2026-12-03: "I will likely want the ability for this to be multilanguage. So design so text can be shifted into different languages, and support for different kinds of keyboards." The plan, with the options and sources, is in the [languages plan](https://claude.ai/artifact/4oZgkWX2kEwZmvjo9pZjQR).

Songbird speaks English and Spanish (`messages/en.json`, `messages/es.json`). English is the source: write new text there first, then in every other language in the same change.

## Adding a language

1. Add `messages/<code>.json` with every message in `en.json`, and the code to `locales` in `project.inlang/settings.json`. The language then shows in every language list by itself.
2. Add the file to `MESSAGES` in `relay/src/page-words.ts`, so the relay's own pages and email speak it too.
3. Run `bunx vp test run src/lib/core/languages` and the relay's tests. They fail if a message is missing, left empty, or has other values or markup than the English one (Paraglide itself shows the English text without a word).
4. Look at the screens at phone and desktop widths: short labels such as tabs, the side menu and the mixer's faders get cut off first.

## How screen text works

- Text people see lives in `messages/en.json`. [Paraglide JS](https://paraglidejs.com) compiles it into typed functions in `src/lib/paraglide` (generated, not committed): `import { m } from '#lib/paraglide/messages.js'`, then `{m.whosings_add()}`. A missing or misspelled message fails `bun run check`.
- `bun run messages` compiles them by hand; `bun run check`, `bun run dev`, `bun run build` and the tests do it themselves.
- Each screen keeps its own language: the one picked on that device, else the device's own languages, else English (`scripts/paraglide-options.ts`). A guest's phone can be in Korean while the TV is in English.
- Picking a language (approved mockup, 2026-12-04): phones have a globe in the header that opens a plain dropdown (`LanguagePicker.svelte`, changed from a sheet at Trevor's request, 2026-12-04); the host screen has a Languages card (`LanguagesPanel.svelte`). The room keeps the TV's language (`src/lib/core/languages/languages.ts`, the `languages` message). The TV follows the room's setting, never a pick stored on its computer. Guests always start in their own device's language, and the host has no setting for it (Trevor, 2026-12-04: "new guests start in their own default language. not even a setting"); a guest can change it with the globe. Each list starts with "Device default" and then names each language once, in itself ("日本語", "Español"), through `Intl.DisplayNames`, so a new language needs no extra message. Lists use no flags, because a flag stands for a country and not a language (W3C, https://www.w3.org/International/geo/html-tech/tech-lang.html, Best Practice 16).
- `src/lib/client/language.svelte.ts` holds the screen's language as Svelte state, so changing it updates every message in place: the stage never reloads mid-song. It also sets `<html lang dir>` and formats numbers (`formatPercent`, `formatDecimal`) for the language.
- `regionalLanguage()` in the same file is the screen's language with the device's region when the two match (a device set to `es-US` gives `es-US`, not `es`). `Intl` writes dates, times and prices by region: 30 US cents is "0,30 US$" in `es` and "$0.30" in `es-US`, and 17:25 is "5:25 p.m." there (own check in Node 22, 2026-12-22).
- The relay makes the room-code page, the sign-in pages and the sign-in email before any app code runs. `relay/src/page-words.ts` picks their language from the `songbird_language` cookie, which the app writes when someone picks a language, else from the browser's `Accept-Language` header, else English.
- The room-code page has the same list in its top corner (Trevor, 2026-12-22: "Allow changing language from the start screen"). A pick there is saved where the app keeps its own, so the host screen and guest page opened next use it, and a pick in the app changes that page too.
- `src/lib/core` returns codes (a problem code, `timing()`, a meter word, a prep step); `src/lib/client/words.ts` and `problem-words.ts` turn them into words. Put new wording for a core code there.

## Rules for new text

1. Every piece of text people see goes in `messages/en.json`, including `aria-label`, `placeholder` and `title`. Name it by screen or feature, then what it is, in snake case: `phone_search_placeholder`, `admin_mics_title`, `problem_disk_full_title`. Reuse `common_save` and `common_cancel`.
2. Put values in with parameters (`"Up next: {name}"`), never by joining pieces of sentences: word order differs between languages. Counts use plural variants (see `score_streak_notes`).
3. Write messages in sentence case, worded by [writing.md](writing.md). Capitals for labels come from CSS `text-transform: uppercase`, not from the text or `toUpperCase()`.
4. Never change a message's case or cut it up in code (`.toLowerCase()`, `.split()`): that breaks in other languages. Add another message instead.
5. The room and `src/lib/core` send codes and numbers, not finished sentences; the screen turns them into words. `Problem` codes already work this way (`problems.ts`).
6. Song titles, artists, lyrics and singers' names are never translated. Show them with `dir="auto"` so Arabic or Hebrew text sits right.
7. Numbers, dates and times go through `Intl` with `regionalLanguage()` (`formatPercent`, `formatDecimal`, or `new Intl.DateTimeFormat(regionalLanguage())`). Lists (`Intl.ListFormat`) use the screen's language. Spanish writes months and days in lowercase, so text that starts with one goes through `startsLine()`.
8. New CSS uses start and end (`margin-inline-start`, `padding-inline-end`, `inset-inline-start`, `text-align: start`) instead of left and right, so right-to-left languages mirror correctly ([MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_logical_properties_and_values)).

## Rules for typing

- Every name or search box gets the `typing()` attachment from `src/lib/client/keyboard.ts`:
  `<input bind:value={name} {@attach typing({ onenter: save, onsettle: search, maxGraphemes: 24 })} />`.
  It ignores the Enter that confirms Japanese, Chinese or Korean characters (also Safari's late one, which the macOS app gets too), waits for an input method to finish before `onsettle`, limits by visible characters instead of `maxlength`, and sets `dir="auto"`. Sources are in the file.
- Search runs on `onsettle`, so half-typed sounds such as "k" before it becomes "か" do not start searches.
- Compare and search text with `foldForSearch` or `matchesAllWords` from `src/lib/core/languages/text.ts`, which keep every script's letters (a filter like `[^a-z0-9]` drops whole Japanese titles). Cut text with `clipGraphemes`, not `.slice()`.
- Keyboard shortcuts match `event.key` (the letter typed), not `event.code` (the key's position), so they work on AZERTY and other layouts.

## Codes, not sentences

Every screen and panel takes its text from `messages/en.json`. Core and the room send codes, and the screens word them:

- Room rule refusals send a `reason` from `src/lib/core/room/room-errors.ts`; `roomErrorWords` in `src/lib/client/words.ts` words them.
- Problems send a code from `src/lib/core/errors/problems.ts`; `src/lib/client/problem-words.ts` words them. Song prep failures are problems too, and a ready song's warnings are `PrepWarning` codes (`src/lib/core/prep/prep.ts`).
- Refused help and problem calls answer with a `reason` from `HELP_ERRORS` (`src/lib/core/errors/help.ts`) or a problem `code`; `refusalWords` words them.
- Facts carry structured `words` (`FactWords` in `src/lib/core/ports.ts`) that `factText` words; `text` stays as the English fallback for facts saved before, and for Wikipedia and Genius text, which is quoted as written.
- A mic nobody named has an empty label; `micName` in `src/lib/ui/mics.ts` words it.

The English `error` text some API answers still carry, and a problem's `detail`, are for the host's log and diagnostics only and are never shown.

Still to do: `normalizeName` in `queue.ts` cuts names by UTF-16 units.

## Inline markup

For bold words or a link inside a sentence, put markup in the message (`"{#strong}{seconds} s{/strong} until you sing"`) and render it with `ParaglideMessage` from `@inlang/paraglide-js-svelte`, giving a snippet per tag ([Paraglide markup](https://paraglidejs.com/markup)). Example: `phone_until_you_sing` in `src/routes/+page.svelte`.

## Spanish

The wording is neutral Latin American Spanish that speaks to people as "tú". Microsoft's neutral Spanish style guide does the same for its consumer products ([section 3.3](https://download.microsoft.com/download/4/3/1/431d9836-40dc-4f2b-aafc-def5c7b5d0f3/spa-neu-StyleGuide.pdf)). Claude translated it and no native speaker has reviewed it yet (2026-12-22). The rules in [writing.md](writing.md) apply to it as well, and questions and exclamations open with ¿ and ¡ (checked by `messages.test.ts`).

Use the same word for the same thing. These choices are our own:

| English | Spanish |
| --- | --- |
| room, host, guest | sala, anfitrión, invitado |
| Soundstage, playlist, GPU | Soundstage, playlist, GPU (not translated) |
| queue, add, device | cola, agregar, dispositivo |
| score, pitch, key | puntuación, afinación, tono |
| lyrics, line, chorus, break | letra, línea, estribillo, interludio |
| guide vocals, backing vocals | voz guía, coros |
| notes lane, preset, delay | carril de notas, preajuste, retraso |
| battle, roulette, twist, challenge | batalla, ruleta, reto, desafío |
| leaderboard, standings | clasificación, posiciones |
| Liked songs, History | Canciones que te gustan ("Me gusta" on the guest page's tab, where the full name does not fit), Historial |
| Settings, sign in | Ajustes, iniciar sesión |

Steps in a device's own menus use the words that device shows. Apple says "Agregar a Inicio" in [Latin American Spanish](https://support.apple.com/es-us/guide/iphone/iphea86e5236/ios) and "Añadir a pantalla de inicio" in [Spain](https://support.apple.com/es-es/guide/iphone/iphea86e5236/ios). The logo's caption, "Sing Your Heart Out", stays in English as part of the brand. Text quoted from Wikipedia and Genius stays as written.

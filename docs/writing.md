# Writing screen text

How Songbird words what people read on its screens. It follows the [Microsoft Writing Style Guide](https://learn.microsoft.com/en-us/style-guide/welcome/), the closest fit for an app with buttons, settings and notes, with plain-words advice from the [GOV.UK guide to writing for user interfaces](https://www.gov.uk/service-manual/design/writing-for-user-interfaces). Trevor asked for one guide to follow and for sentence case (2026-12-04, thread "Review all user-facing text"). Where the two guides disagree, Microsoft wins. Songbird's own rules are marked as Trevor's or as ours.

How text is stored and translated is in [languages.md](languages.md). Every piece of text lives in `messages/en.json`, with its Spanish in `messages/es.json`.

## Capitals and punctuation

- **Sentence case everywhere.** Capitalize the first word only, plus proper nouns: Songbird, YouTube, GitHub, Steam Deck, Wi-Fi. Microsoft: "Use sentence-style capitalization in most titles and headings" and for "UI label (such as the name of a button or checkbox)" ([capitalization](https://learn.microsoft.com/en-us/style-guide/capitalization)). Feature names are not proper nouns, so it's "rented GPU", not "Rented GPU", in the middle of a sentence. When a sentence names a card or button, write the name as it appears on screen: "Open Rented GPU".
- **No end punctuation on titles, labels, buttons, choices, switches or box hints.** Full sentences in notes, problems and help take a period. Microsoft: "Don't end text for buttons, radio buttons, labels, or checkboxes with a period" ([writing style](https://learn.microsoft.com/en-us/windows/apps/design/style/writing-style)) and "Don't use a period or a colon at the end of titles, headings, subheadings, and UI titles" ([top 10 tips](https://learn.microsoft.com/en-us/style-guide/top-10-tips-style-voice)). No colon after a label.
- **No em dash, no pipe and no middle dot** (Trevor, CLAUDE.md; the middle dot went on 2026-12-10, after his ask to audit every one). Which mark takes its place is our own choice: a comma between two short facts ("Queen, about 4 min"), "by" between a title and its artist, a colon between a label and its value ("Step 1: low"), brackets for a count after a heading ("Guests (3)"), and two sentences for two thoughts. Where two parts already look different (a bold title beside a quiet name, an icon before a word), a space is enough. `src/lib/core/languages/messages.test.ts` fails if one of the three marks is in any language's messages.
- **Straight apostrophe** `'`, not the curly one, so every string is typed the same way (our choice). The ellipsis `…` is for something in progress: "Connecting…".
- **US spelling:** color, favorite (our choice; most of the app already used it).

## Titles and labels

- **No who, what, when, where, why or how** in titles, card names, setting labels, choices or buttons (Trevor, 2026-12-04). Name the thing instead: "Singer devices", not "Who sings into what"; "Volume", not "How loud"; "Spin timing", not "When it spins". Sentences and notes may still use these words.
- **A noun phrase of one to four words.** Put the important word first and cut the rest. GOV.UK: "Just say 'Total cost'" ([writing for user interfaces](https://www.gov.uk/service-manual/design/writing-for-user-interfaces)).
- **No questions as titles or labels** (our rule, from Trevor's preference above). The exception is a title that asks the person to confirm something: "Sign out of {provider}?"
- **Two parts of one screen never share a name.** If a card has a "Details" box, its other headings use other words.

## Buttons and links

- **Start with a verb and say what happens:** "Add to queue", "Delete 3 songs", "Check delay". Microsoft: buttons should be "one word whenever possible... Two or three is OK" and use "a verb corresponding to the user action" ([Windows Admin Center UI text](https://learn.microsoft.com/en-us/windows-server/manage/windows-admin-center/extend/guides/ui-text-style-guide)).
- **One to three words.** Not a question: "Tap along instead", not "Too loud here? Tap along instead".
- **Same action, same words** across screens: every add-to-queue button says "Add to queue".
- Buttons that answer a question match it: "Sign out of {provider}?" gets "Sign out" and "Cancel".

## Switches, checkboxes and choices

- **Name what is on**, as a short phrase that reads true when the switch is on: "Prefer music videos", "Install updates automatically", "Let guests join from anywhere". Details go in the note under it, not in brackets.
- **Choices in one group share a shape:** "This session only", "Between sessions"; "Right after each song", "At the size limit".
- Touch first (CLAUDE.md): say "tap", not "click".

## Notes, help and problems

- **One idea per sentence, two sentences at most** for a note. GOV.UK: "Break up copy into short sentences. One idea per sentence."
- **Talk to the person as "you"** and use contractions: can't, isn't, couldn't, you're. Microsoft: "Always address the user as 'you'" and "Use contractions when they're a natural fit" ([writing style](https://learn.microsoft.com/en-us/windows/apps/design/style/writing-style)).
- **No "please", no "sorry", no "you can".** GOV.UK: "There's usually no need to say 'please'" and "no need to say 'sorry'"; Microsoft: "Edit out *you can* when it isn't necessary."
- **Problems say what happened, then what to do.** Title: what went wrong, in plain words ("Song search isn't working right now"). Body: the next step ("Check the internet connection and press Try again"). Microsoft: tell "the user what went wrong" and "what will happen next" ([writing style](https://learn.microsoft.com/en-us/windows/apps/design/style/writing-style)).
- **No jargon.** Say "song downloader", not "yt-dlp", except where the host needs the name to look it up.
- **Don't describe features that aren't built** (our rule). Leave the text out until the feature ships.

## Box hints and screen reader labels

- A box hint (placeholder) is a short example or prompt with no period: "Describe the problem", "Song or artist". It never replaces the label above the box, because it disappears while typing (our rule).
- A screen reader label says the action and the item, so rows can be told apart: "Change singers for {title}", "Remove {title}".

## Devices

- **Never assume the device** (Trevor, 2026-12-04: "never assume platform"). Songbird runs in a browser, so the host, the stage and guests can be on a phone, tablet, computer, TV or projector. Say "device" ("this device", "your device", "guest devices"), not phone, computer or laptop, and "Soundstage", not TV.
- **The stage screen is the Soundstage** (Trevor, 2026-12-04: "open stage on TV is wrong, assumes TV. Just Say Open Soundstage"). It is a name, so it keeps its capital: "Open Soundstage", "Show on the Soundstage".
- Name a device or system only in a step that applies to that one, and say so: "On a Mac, allow Songbird in System Settings…", "In browsers other than Chrome and Edge…".

## Time, place and keeping data

- **Never assume the time of day, the place or the occasion** (Trevor, 2026-12-04: "stop denoting things by 'night'. this is an assumption on time, place, and data retention"). People sing in the afternoon, at work, in a classroom or across a weekend. No night, tonight, evening, overnight or "end of the night"; no "party" or "the party" in sentences (Party games is a feature name and keeps it).
- **Room** is what guests join with a code. It closes 12 hours after the host screen and the Soundstage were last open, and then its song files, blocked devices and other room data are deleted (`RELAY_ROOM_TTL_MS`, `relay/README.md`). Say "in this room", "until the room closes".
- **Session** is a stretch of singing in history and the recap: a new one starts after six hours with no song sung (`NIGHT_GAP_MS` in `src/lib/core/songs/library.ts`). Say "this session", "an earlier session", "Session recap".
- **Say what is kept, and for how long, as it really happens.** Check the code before writing about deleting or keeping anything, and give the real limit: "deleted within a day", "Last 12 hours", "until the room closes". When nothing needs a time, leave it out: "Clear the standings?", not "Clear tonight's standings?".

## Words we use

| Use | Not |
| --- | --- |
| device (this device, your device, guest devices) | phone, computer, laptop, tablet, client |
| Soundstage (the stage screen); on stage (what is showing there) | TV, stage screen, big screen |
| host screen | admin, admin page |
| rented GPU | cloud, remote GPU, graphics card |
| song downloader | yt-dlp (except in problem details for the host) |
| prepare (a song) | get ready, make ready ("Get ready" is only the cue to start singing) |
| queue | list, playlist |
| tap | click |
| feedback | squeal, howl |
| appear | show up |
| automatically | by itself, on their own |
| sign in, sign out | log in, log out |
| liked songs (Trevor, 2026-12-04) | favorites |
| history (songs sung in earlier sessions) | past nights, sung before |
| room (what guests join with a code); session (a stretch of singing, in history and the recap) | night, tonight, evening, party (in sentences) |

## Writing for translation

Songbird is translated into Spanish (Trevor, 2026-12-04: "simple language so translation into spanish will be easy"). Plain English is easier for people and machine translation alike. These rules come from Microsoft's [global communications writing tips](https://learn.microsoft.com/en-us/style-guide/global-communications/writing-tips) unless marked otherwise.

- **Short, simple sentences** in the usual order: subject, verb, object. Microsoft: "Write short, simple sentences" and use "standard word order (that is, subject + verb + object)." Link two clauses at most.
- **No idioms, slang or culture-specific references.** Microsoft: "Avoid idioms, colloquial expressions, and culture-specific references." Write "Session recap", not "That's a wrap"; "comfortable", not "comfy"; "feedback", not "squeal".
- **One verb instead of a phrasal verb** where a plain one exists (our rule, because phrasal verbs are a kind of idiom and translate word by word badly): "appear", not "show up"; "automatically", not "by itself"; "remove", not "take down".
- **One word for one idea, every time.** Microsoft: "Use one word for a concept, and use it consistently." The word list above is the list of those words.
- **Add the verb when a word could be a noun or a verb.** Microsoft: "If necessary for clarity, include verbs in short headings and UI labels." A button says "Add to queue", not "Queue".
- **Keep "the", "that" and "who"** in sentences, even when English reads fine without them. Microsoft: "Include articles, such as *the*" and "Include *that* and *who*."
- **No stacks of nouns.** Microsoft: "Avoid modifier stacks." Write "Address for joining from anywhere", not "Join from anywhere address".
- **Contractions: common ones only, and never mixed.** Microsoft: "Don't mix contractions and their spelled-out equivalents in UI text" and "Avoid ambiguous or awkward contractions, such as there'd, it'll, and they'd" ([use contractions](https://learn.microsoft.com/en-us/style-guide/word-choice/use-contractions)). Use can't, don't, isn't, couldn't, you're and it's.
- **Whole sentences with parameters**, never joined pieces, so a translator can move words around. This is already rule 2 in [languages.md](languages.md).
- **Common abbreviations only:** USB, GPU, QR. Microsoft: "Use only common abbreviations."
- **Leave room for longer text.** Translations run longer than English, and short strings grow the most. The W3C cites IBM figures of 200 to 300% for English strings of up to 10 characters translated into European languages ([Text size in translation](https://www.w3.org/International/articles/article-text-size)). Buttons and labels must wrap or grow, never cut off.

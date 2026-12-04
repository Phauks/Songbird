# Writing screen text

How Songbird words what people read on its screens. It follows the [Microsoft Writing Style Guide](https://learn.microsoft.com/en-us/style-guide/welcome/), the closest fit for a desktop app that runs mostly on Windows, with plain-words advice from the [GOV.UK guide to writing for user interfaces](https://www.gov.uk/service-manual/design/writing-for-user-interfaces). Trevor asked for one guide to follow and for sentence case (2026-12-04, thread "Review all user-facing text"). Where the two guides disagree, Microsoft wins. Songbird's own rules are marked as Trevor's or as ours.

How text is stored and translated is in [languages.md](languages.md). Every piece of text lives in `messages/en.json`.

## Capitals and punctuation

- **Sentence case everywhere.** Capitalize the first word only, plus proper nouns: Songbird, YouTube, GitHub, Steam Deck, Wi-Fi. Microsoft: "Use sentence-style capitalization in most titles and headings" and for "UI label (such as the name of a button or checkbox)" ([capitalization](https://learn.microsoft.com/en-us/style-guide/capitalization)). Feature names are not proper nouns, so it's "rented GPU", not "Rented GPU", in the middle of a sentence. When a sentence names a card or button, write the name as it appears on screen: "Open Device check".
- **No end punctuation on titles, labels, buttons, choices, switches or box hints.** Full sentences in notes, problems and help take a period. Microsoft: "Don't end text for buttons, radio buttons, labels, or checkboxes with a period" ([writing style](https://learn.microsoft.com/en-us/windows/apps/design/style/writing-style)) and "Don't use a period or a colon at the end of titles, headings, subheadings, and UI titles" ([top 10 tips](https://learn.microsoft.com/en-us/style-guide/top-10-tips-style-voice)). No colon after a label.
- **No em dash and no pipe** (Trevor, CLAUDE.md). Use a middle dot ` · ` to put two short facts side by side, or write two sentences.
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
- **Choices in one group share a shape:** "At the end of the night", "Right after each song", "At the size limit".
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

## Words we use

| Use | Not |
| --- | --- |
| computer | laptop (except advice that is only about laptops, such as batteries) |
| TV (the big screen, in settings) · on stage (what is showing there) | TV stage |
| host screen | admin, admin page |
| phone | device, client |
| rented GPU | cloud, remote GPU, graphics card |
| song downloader | yt-dlp (except in problem details for the host) |
| queue | list, playlist |
| tap | click |
| sign in, sign out | log in, log out |

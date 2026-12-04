# Party games

Party games are optional extras the host turns on from the **Party games** card in admin (Trevor, 2026-12-03, parked; design approved 2026-12-04: "look cool. get it in"). The design doc is https://claude.ai/artifact/QMFh8kiaw7pUCrcsHzzXNc and the approved mockups are https://claude.ai/artifact/EgPJ6xaAokKaoezH5esTYK. Everything is off until the host turns the card on, and every part has its own switch, following Trevor's wish for several options as settings rather than one locked choice.

This file describes what is built. Open questions in the design doc were not answered, so the doc's recommended defaults apply: song-fair ranking, everyone votes, and Leaderboard, Crowd vote and Awards all on once the card is on.

## What is built

- **Leaderboard.** Standings for the night, on the stage between songs (6 s, `STANDINGS_SECONDS`) and on a Standings tab on phones. Ranked by best song, average of the top 3, total, cheers or crowd votes. The score can be song-fair, plain, or placings (3, 2, 1 points per rotation round). Ties go to more cheers, then whoever sang first. "Kind mode" hides the places below the top 3.
- **Crowd vote.** For 15 s after a song (`VOTE_SECONDS`), phones can give 1 to 5 stars or a thumbs up. A singer can't vote on their own song, one vote per phone (kept by a hash of the device id, never the id itself), and the host can limit votes to phones on the home Wi-Fi. Phones that reach the room through the relay or a tunnel connect from this computer's loopback address, which is how Wi-Fi is told apart (`isLoopback` in `src/lib/core/room/hub.ts`).
- **Awards.** Steadiest voice, On the beat, Best vibrato and Crowd favorite, from the scoring extras and the votes.
- **Fairness while ranked.** With the leaderboard on, "Same speed for everyone" holds tempo at 1.00x and "No guide vocals" holds the vocals fader at 0 (`withMix` in `src/lib/core/room/room.ts`). Key changes stay allowed, since they help a voice without making the song easier to score.

## Battle

Pick **Battle** as the game on the Party games card. Two to four singers sing the same song, the fairest contest since song, key, speed and mix are the same for everyone (design doc, Fairness). Rules are in `src/lib/core/party/battle.ts`.

- **Starting one.** The host taps Battle on a queued song and sets it up in the Battle sheet, or a phone challenges someone from its next queued song ("Challenge someone"); the other phone gets Accept or Not this time, and an unanswered challenge lapses after 5 minutes. The battle keeps the song's place in the fair rotation. The host can turn challenges from phones off.
- **Formats.** Side by side: everyone sings the whole song at once, each on their own mic, so scoring ignores song parts. Take turns: the song back to back, one singer each, the shorter version unless the host picked a length. Trade lines: the lines are split with the usual parts rules (`src/lib/core/lyrics/parts.ts`).
- **Who wins.** Score (default), crowd vote, half of each, or cheers. Cheers judge Take turns only, since a cheer from a phone is for the whole song. With a crowd judge, voting opens after each battle song even when the Crowd vote extra is off, and on a side by side or trade lines song each singer gets their own vote. Ties go to the higher share in tune, then more cheers, then whoever sang first.
- **Rounds.** Best of 1 or Best of 3, on the same song. Score and cheers know each round's winner straight away, so a Best of 3 stops once someone has two wins; a crowd judge counts votes after the song, so all three rounds are sung and most round wins takes it. Our own choice, to avoid holding the next song for votes.
- **Fairness.** A battle on stage takes the same tempo and guide vocal locks as ranked songs, even with the leaderboard off. The Battle sheet shows the mic each singer will get and warns when a wired mic meets a phone, since phones hear more of the room (KaraFun help, as cited in the design doc).
- **Screens.** Stage: each singer's live score, share in tune and streak with a tug bar between two singers, then a winner card after the last song (10 s, or until the votes are in). Phones: the challenge card, the singer's own score against their rivals while singing, and per-singer votes.
- **Next songs.** Take turns and Best of 3 put their next song at the front of the queue as each one ends (`followUp`), so the battle runs straight through.

## Song-fair score

Our own design, not taken from a source; the numbers are first guesses to tune after real nights (`src/lib/core/party/fair-score.ts`).

- **Melody difficulty** from the song's `melody.json`: range from the 10th to 90th percentile note (12 to 24 semitones), notes per second (1.5 to 4) and the share of jumps of 5 semitones or more (up to 0.25), weighted 0.4, 0.4 and 0.2. A harder melody adds up to 5 points, an easy one takes up to 5 away.
- **Song history**: once a song has 3 or more past scores in the library, the adjustment is the room's baseline minus that song's average, limited to 15 points either way. The baseline is 80 until the library has 5 scores, then their mean.
- The plain score is always kept and shown next to it on the phone.

## Where it lives

- Rules: `src/lib/core/party/` (`settings.ts`, `tally.ts`, `standings.ts`, `fair-score.ts`, `fair-input.ts`, `battle.ts`), each with Vitest tests, plus `room-party.test.ts` for the room messages.
- Room state: `RoomState.party` (settings), `RoomState.tally` (the night's scored songs, at most 100) and `RoomState.challenges` (open battle challenges); a battle rides on its queue entry (`QueueEntry.battle`). The hub records a song into the tally when it ends with party games on. Messages: `party`, `partyReset` and `battle` (host), `vote`, `challenge` and `answerChallenge` (guests).
- Screens: `PartyGamesPanel` and `BattleSheet` (admin), `StageStandings`, `StageBattle` and `StageBattleWin` (stage), `PhoneVote`, `PhoneStandings`, `PhoneChallenge` and `PhoneBattle` (phones).

## Still to build

In this order: Roulette (ready songs only, passes, the wheel), Teams and team relay, then Twists and King of the stage.

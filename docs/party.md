# Party games

Party games are optional games and extras the host turns on in Games on the host screen, each with its own switch (Trevor, 2026-12-03, parked; design approved 2026-12-04: "look cool. get it in"). The design doc is https://claude.ai/artifact/QMFh8kiaw7pUCrcsHzzXNc and the approved mockups are https://claude.ai/artifact/EgPJ6xaAokKaoezH5esTYK. There is no switch for the whole of Games: every game (Battle, Roulette, Teams, King of the stage) and every extra has its own, they can run together, and all are off in a new room (Trevor, 2026-12-10: "why not just have the individual games toggled on or off? would rather you could see everything"; mockup https://claude.ai/artifact/E4jJHbzkXxjQ451Di3NNm4). Where this page says a game is "picked", read "its switch is on".

This file describes what is built. Open questions in the design doc were not answered, so the doc's recommended defaults apply: song-fair ranking, everyone votes, and Leaderboard, Crowd vote and Awards all on once the card is on.

## What is built

- **Leaderboard.** Standings for the night, on the stage between songs (6 s, `STANDINGS_SECONDS`) on a Standings tab on guest devices, and as the Standings card in Games on the host screen while a game has standings (`standingsShown`; Trevor, 2026-12-05: "any page the guest has access to, the host should have access to"). Ranked by best song, average of the top 3, total, cheers or crowd votes. The score can be song-fair, plain, or placings (3, 2, 1 points per rotation round). Ties go to more cheers, then whoever sang first. "Kind mode" hides the places below the top 3.
- **Crowd vote.** For 15 s after a song (`VOTE_SECONDS`), phones can give 1 to 5 stars or a thumbs up. A singer can't vote on their own song, one vote per phone (kept by a hash of the device id, never the id itself). Every phone in the room may vote: all of them join through the Songbird relay, so the earlier "only phones on the home Wi-Fi" choice was removed (2026-12-04).
- **Awards.** Steadiest voice, On the beat, Best vibrato, Crowd favorite and Bravest (most songs sung with a twist; on a tie, whoever got there first), from the scoring extras, the votes and the twists.
- **Twists.** See below.
- **Fairness while ranked.** With the leaderboard on (or Teams or King of the stage playing), "Same speed for everyone" holds tempo at 1.00x and "No guide vocals" holds Lead vocals at 0 (`mixLocks` in `src/lib/core/party/locks.ts`). The host's own level and tempo stay in the room's mix: the locks change only what plays (`playedMix`, `playedRate`), so both come back once Games stops holding them. In the Mixer a held Lead fader shows a gold lock with the level that plays, Tempo shows the same lock, and a Games tag under the faders opens Games (Trevor, 2026-12-10, approved mockup https://claude.ai/artifact/HGto3rErAPFHJ9WyyR2xe4). Key changes stay allowed, since they help a voice without making the song easier to score.

## Battle

Pick **Battle** as the game in Games. Two to four singers sing the same song, the fairest contest since song, key, speed and mix are the same for everyone (design doc, Fairness). Rules are in `src/lib/core/party/battle.ts`.

- **Starting one.** The host taps Battle on a queued song and sets it up in the Battle sheet, or a phone challenges someone from its next queued song ("Challenge someone"); the other phone gets Accept or Not this time, and an unanswered challenge lapses after 5 minutes. The battle keeps the song's place in the queue. The host can turn challenges from phones off.
- **Formats.** Side by side: everyone sings the whole song at once, each on their own mic, so scoring ignores song parts. Take turns: the song back to back, one singer each, the shorter version unless the host picked a length. Trade lines: the lines are split with the usual parts rules (`src/lib/core/lyrics/parts.ts`).
- **Who wins.** Score (default), crowd vote, half of each, or cheers. Cheers judge Take turns only, since a cheer from a phone is for the whole song. With a crowd judge, voting opens after each battle song even when the Crowd vote extra is off, and on a side by side or trade lines song each singer gets their own vote. Ties go to the higher share in tune, then more cheers, then whoever sang first.
- **Rounds.** Best of 1 or Best of 3, on the same song. Score and cheers know each round's winner straight away, so a Best of 3 stops once someone has two wins; a crowd judge counts votes after the song, so all three rounds are sung and most round wins takes it. Our own choice, to avoid holding the next song for votes.
- **Fairness.** A battle on stage takes the same tempo and guide vocal locks as ranked songs, even with the leaderboard off. The Battle sheet shows the mic each singer will get and warns when a wired mic meets a phone, since phones hear more of the room (KaraFun help, as cited in the design doc).
- **Screens.** Stage: each singer's live score, share in tune and streak with a tug bar between two singers, then a winner card after the last song (10 s, or until the votes are in). Phones: the challenge card, the singer's own score against their rivals while singing, and per-singer votes.
- **Next songs.** Take turns and Best of 3 put their next song at the front of the queue as each one ends (`followUp`), so the battle runs straight through.

## Roulette

Pick **Roulette** as the game. A spin decides who sings, what, or both, and puts the result first in the queue, so the normal rotation carries on after it. Rules are in `src/lib/core/party/roulette.ts`, the song pool in `roulette-pool.ts`.

- **What spins.** Both (a singer and a song, default), Singer (whose queued song plays next), Song (a song for whoever is up next), Duet partner (someone joins the next song), or Twist (a twist for the next song, from those that would work on it).
- **Songs.** From favorites and songs sung on earlier nights (each on its own switch), and only ones ready on this computer unless the host allows others, since getting a new song ready takes minutes (docs/architecture.md, "Separation today"). Songs already queued tonight are avoided while others remain. A host list and "fits the singer's range" from the design are not built yet.
- **Singers.** Everyone here (phones in the room plus everyone singing tonight), volunteers who switched on "I'm in" on their phone, or the three who waited longest.
- **Passes.** 0 to 3 each (1 by default), for song spins: the singer swaps the spun song for another from their phone, up to when it starts. On stage the countdown starts again. UltraStar Deluxe's jokers and SingStar Party's Shuffle Token are the models (design doc).
- **When.** When the host taps Spin now (default), before every song, or before every third song. A spin with nothing to pick lets the queue carry on.
- **Mystery song.** The title stays hidden on the TV's up next, the reveal and phones until the song starts.
- **Screens.** Stage: a reel of names (or titles) that spins and lands under the pointer during the get ready countdown, then the reveal; with motion set to Reduce it shows the result straight away. Phones: "You're up" with Sing it or Use a pass, and the "I'm in" switch.

## Teams

Pick **Teams** as the game. Two to four teams, each with a color (blue, gold, pink, violet) and a name the host can change, take turns singing, with singers who have sung less going first inside each team. Rules are in `src/lib/core/party/teams.ts`.

- **Joining.** People pick a team on their phone (default), the host assigns them, or Shuffle evenly deals everyone here and everyone singing tonight out at random, so team sizes differ by at most one. With Shuffle evenly, someone who arrives later goes to the team with the fewest people, from their phone or when they add a song. The host can move anyone to the next team, and shuffle again at any time.
- **Turns.** Each time a song is added, or the teams change, the queue is dealt out one song from each team in turn, starting with the team after the one that sang last. Songs from people on no team come after each round of teams. The host can still move songs by hand between additions.
- **Team score.** The average of the team's songs (default), their total, or the average of its best 3. Points come from scores (default; song-fair unless the leaderboard is set to plain), crowd votes, or cheers. A song counts for the team it was sung for (`SongTally.team`), so moving someone later leaves their earlier songs with their old team: our own choice.
- **Team relay.** With the switch on, the host can make a queued song a team relay: the whole team sings it, up to four singers, the queued singer first, with the lines split by the usual parts rules (`src/lib/core/lyrics/parts.ts`).
- **Fairness.** Teams playing take the same tempo and guide vocal locks as ranked songs, even with the leaderboard off.
- **Screens.** Stage: the team scoreboard between songs (even with the leaderboard off), which team is up, and the team's color on the Now singing label. Phones: Pick your team, the team you are on, and team scores on the Standings tab. Host screen: the team settings sit in the Teams card in Games rather than the mockup's separate sheet, like the other games' settings. End teams sets the game back to None.

## Twists

An extra, off by default: dares drawn before a song, made only from switches Songbird already has (design doc): Key up 2, A bit faster (1.15x), Lyrics vanish for one chorus, No guide vocals, Notes lane only, Slow ballad (0.85x). Rules are in `src/lib/core/party/twists.ts`, the mix changes in `twist-mix.ts`.

- **Which and how often.** The host picks which twists can come up (all by default) and how often: sometimes (about one song in three, our own pick, default), every song, or the singer's choice, where the singer's phone gets a Draw a twist button for their next song. A twist is drawn as Next is pressed, for the song about to start.
- **Only twists that change something.** A twist comes up only when it would do something: Key up stays within the host's key range, the speed twists within the tempo limits, Lyrics vanish needs a chorus sung twice in the song's lyrics (the first repeat, found as Shorter finds repeats), and No guide vocals needs the vocals fader above 0. While a contest holds the fairness locks (leaderboard, Teams or King of the stage), the speed twists and No guide vocals are left out, so nobody is ranked on a different speed or with a different mix. Battles get no twists. All of this is our own reading of the design.
- **While the song plays.** Key up works through the song's own key change. The speed twists set the tempo and No guide vocals the vocals fader, and both go back once the next song starts (the fader to where it was). Lyrics vanish hides the words for the second chorus; Notes lane only hides them for the whole song and shows the notes lane even if the host has it off.
- **Passes.** The singer can drop a twist with a pass from their phone until the song starts, using the same passes as Roulette (0 to 3 each, `passes.ts`).
- **Bonus.** Off by default. When on, a twisted song adds 5 points (our own pick) to its song-fair score; the plain score stays as sung, and a score can go past 100.
- **Screens.** Stage: the twist card during the get ready countdown, with the allowed twists and this one lit, and the count-in. Phones: the twist with Use a pass, or Draw a twist. Admin: the queue shows each song's twist.

## King of the stage

Pick **King of the stage** as the game. The top scorer holds a crown until someone beats them on any song (design doc). It is worked out from the night's tally (`src/lib/core/party/king.ts`), so nothing extra is stored. The score is the leaderboard's: song-fair unless the host picked plain (placings count as song-fair, since a crown is won on one song), and only a higher score takes the crown, so a tie keeps it: our own rules. The game takes the fairness locks, and the stage shows the standings between songs even with the leaderboard off.

The design drew no mockup for this game, so instead of a new screen it adds a crown card to the approved leaderboard between songs (who took it from whom, or kept it), a crown tag on the Now singing label while the holder sings, and a crown row at the top of the phones' Standings tab.

## Song-fair score

Our own design, not taken from a source; the numbers are first guesses to tune after real nights (`src/lib/core/party/fair-score.ts`).

- **Melody difficulty** from the song's `melody.json`: range from the 10th to 90th percentile note (12 to 24 semitones), notes per second (1.5 to 4) and the share of jumps of 5 semitones or more (up to 0.25), weighted 0.4, 0.4 and 0.2. A harder melody adds up to 5 points, an easy one takes up to 5 away.
- **Song history**: once a song has 3 or more past scores in the library, the adjustment is the room's baseline minus that song's average, limited to 15 points either way. The baseline is 80 until the library has 5 scores, then their mean.
- The plain score is always kept and shown next to it on the phone.

## Where it lives

- Rules: `src/lib/core/party/` (`settings.ts`, `tally.ts`, `standings.ts`, `fair-score.ts`, `fair-input.ts`, `battle.ts`, `roulette.ts`, `roulette-pool.ts`, `teams.ts`, `twists.ts`, `twist-mix.ts`, `passes.ts`, `king.ts`), each with Vitest tests, plus `room-party.test.ts` for the room messages.
- Room state: `RoomState.party` (settings), `RoomState.tally` (the night's scored songs, at most 100) and `RoomState.challenges` (open battle challenges) , `RoomState.roulette` (volunteers, passes used) and `RoomState.teams` (tonight's teams); a battle, spin, team relay or twist rides on its queue entry (`QueueEntry.battle`, `QueueEntry.roulette`, `QueueEntry.team`, `QueueEntry.twist`). The hub records a song into the tally when it ends with any game or extra on (`partyOn`). Messages: `party`, `partyReset`, `battle`, `spin`, `teamName`, `teamMove`, `teamShuffle` and `teamRelay` (host), `vote`, `challenge`, `answerChallenge`, `pass`, `volunteer`, `joinTeam`, `askTwist` and `dropTwist` (guests).
- Screens: `GamesPlace` (a list beside its details, built with the kit part `SectionsPlace`, the same part Settings uses, where the list and the open row scroll separately: every game and extra is a row with its own switch, and the row that is open shows its settings from `BattleOptions`, `RouletteOptions`, `TeamsOptions` or `GameExtras`, whether it is on or off; Fairness and Standings are rows too), `HostStandings` (with Reset standings) and `BattleSheet` (host screen; Games layout mockup, 2026-12-10, https://claude.ai/artifact/E4jJHbzkXxjQ451Di3NNm4). Pitch and scoring (`ScoringPanel`) is a section of Settings, since it is set once and works without any game. `StageStandings`, `StageTeams`, `StageTwist`, `StageBattle`, `StageBattleWin` and `StageWheel` (stage), `PhoneVote`, `PhoneStandings`, `PhoneChallenge`, `PhoneBattle`, `PhoneSpin`, `PhoneTeamPick` and `PhoneTwist` (phones).

## Still to build

The approved design is built. Ideas the design listed but did not draw (Finish the line, Lightning round, Karaoke bingo, Room against room) and a party summary in the night's recap are not.

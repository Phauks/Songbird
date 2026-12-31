<script lang="ts">
	import { everyFrame } from '#lib/client/frame-loop.ts';
	import { followNewBuilds } from '#lib/client/new-builds.svelte.ts';
	import { songPlaying } from '#lib/core/updates/reload.ts';
	// The Soundstage, built from the approved Stage mockup (2026-12-03). The design is a 1600 by 900
	// canvas, scaled to fit whatever screen the window is on and widened or heightened to fill it.
	import { m } from '#lib/paraglide/messages.js';
	import { onDestroy, onMount } from 'svelte';
	import { backGoesUp } from '#lib/client/back-steps.svelte.ts';
	import BrandBar from '#lib/ui/kit/BrandBar.svelte';
	import { formatDuration, hostKey, leaveRoom, outputId, rememberShowPage, RoomConnection } from '#lib/client/room.svelte.ts';
	import { showRoomLanguage } from '#lib/client/language.svelte.ts';
	import { stageLanguage } from '#lib/core/languages/languages.ts';
	import { artFor } from '#lib/core/songs/art.ts';
	import { stageAudio } from '#lib/client/beeps.ts';
	import { SongSound } from '#lib/client/song-sound.svelte.ts';
	import { positionOf } from '#lib/client/stem-player.ts';
	import { sameSinger, singersOf, songSecondsAt } from '#lib/core/room/queue.ts';
	import { STRICTNESS } from '#lib/core/singing/scoring.ts';
	import { scoringOn } from '#lib/core/singing/live-score.ts';
	import { SLOT_COLORS } from '#lib/ui/mics.ts';
	import NotesLane from '#lib/ui/NotesLane.svelte';
	import { lyricsHidden, vanishSpan } from '#lib/core/party/twists.ts';
	import StageBattle from '#lib/ui/StageBattle.svelte';
	import { kingOn, partyOn, teamsOn } from '#lib/core/party/settings.ts';
	import { crownOf } from '#lib/core/party/king.ts';
	import { entryTeam } from '#lib/core/party/teams.ts';
	import { teamName, TWIST_WORDS } from '#lib/client/party-words.ts';
	import CheerIcon from '#lib/ui/CheerIcon.svelte';
	import { CHEERS } from '#lib/ui/cheers.ts';
	import StageBetweenSongs from '#lib/ui/StageBetweenSongs.svelte';
	import { betweenSongs } from '#lib/core/stage/between-songs.ts';
	import { FrameClock, steadyDelay } from '#lib/core/stage/frame-clock.ts';
	import StageSongBar from '#lib/ui/StageSongBar.svelte';
	import LiveScore from '#lib/ui/LiveScore.svelte';
	import StagePreparing from '#lib/ui/StagePreparing.svelte';
	import StageChannel from '#lib/ui/StageChannel.svelte';
	import StageJoin from '#lib/ui/StageJoin.svelte';
	import { stageParts, type StageParts } from '#lib/core/stage/stage-parts.ts';
	import { keeper } from '#lib/core/stage/steady.ts';
	import StageNotice from '#lib/ui/StageNotice.svelte';
	import RecapStage from '#lib/ui/RecapStage.svelte';
	import StageSidePanel from '#lib/ui/StageSidePanel.svelte';
	import { sidePanel } from '#lib/core/stage/side-panel.ts';
	import { hiddenTitle } from '#lib/core/party/roulette.ts';
	import { libraryFacts, SongFacts, type LibraryFact } from '#lib/client/facts.svelte.ts';
	import { factAt, stripShowing, visibleFacts } from '#lib/core/songs/facts.ts';
	import { songEndSeconds } from '#lib/core/prep/prep.ts';
	import { shownRoomCode, singerNames } from '#lib/client/words.ts';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import StageBackground from '#lib/ui/StageBackground.svelte';
	import StageVideo from '#lib/ui/StageVideo.svelte';
	import LyricsView from '#lib/ui/LyricsView.svelte';
	import LyricsCue from '#lib/ui/LyricsCue.svelte';
	import SingersCredit from '#lib/ui/SingersCredit.svelte';
	import { envelopesFile, lyricsFile, melodyFile, romanFile } from '#lib/client/song-file.svelte.ts';
	import {
		inLongBreak,
		lookForSong,
		videoLayout,
		lyricWindow,
		type ShownLine,
		lyricsBoxHeight,
		lyricSizeFor,
		lyricTextWidth,
		LYRIC_SIZES,
		palette,
		reducedMotion
	} from '#lib/core/stage/look.ts';
	import { SongMapFetch } from '#lib/client/song-map.svelte.ts';
	import { SongPartsFetch } from '#lib/client/song-parts.svelte.ts';
	import { castFor, partsFor, soloSlot } from '#lib/core/lyrics/parts.ts';
	import { lineTags, recordingHeads, recordingTags } from '#lib/ui/parts-format.ts';
	import { twoVoices } from '#lib/core/singing/two-voices.ts';
	import { breakAt, heldLines, linesFromLyrics, plainMap, SKIP_NOTICE_SECONDS } from '#lib/core/playback/trim.ts';
	import { playedMix } from '#lib/core/party/locks.ts';
	import Fill from '#lib/ui/kit/Fill.svelte';

	let room = $state<RoomConnection | null>(null);
	// The Soundstage has no levels: Back does nothing once, so a touch on its edge does not leave it (src/lib/core/navigation/back.ts).
	backGoesUp({ depth: () => 0, up: () => {} });
	// A new build after a deploy: reload by itself between songs (src/lib/core/updates/reload.ts).
	onMount(() => followNewBuilds(() => songPlaying(room?.state)));
	let missingKey = $state(false);
	let scale = $state(1);
	let canvasWidth = $state(1600);
	let canvasHeight = $state(900);

	// The canvas keeps at least 1600 by 900 design pixels and grows on the longer side, so it
	// fills a window of any shape with no dark bars at the edges. A screen held upright gets at least
	// 900 by 1600 instead, so words keep a readable size, and stacks Up next under the stage.
	let upright = $state(false);
	/** The logo bar's height on the screen: taller when the song wraps to a second row. */
	let barHeight = $state(84);

	function fit() {
		upright = innerHeight > innerWidth;
		scale = upright ? Math.min(innerWidth / 900, innerHeight / 1600) : Math.min(innerWidth / 1600, innerHeight / 900);
		canvasWidth = innerWidth / scale;
		canvasHeight = innerHeight / scale;
	}

	// Not this room's host, or no room: off to the room-code page rather than a dead end.
	$effect(() => {
		if (room?.lost) void leaveRoom();
	});

	onMount(() => {
		fit();
		rememberShowPage();
		const key = hostKey();
		if (!key) {
			missingKey = true;
			void leaveRoom();
			return;
		}
		room = new RoomConnection('stage', { hostKey: key, output: outputId('stage') });
		room.connect();
		const connection = room;
		// The song clock for the lane moves every frame, not only on the quarter-second tick: each
		// frame is drawn for when it reaches the screen, from the frame's own time rather than the
		// moment its callback runs, and with a speaker delay that never jumps about (frame-clock.ts).
		const clock = new FrameClock();
		let delay: number | null = null;
		let last: number | null = null;
		return everyFrame(({ time: frameTime }) => {
			serverNow = connection.toServer(clock.frame(frameTime, performance.now(), Date.now()));
			delay = steadyDelay(delay, sound.heardDelay(), last === null ? 0 : (frameTime - last) / 1000);
			heardDelay = delay;
			last = frameTime;
		});
	});
	onDestroy(() => room?.close());

	// Song audio, while the host has the song on for this Soundstage (Screens card). It shares the
	// beeps' AudioContext, so the delay check measures the music's path.
	const sound = new SongSound(() => room, { context: stageAudio, ownContext: false });

	/** The server's clock in ms, every animation frame. */
	let serverNow = $state(Date.now());
	/** Seconds from the room's clock to the speakers (stem-player.ts heardDelaySeconds). */
	let heardDelay = $state(0);

	const live = $derived(room?.state ?? null);
	// The Soundstage shows the language the host set for it, not one picked on this device's host screen.
	$effect(() => {
		if (live) showRoomLanguage(stageLanguage(live.languages));
	});
	const entry = $derived(live?.nowPlaying ?? null);
	const joinUrl = $derived(live?.join.url ?? '');
	const elapsed = $derived(room?.elapsed ?? 0);
	/** Seconds the song plays for once intros, breaks and endings are trimmed (trim.ts). */
	const playLength = $derived(room?.playLength ?? 0);
	const prep = $derived(entry ? room?.prep[entry.song.id] : undefined);
	const held = $derived(!!live?.playback?.held);
	const songEnd = $derived(entry ? (live?.playback?.plan ? playLength : songEndSeconds(entry, prep)) : 0);
	const progress = $derived(entry ? Math.min(100, (elapsed / songEnd) * 100) : 0);
	// The song's files from the room, each asked for again as its prep moves on (song-file.svelte.ts).
	// Nothing is fetched while finding the tune is off (Admin, Pitch and scoring), or romanized
	// lyrics while romanization is off.
	const melodyLoad = melodyFile();
	const lyricsLoad = lyricsFile();
	const envelopesLoad = envelopesFile();
	const romanLoad = romanFile();
	$effect(() => melodyLoad.follow(live?.scoring.tune ? entry?.song : null, prep?.step, prep?.source?.ref));
	$effect(() => lyricsLoad.follow(entry?.song, prep?.step, prep?.source?.ref));
	$effect(() => envelopesLoad.follow(entry?.song, prep?.step, prep?.source?.ref));
	$effect(() => romanLoad.follow(display && display.romanization !== 'off' ? entry?.song : null, prep?.step, prep?.source?.ref));
	const melody = $derived(melodyLoad.value);
	const lyrics = $derived(lyricsLoad.value);
	const envelopes = $derived(envelopesLoad.value);
	const roman = $derived(romanLoad.value ?? []);


	/**
	 * Original song time in seconds as it is heard, smooth for the lane (negative during the get
	 * ready countdown). Skipped parts are left out, so lyrics, notes and scoring stay with the
	 * music. The audio leaves on the room's clock and reaches the speakers `heardDelay` later, so
	 * the words are drawn that much later too.
	 */
	const songTime = $derived(live ? songSecondsAt(live, serverNow - heardDelay * 1000) : 0);
	const countdown = $derived(entry && songTime < 0 ? -songTime : 0);
	// Parts of the TV the host shows or hides (TV display card, mockup approved 2026-12-04).
	// Worked out again every frame from the clock: `steady` keeps the same object while nothing in it
	// changes, so what reads them runs again only on a real change (core/stage/steady.ts).
	const keepParts = keeper<StageParts | null>();
	const keepBetween = keeper<ReturnType<typeof betweenSongs> | null>();
	const keepSide = keeper<ReturnType<typeof sidePanel>>();
	const keepLines = keeper<ShownLine[]>();
	const parts = $derived(keepParts(live ? stageParts(live.display, !!entry && countdown <= 0, live.joinShownUntil, serverNow) : null));
	/** The battle winner, score or leaderboard card before the countdown (between-songs.ts). */
	const between = $derived(keepBetween(live ? betweenSongs(live, entry, countdown, serverNow) : null));
	/** King of the stage: whether someone singing now holds the crown. */
	const crowned = $derived.by(() => {
		if (!live || !entry || !kingOn(live.party)) return false;
		const crown = crownOf(live.tally, live.party);
		return !!crown && singersOf(entry).some((name) => sameSinger(name, crown.name));
	});
	/** Playing Teams: the team singing now, for its color on the Now singing label. */
	const singingTeam = $derived.by(() => {
		if (!live || !entry || !teamsOn(live.party)) return null;
		const team = live.teams.find((t) => t.id === entryTeam(live.teams, entry));
		return team ? { id: team.id, name: teamName(team) } : null;
	});
	const singers = $derived(
		entry
			? singersOf(entry).map((name, i) => {
					const mics = live?.mics.filter((mic) => mic.singer !== null && sameSinger(mic.singer, name)) ?? [];
					const heard = mics.map((mic) => room?.live?.mics[mic.id]).find((x) => x && sameSinger(x.score.singer, name));
					const colors = (live?.display && palette(live.display).singers) || SLOT_COLORS;
					return { name, color: colors[i % colors.length], live: heard };
				})
			: []
	);
	// The Notes lane only twist shows the lane even when the host has it off.
	const laneOn = $derived((!!live?.display.notesLane || (!!live && partyOn(live.party) && entry?.twist?.kind === 'notesOnly')) && !!melody);

	// Song facts (approved mockups 2026-12-03 and 2026-12-05): they take turns with Up next in the
	// side panel while someone sings and while the next singer gets ready, so they stay out of the
	// singing space, and fill the screen as a facts channel from the library when nobody is queued.
	const nowFacts = new SongFacts();
	const nextFacts = new SongFacts();
	let library = $state<LibraryFact[]>([]);
	let idleSince = $state(0);
	// The TV display card can switch song facts off on the TV; the Song facts card keeps the details.
	const factSettings = $derived(live?.display.facts ? live.facts : null);
	const hidden = $derived(live?.hiddenFacts ?? []);
	const nextEntry = $derived(!entry ? (live?.queue[0] ?? null) : null);
	$effect(() => void nowFacts.load(entry?.song.id ?? null));
	$effect(() => void nextFacts.load(nextEntry?.song.id ?? null));
	const nowList = $derived(visibleFacts(nowFacts.facts, hidden));
	const betweenFacts = $derived(factSettings?.betweenSongs ? visibleFacts(nextFacts.facts, hidden) : []);
	const idle = $derived(!!live && !entry && live.queue.length === 0 && !!factSettings?.idleChannel);
	$effect(() => {
		if (!idle) {
			library = [];
			return;
		}
		idleSince = Date.now();
		let stopped = false;
		const load = () => libraryFacts(30).then((items) => !stopped && (library = items));
		void load();
		// New songs get saved through the night, so the channel picks them up now and then.
		const timer = setInterval(load, 15 * 60_000);
		return () => {
			stopped = true;
			clearInterval(timer);
		};
	});
	const idleSeconds = $derived(((room?.now ?? idleSince) - idleSince) / 1000);
	const idleItem = $derived(idle && factSettings ? factAt(library, idleSeconds, factSettings.interval) : null);
	const idleIndex = $derived(factSettings ? Math.floor(idleSeconds / factSettings.interval) : 0);
	/** The facts that take turns in the side panel now; none while a mystery song keeps its title hidden. */
	const sideFacts = $derived.by(() => {
		if (!factSettings || idle) return [];
		if (entry) {
			if (hiddenTitle(entry, false)) return [];
			const gettingReady = !!between || countdown > 0;
			return (gettingReady ? factSettings.betweenSongs : stripShowing(factSettings, elapsed)) ? nowList : [];
		}
		return nextEntry && !hiddenTitle(nextEntry, false) ? betweenFacts : [];
	});
	/** One fact at a time (Trevor, 2026-12-04), from the song's own clock while one is on stage. */
	const side = $derived(keepSide(sidePanel(entry ? elapsed : serverNow / 1000, parts?.upNext !== false, sideFacts.length)));

	// When a song ends the room itself moves on (src/lib/core/room/song-end.ts), so it works with
	// no Soundstage open; the host chooses whether the next song starts by itself.
	// Stage look and lyric reading (approved mockups 2026-12-03, src/lib/core/stage/look.ts).
	let systemReduced = $state(false);
	onMount(() => {
		const query = matchMedia('(prefers-reduced-motion: reduce)');
		systemReduced = query.matches;
		const change = () => (systemReduced = query.matches);
		query.addEventListener('change', change);
		return () => query.removeEventListener('change', change);
	});
	const display = $derived(live?.display ?? null);
	const reduced = $derived(display ? reducedMotion(display.motion, systemReduced) : systemReduced);
	const colorsNow = $derived(display ? palette(display) : null);
	const lookNow = $derived(display ? lookForSong(display, live?.history.length ?? 0) : null);
	// Video mode: the song's music video, saved by the room from the rented GPU (prep.ts).
	const videoSrc = $derived(entry && prep?.playable ? prep.audio?.video : undefined);
	const videoWhere = $derived(display ? videoLayout(display, !!videoSrc) : 'none');
	const showAside = $derived(!parts || !!side || parts.joinCode || (!!videoSrc && videoWhere === 'corner'));
	const videoClock = $derived.by(() => {
		const position = positionOf(live?.playback ?? null);
		return { time: songTime, playing: position.playing, rate: position.playing ? position.rate : 1 };
	});
	// While a cue shows (cueWaiting, below), it takes the current line's place. A line that is done
	// stays current until the next one starts, except in a break with its timer (breakNow).
	const shownLines = $derived.by(() => keepLines(display && entry ? lyricWindow(lyrics, songTime, display.lines, reduced, roman, cueWaiting, !breakNow) : []));
	// Duets and groups (approved duet mockups, 2026-12-03): each line tagged with who sings it, in
	// their colour, or (two singers) placed on their side. Parts come from the room. Every
	// song asks, so with one guest the recording's own singers name the lines (approved mockup
	// "Singers on every line", 2026-12-05; Trevor: "We should always denote who sings what").
	const songParts = new SongPartsFetch();
	$effect(() => songParts.follow(entry?.song.id, live?.partsRev ?? 0, prep?.step));
	const duet = $derived.by(() => {
		// A side by side battle has no parts: everyone sings every line.
		if (!entry || singers.length < 2 || !songParts.lines.length || entry.battle?.format === 'side') return null;
		const song = partsFor(songParts.lines, songParts.saved, singers.length);
		return { song, cast: castFor(singers.length, song.parts, entry.cast) };
	});
	/** One guest or none: the recording's parts, when it has two or more singers. */
	const recording = $derived.by(() => {
		if (!entry || duet || singers.length > 1 || !songParts.lines.length || entry.battle?.format === 'side') return null;
		const song = partsFor(songParts.lines, songParts.saved, singers.length);
		return song.parts.length > 1 ? song : null;
	});
	const partColors = $derived((live?.display && palette(live.display).singers) || SLOT_COLORS);
	const tags = $derived.by(() => {
		const shown = shownLines.map((line) => ({ index: line.index, words: line.words.length }));
		if (duet) return lineTags(duet.song, duet.cast, singers, shown);
		return recording ? recordingTags(recording, partColors, shown) : undefined;
	});
	const heads = $derived(recording ? recordingHeads(recording, partColors) : singers);
	// Two singers at once (approved mockup "Two singers at once", 2026-12-06): where a line is sung
	// over the one before, the notes lane draws the backing vocals as a second track, each track in
	// the colour of its singer (src/lib/core/singing/two-voices.ts).
	const voices = $derived.by(() => {
		const parts = duet?.song ?? recording;
		if (!melody?.backing || !lyrics || !parts) return [];
		const cast = duet?.cast ?? parts.parts.map((p) => [p.id]);
		const colorOf = (i: number) => {
			const slot = soloSlot(parts, cast, i, lyrics.lines[i]?.words.length ?? 0);
			return slot === null ? null : (heads[slot]?.color ?? null);
		};
		return twoVoices(melody, lyrics.lines, colorOf);
	});
	const sides = $derived(heads.length === 2 && (!!duet || !!recording) && display?.partsView === 'sides');
	/** The height the lyrics have on the stage, in stage pixels. */
	let lyricsRoom = $state(0);
	/** The width the lyrics have on the stage, in stage pixels: an upright screen has less than a wide one. */
	let lyricsWide = $state(0);
	const boxOptions = $derived(
		display && lyrics
			? {
					px: LYRIC_SIZES[display.size],
					count: display.lines,
					roman: display.romanization !== 'off' && roman.some(Boolean),
					sides,
					heads: sides && heads.length === 2,
					width: lyricTextWidth(lyricsWide)
				}
			: null
	);
	/** The song's text size: the chosen one, or the largest under it whose lines fit the room (look.ts lyricSizeFor). */
	const lyricPx = $derived(boxOptions && lyrics ? lyricSizeFor(lyrics.lines, boxOptions, lyricsRoom) : 0);
	/** One lyrics box height for the whole song (Trevor, 2026-12-06), from the song and the reading settings. */
	const boxHeight = $derived(boxOptions && lyrics ? lyricsBoxHeight(lyrics.lines, { ...boxOptions, px: lyricPx }) : 0);
	/** Unison's credit for the singer labels, shown once the last line is sung (its terms ask for it at the end of the lyrics). */
	const creditNow = $derived.by(() => {
		const credit = lyrics?.singersFrom;
		const last = lyrics?.lines.at(-1)?.words.at(-1);
		return credit && (duet || recording) && last && songTime > last.end ? credit : null;
	});
	/** During a long instrumental gap the look comes forward. */
	const dimNow = $derived(display ? (entry && inLongBreak(lyrics, songTime) ? Math.min(display.dim, 15) : display.dim) : 55);
	// Breaks and skip notices (trim mockups approved 2026-12-03, src/lib/core/playback/trim.ts).
	const songMap = new SongMapFetch();
	$effect(() => songMap.follow(entry?.song.id, prep?.step, prep?.source?.ref));
	/** The server's song map, or sung lines from the timed lyrics until one exists, run on while the vocals do. */
	const mapNow = $derived(
		songMap.map ??
			(entry && lyrics?.lines.length
				? plainMap(entry.song.duration, heldLines(linesFromLyrics(lyrics.lines), melody ? [...melody.notes, ...(melody.backing ?? [])] : []))
				: null)
	);
	/** A twist (Party games) hides the lyrics: one chorus for Lyrics vanish, the whole song for Notes lane only. */
	const twistHidesLyrics = $derived(
		!!live && partyOn(live.party) && !!entry?.twist && lyricsHidden(entry, songTime, entry.twist.kind === 'vanish' && mapNow ? vanishSpan(mapNow.lines) : null)
	);
	const singing = $derived(!!entry && songTime >= 0 && live?.playback?.pausedAt == null);
	const breakNow = $derived(singing && mapNow ? breakAt(mapNow, songTime) : null);
	/**
	 * The break line shows, in the current line's place (approved mockup "I · Cue in the middle",
	 * 2026-12-06). It goes 2 s before the line (trim.ts BREAK_LEAD), so the line comes up in time
	 * to read, and nothing takes its place (Trevor, 2026-12-09: keep only the line, no dots).
	 */
	const cueWaiting = $derived(!!breakNow?.shows);
	const lastSkip = $derived(live?.playback?.lastSkip ?? null);
	const skipNotice = $derived(
		lastSkip && serverNow - lastSkip.at < SKIP_NOTICE_SECONDS * 1000
			? lastSkip.kind === 'end'
				? m.stage_ending_early()
				: lastSkip.kind === 'intro'
					? m.stage_intro_skipped({ seconds: Math.round(lastSkip.saved) })
					: m.stage_break_skipped({ seconds: Math.round(lastSkip.saved) })
			: ''
	);
	const laneVars = $derived(colorsNow ? `--lane-target: ${colorsNow.laneTarget};` : '');
</script>

<svelte:head><title>{m.stage_page_title()}</title></svelte:head>
<!-- Browsers only play sound after a press on the page: a tap, a click or a key. -->
<svelte:window onresize={fit} onpointerdown={() => stageAudio()} onkeydown={() => stageAudio()} />

{#if missingKey}
	<main class="locked">
		<h1>{m.stage_locked_title()}</h1>
		<p>{m.stage_locked_note()}</p>
	</main>
{:else}
	<div class="viewport soundstage">
		<div
			class="canvas"
			style:width="{canvasWidth}px"
			style:height="{canvasHeight}px"
			class:upright
			style:--stage-scale={scale}
			style:--bar-real="{barHeight}px"
			style:transform="translate(-50%, -50%) scale({scale})"
			 style={laneVars}>
			{#if display && lookNow}
				<StageBackground
					look={videoWhere === 'full' ? 'plain' : entry ? lookNow.look : display.look === 'plain' ? 'plain' : 'glow'}
					visualizer={lookNow.visualizer}
					shader={lookNow.shader}
					quality={display.quality}
					reactTo={display.reactTo}
					colors={entry?.song.colors ?? ['#7c5cff', '#2a1650']}
					art={entry ? (artFor(entry.song) ?? undefined) : undefined}
					t={entry ? songTime : serverNow / 1000}
					{envelopes}
					{reduced}
					dim={dimNow}
					songKey={entry?.id ?? ''}
				/>
			{/if}
			{#if videoSrc && videoWhere === 'full'}<StageVideo src={videoSrc} layout="full" song={videoClock} dim={dimNow} />{/if}
			{#if skipNotice}<div class="notice" role="status">{skipNotice}</div>{/if}
			<div class="grid" class:wide={!showAside}>
				<main>
					{#if live && (between || (entry && countdown > 0))}
						<StageBetweenSongs
							{live}
							{entry}
							card={between}
							{countdown}
							now={serverNow}
							{reduced}
						/>
					{:else if entry}
						{#if entry.battle && live && partyOn(live.party)}
							<StageBattle {entry} {singers} party={live.party} tally={live.tally} scored={scoringOn(live.scoring)} />
						{:else}
							{#if live && scoringOn(live.scoring) && singers.some((s) => s.live)}<div class="scores"><LiveScore {singers} /></div>{/if}
						{/if}

						{#if held}
							<StagePreparing {prep} now={room?.now} />
						{:else if laneOn && melody && live && live.display.laneStyle !== 'meter'}
							<NotesLane
								{melody}
								style={live.display.laneStyle}
								t={songTime}
								{lyrics}
								downbeats={mapNow?.downbeats ?? []}
								{singers}
								keyShift={live.mix.key}
								octaveFree={live.scoring.octaveFree}
								tolerance={STRICTNESS[live.scoring.strictness]}
								{voices}
								split={live.display.togetherLane === 'each'}
								scale={upright ? scale : 1}
							/>
						{:else if live?.display.notesLane && live.scoring.tune && !laneOn}
							<section class="lane" aria-label={m.stage_upcoming_notes()}>
								<div class="playhead"></div>
								<span>{m.stage_notes_after_prep()}</span>
							</section>
						{/if}

						<!-- The break line takes the current line's place inside the lyrics
						     (mockup E approved 2026-12-05, "I · Cue in the middle" 2026-12-06). -->
						{#snippet lyricsCue()}
							<LyricsCue pause={cueWaiting ? breakNow : null} {reduced} />
						{/snippet}
						<div class="words">
							<section class="lyrics {display?.position ?? 'middle'}" aria-label={m.stage_lyrics()} bind:clientHeight={lyricsRoom} bind:clientWidth={lyricsWide}>
								{#if twistHidesLyrics && entry?.twist}
									<p class="waiting">{TWIST_WORDS[entry.twist.kind].head()}</p>
								{:else if (shownLines.length || (cueWaiting && lyrics?.lines.length)) && display && colorsNow}
									<LyricsView
										lines={shownLines}
										size={display.size}
										font={display.font}
										highlight={display.highlight}
										palette={colorsNow}
										singerColor={singers[0]?.color ?? '#49b6ff'}
										backdrop={display.backdrop}
										romanization={display.romanization}
										{reduced}
										{tags}
										{sides}
										{heads}
										cue={singing ? lyricsCue : undefined}
										waiting={cueWaiting}
										boxHeight={boxHeight}
										songPx={lyricPx || undefined}
										wide={boxOptions?.width}
									/>
								{:else}
									{#if singing}{@render lyricsCue()}{/if}
									<p class="waiting">{m.stage_lyrics_after_prep()}</p>
								{/if}
								{#if creditNow}<SingersCredit credit={creditNow} />{/if}
							</section>
							{#if laneOn && melody && live?.display.laneStyle === 'meter'}
								<NotesLane
									{melody}
									style="meter"
									t={songTime}
									{singers}
									keyShift={live.mix.key}
									octaveFree={live.scoring.octaveFree}
									tolerance={STRICTNESS[live.scoring.strictness]}
								/>
							{/if}
						</div>

						<div class="progress">
							<span>{formatDuration(elapsed)}</span>
							<div class="bar"><Fill share={progress / 100} round={3} /></div>
							<span>{formatDuration(songEnd)}</span>
						</div>
					{:else if room?.library?.recap}
						<RecapStage recap={room.library.recap} />
					{:else if idleItem}
						<StageChannel item={idleItem} position={(idleIndex % library.length) + 1} total={library.length} />
					{:else}
						<section class="idle">
							<span class="label">{live?.queue.length ? m.stage_up_next() : m.stage_queue_empty()}</span>
							<h1 dir="auto">{live?.queue.length ? (live.queue[0].singer ? m.stage_up_next_you({ singers: singerNames(live.queue[0]) }) : m.stage_anyone_can_sing()) : parts?.joinCode === false ? m.stage_pick_on_phone() : m.stage_scan_to_pick()}</h1>
							{#if live?.queue.length}<span class="artist" dir="auto"
									>{(live.queue[0].singer ? m.stage_title_artist : m.stage_take_from_phone)({ title: live.queue[0].song.title, artist: live.queue[0].song.artist })}</span
								>{/if}
							{#if live?.queue.length}<span class="waits">{m.stage_host_starts_next()}</span>{/if}
						</section>
					{/if}
				</main>

				{#if showAside}
					<aside>
						{#if videoSrc && videoWhere === 'corner'}<StageVideo src={videoSrc} layout="corner" song={videoClock} />{/if}
						{#if side}<StageSidePanel {live} now={room?.now} onStage={!!entry} panel={side} facts={sideFacts} upNext={parts?.upNext !== false} {reduced} prep={room?.prep} />{/if}
						{#if live && parts?.joinCode}<StageJoin url={joinUrl} code={shownRoomCode(live.join)} />{/if}
					</aside>
				{/if}
			</div>

			<StageNotice connected={room?.connected ?? false} everConnected={room?.everConnected ?? false} {live} />
			<!-- Shown as soon as this Soundstage plays the song and the browser holds its sound, before a
			     song starts too, and focused, so the remote's OK key or a tap turns it on. -->
			{#if sound.blocked}
				<button class="sound" style:top="{barHeight / scale + 16}px" {@attach (button) => button.focus()} onclick={() => sound.resume()}><Volume2 size={28} aria-hidden="true" />{m.stage_turn_on_sound()}</button>
			{/if}
			{#if sound.error}<p class="audio-error" role="alert">{sound.error}</p>{/if}

			{#each room?.reactions ?? [] as cheer (cheer.id)}
				<div class="float" style:left="{cheer.left}%" style:color={CHEERS[cheer.reaction].color} aria-hidden="true">
					<CheerIcon reaction={cheer.reaction} size={54} />
					<span>{cheer.from}</span>
				</div>
			{/each}
		</div>
		<!-- Outside the scaled canvas, so the logo has the same place and size as on the host and guest
		     screens (BrandBar). -->
		<div class="stagebar" bind:clientHeight={barHeight}>
			<!-- The bird flies in and the sign lights up once when the Soundstage opens (docs/motion.md). -->
			<BrandBar neon="glow" motion="fly-in" still={reduced} compact>
				{#if entry && !between && countdown <= 0 && !(entry.battle && live && partyOn(live.party))}
					<StageSongBar
						{entry}
						{held}
						paused={live?.playback?.pausedAt != null}
						{singers}
						mix={live ? playedMix(live) : undefined}
						team={singingTeam}
						{crowned}
					/>
				{/if}
				<div class="meta">
					{#if !room?.connected}<span>{m.stage_connecting()}</span>
					{:else if parts?.phones !== false}<span>{m.stage_phones_connected({ count: room.listeners })}</span>{/if}
					{#if live && parts?.roomCode}<span class="code">{m.stage_room_code({ code: shownRoomCode(live.join) })}</span>{/if}
				</div>
			</BrandBar>
		</div>
	</div>
{/if}

<style>
	.locked {
		max-width: 32rem;
		margin: 20vh auto;
		padding: 1.5rem;
	}
	/* The Soundstage never scrolls, so the page keeps no room for a scrollbar. Every other page keeps
	   that room (scrollbar-gutter: stable in kit/scrollbars.css), which here left an empty strip down
	   the right side and moved the stage half a scrollbar to the left (Trevor, 2026-12-05: "vertical
	   line on right side of stage"). :has() is in every current browser
	   (https://developer.mozilla.org/en-US/docs/Web/CSS/:has). */
	:global(:root:has(.soundstage)) {
		scrollbar-gutter: auto;
	}
	.viewport {
		/* Cards on the Soundstage are read from across the room: they keep their roomier inside. */
		--card-pad: 1.25rem;
		position: fixed;
		inset: 0;
		overflow: hidden;
		background: var(--bg-stage);
	}
	.canvas {
		position: absolute;
		left: 50%;
		top: 50%;
		width: 1600px;
		height: 900px;
		padding: calc(var(--bar-real, var(--bar-h)) / var(--stage-scale, 1) + 8px) 40px 36px;
		background: var(--bg-stage);
		display: flex;
		flex-direction: column;
		gap: 24px;
		overflow: hidden;
	}
	/* Everything sits above the stage look (StageBackground). */
	.grid {
		position: relative;
	}
	/* The logo bar is not scaled with the canvas: it is --bar-h tall on the screen, and the canvas
	   starts its content under it. */
	.stagebar {
		position: absolute;
		inset: 0 0 auto;
		z-index: 4;
	}
	/* Phones and room code take the rest of the logo bar's row and fold onto two lines there when
	   the screen is narrow, rather than dropping under the logo. */
	.meta {
		flex: 0 1 auto;
		margin-inline-start: auto;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		align-items: center;
		gap: 4px 18px;
		font-size: 18px;
		color: var(--muted);
		text-align: end;
	}
	/* A narrow screen: phones and room code share the logo row, on two lines if they must, and the
	   song takes the row under it (StageSongBar). */
	@media (max-width: 640px) {
		.meta {
			flex: 1 1 0;
		}
	}
	@media (max-width: 899px) {
		.meta {
			font-size: 13px;
		}
		.meta .code {
			padding: 4px 10px;
		}
	}
	.code {
		text-transform: uppercase;
		padding: 8px 16px;
		border-radius: var(--radius-pill);
		background: var(--surface-3);
		color: var(--text);
		font-family: var(--font-display);
		font-weight: 700;
	}
	.grid {
		flex: 1;
		display: grid;
		grid-template-columns: minmax(0, 1fr) 400px;
		gap: 36px;
		min-height: 0;
	}
	.grid.wide {
		grid-template-columns: minmax(0, 1fr);
	}
	/* A screen held upright: Up next and the join code go under the stage, not beside it. */
	/* On a small screen the scaled canvas made its small words 7 to 9px tall. --read is 12px as seen on
	   the screen, in stage pixels: the small words are never smaller than that. */
	.upright {
		--read: min(12px / var(--stage-scale, 1), 32px);
	}
	.upright .grid {
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: minmax(0, 1fr) auto;
	}
	/* Under the stage the panel and the join code sit side by side, and the row is as tall as the
	   join code, so neither is squeezed or cut off (Trevor, 2026-12-13: on an upright phone Up next
	   was a thin bar and the join code ran off the bottom of the screen in a 300px high column). */
	.upright aside {
		flex-flow: row wrap;
		align-items: stretch;
		min-height: max(340px, var(--read) * 14.5);
	}
	/* The panel takes the row's height and never sets it, so a long fact or queue cannot push the
	   stage up; it clips inside its card as it does beside the stage. */
	.upright aside > :global(.side) {
		contain: size;
	}
	/* A video in the corner takes a row of its own above them, at its 16 by 9 shape. */
	.upright aside > :global(.corner) {
		flex: 0 0 100%;
	}
	.scores {
		display: flex;
		justify-content: flex-end;
		gap: 12px;
	}
	main {
		display: flex;
		flex-direction: column;
		gap: 24px;
		min-width: 0;
		min-height: 0;
	}
	.now {
		display: flex;
		align-items: center;
		gap: 28px;
	}
	.idle {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
	}
	.label {
		text-transform: uppercase;
		font-size: 18px;
		letter-spacing: 0.16em;
		color: var(--pink);
		font-weight: 700;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 56px;
		line-height: 1.05;
		letter-spacing: -0.02em;
	}
	.artist {
		font-size: 24px;
		color: var(--muted);
	}
	.singer {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		margin-top: 6px;
		font-size: 22px;
		font-weight: 700;
	}
	.dot {
		width: 14px;
		height: 14px;
		border-radius: 50%;
		background: var(--blue);
	}
	.now.compact {
		gap: 22px;
	}
	.and {
		margin: 0 4px;
		color: var(--muted);
		font-weight: 400;
	}
	.words {
		position: relative;
		flex: 1;
		display: flex;
		gap: 32px;
		min-height: 0;
	}
	.lane {
		position: relative;
		height: 150px;
		border-radius: 18px;
		background: rgba(255, 255, 255, 0.04);
		border: 1px solid var(--border);
		display: grid;
		place-items: center;
		color: var(--faint);
		font-size: 18px;
	}
	.playhead {
		position: absolute;
		left: 22%;
		top: 0;
		bottom: 0;
		width: 2px;
		background: var(--rose);
	}
	.lyrics {
		flex: 1;
		display: flex;
		flex-direction: column;
		justify-content: center;
		text-align: center;
		min-height: 0;
		overflow: hidden;
	}
	.lyrics.lower {
		justify-content: flex-end;
	}
	.lyrics.top {
		justify-content: flex-start;
	}
	.notice {
		position: absolute;
		top: 28px;
		left: 50%;
		transform: translateX(-50%);
		z-index: 3;
		padding: 12px 24px;
		border-radius: var(--radius-pill);
		background: rgba(20, 14, 40, 0.85);
		border: 1px solid var(--border);
		font-size: 22px;
		font-weight: 600;
	}
	.lyrics .waiting {
		margin: 0;
		font-size: 30px;
		color: var(--faint);
	}
	.idle .waits {
		align-self: flex-start;
		margin-top: 12px;
		padding: 10px 24px;
		border-radius: var(--radius-pill);
		background: var(--surface-2);
		font-size: 24px;
		color: var(--muted);
	}
	.idle {
		flex: 1;
		justify-content: center;
	}
	.idle h1 {
		font-size: 72px;
	}
	.kind {
		text-transform: uppercase;
		font-size: 15px;
		letter-spacing: 0.16em;
		color: var(--gold);
		font-weight: 700;
	}
	.cards p {
		margin: 0;
		font-size: 22px;
		line-height: 1.3;
	}
	.via {
		margin-top: auto;
		font-size: 17px;
		color: var(--muted);
	}
	.channel {
		flex: 1;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 28px;
	}
	.badge {
		text-transform: uppercase;
		align-self: flex-start;
		padding: 6px 14px;
		border-radius: 8px;
		background: var(--accent);
		color: var(--accent-ink);
		font-weight: 700;
		font-size: 18px;
		letter-spacing: 0.12em;
	}
	.channel-body {
		display: flex;
		align-items: center;
		gap: 48px;
	}
	.channel p {
		margin: 10px 0 0;
		font-family: var(--font-display);
		font-size: 40px;
		font-weight: 500;
		line-height: 1.2;
		animation: fade 0.8s ease-out;
	}
	@keyframes fade {
		from {
			opacity: 0;
		}
	}
	.preparing {
		display: flex;
		flex-direction: column;
		gap: 16px;
		max-width: 900px;
		padding: 24px 0;
	}
	/* Top middle, under the logo bar (top set from its height), clear of the join code and Up next in
	   every layout; shown only until sound is on. */
	.sound {
		position: absolute;
		left: 50%;
		transform: translateX(-50%);
		z-index: 5;
		display: inline-flex;
		align-items: center;
		gap: 12px;
		min-height: max(64px, var(--tap) / var(--stage-scale, 1));
		padding: 0 28px;
		border-radius: 16px;
		border: none;
		background: var(--accent-soft);
		color: var(--text);
		font-size: max(24px, var(--read, 0px) * 1.1);
		white-space: nowrap;
	}
	.sound:focus-visible {
		outline: 3px solid var(--text);
		outline-offset: 4px;
	}
	.audio-error {
		position: absolute;
		left: 40px;
		bottom: 36px;
		margin: 0;
		font-size: 22px;
		color: var(--danger);
	}
	.progress {
		display: flex;
		align-items: center;
		gap: 16px;
		font-size: max(18px, var(--read, 0px));
		color: var(--muted);
	}
	.bar {
		flex: 1;
		height: 6px;
		border-radius: 3px;
		background: var(--surface-3);
	}
	.bar {
		--fill: linear-gradient(90deg, var(--accent), var(--violet));
	}
	aside {
		display: flex;
		flex-direction: column;
		gap: 20px;
		min-height: 0;
	}
	.next {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 22px;
		border-radius: 22px;
		background: rgba(29, 18, 48, 0.85);
		border: 1px solid var(--border);
	}
	.item {
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 12px;
		border-radius: 14px;
	}
	.item.first {
		background: var(--surface-3);
	}
	.empty {
		font-size: 17px;
		color: var(--muted);
	}
	.more {
		font-size: 17px;
		color: var(--faint);
		padding-left: 12px;
	}
	.join {
		display: flex;
		align-items: center;
		gap: 18px;
		padding: 20px;
		border-radius: 22px;
		background: var(--text);
		color: var(--surface);
	}
	.float {
		position: absolute;
		bottom: 120px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		animation: rise 3.5s ease-out forwards;
		pointer-events: none;
	}
	.float span {
		font-size: 16px;
		color: var(--muted);
	}
	@keyframes rise {
		from {
			transform: translateY(0) scale(0.8);
			opacity: 0;
		}
		15% {
			opacity: 1;
			transform: translateY(-40px) scale(1);
		}
		to {
			transform: translateY(-420px) scale(1.05);
			opacity: 0;
		}
	}
</style>

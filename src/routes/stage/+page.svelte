<script lang="ts">
	import { followNewBuilds } from '#lib/client/new-builds.svelte.ts';
	import { songPlaying } from '#lib/core/updates/reload.ts';
	// TV stage, built from the approved Stage mockup (2026-12-03). The design is a 1600 by 900
	// canvas, scaled to fit whatever screen the window is on and widened or heightened to fill it.
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import { onDestroy, onMount } from 'svelte';
	import Logo from '#lib/brand/Logo.svelte';
	import { formatDuration, hostKey, leaveRoom, RoomConnection } from '#lib/client/room.svelte.ts';
	import { showRoomLanguage } from '#lib/client/language.svelte.ts';
	import { stageLanguage } from '#lib/core/languages/languages.ts';
	import { playBeeps, stageAudio } from '#lib/client/beeps.ts';
	import type { Melody } from '#lib/core/singing/melody.ts';
	import { READY_SECONDS, sameSinger, singersOf, songSecondsAt } from '#lib/core/room/queue.ts';
	import { STRICTNESS } from '#lib/core/singing/scoring.ts';
	import { scoringOn } from '#lib/core/singing/live-score.ts';
	import GetReady from '#lib/ui/GetReady.svelte';
	import { SLOT_COLORS } from '#lib/ui/mics.ts';
	import NotesLane from '#lib/ui/NotesLane.svelte';
	import ScoreCard from '#lib/ui/ScoreCard.svelte';
	import StageStandings from '#lib/ui/StageStandings.svelte';
	import StageTeams from '#lib/ui/StageTeams.svelte';
	import StageTwist from '#lib/ui/StageTwist.svelte';
	import { lyricsHidden, vanishSpan } from '#lib/core/party/twists.ts';
	import StageBattle from '#lib/ui/StageBattle.svelte';
	import StageBattleWin from '#lib/ui/StageBattleWin.svelte';
	import StageWheel from '#lib/ui/StageWheel.svelte';
	import { hiddenTitle, passesLeft } from '#lib/core/party/roulette.ts';
	import { battleOutcome } from '#lib/core/party/battle.ts';
	import { kingOn, STANDINGS_SECONDS, standingsBetweenSongs, teamsOn } from '#lib/core/party/settings.ts';
	import { crownOf } from '#lib/core/party/king.ts';
	import { entryTeam } from '#lib/core/party/teams.ts';
	import { votingOpen } from '#lib/core/party/tally.ts';
	import { crowdWords, teamName, TWIST_WORDS } from '#lib/client/party-words.ts';
	import CheerIcon from '#lib/ui/CheerIcon.svelte';
	import { CHEERS } from '#lib/ui/cheers.ts';
	import StageFactCards from '#lib/ui/StageFactCards.svelte';
	import StageNowSinging from '#lib/ui/StageNowSinging.svelte';
	import StagePreparing from '#lib/ui/StagePreparing.svelte';
	import StageChannel from '#lib/ui/StageChannel.svelte';
	import StageUpNext from '#lib/ui/StageUpNext.svelte';
	import StageJoin from '#lib/ui/StageJoin.svelte';
	import { stageParts } from '#lib/core/stage/stage-parts.ts';
	import StageNotice from '#lib/ui/StageNotice.svelte';
	import RecapStage from '#lib/ui/RecapStage.svelte';
	import FactStrip from '#lib/ui/FactStrip.svelte';
	import { libraryFacts, SongFacts, type LibraryFact } from '#lib/client/facts.svelte.ts';
	import { factAt, stripShowing, visibleFacts } from '#lib/core/songs/facts.ts';
	import { songEndSeconds } from '#lib/core/prep/prep.ts';
	import { shownRoomCode, singerNames } from '#lib/client/words.ts';
	import { positionOf, StemPlayer } from '#lib/client/stem-player.ts';
	import { songLevel } from '#lib/core/sound/sound.ts';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import StageBackground from '#lib/ui/StageBackground.svelte';
	import StageVideo from '#lib/ui/StageVideo.svelte';
	import LyricsView from '#lib/ui/LyricsView.svelte';
	import { demoLyrics, isDemoSong } from '#lib/core/stage/demo-stage.ts';
	import {
		inLongBreak,
		lookForSong,
		videoLayout,
		lyricWindow,
		palette,
		parseEnvelopes,
		parseRoman,
		reducedMotion,
		type RomanLine,
		type StemEnvelopes
	} from '#lib/core/stage/look.ts';
	import type { TimedLyrics } from '#lib/core/ports.ts';
	import { SongMapFetch } from '#lib/client/song-map.svelte.ts';
	import { SongPartsFetch } from '#lib/client/song-parts.svelte.ts';
	import { castFor, partsFor } from '#lib/core/lyrics/parts.ts';
	import { lineTags } from '#lib/ui/parts-format.ts';
	import { breakAt, countInAt, linesFromLyrics, plainMap, SKIP_NOTICE_SECONDS } from '#lib/core/playback/trim.ts';
	import { PictureSource } from '#lib/client/pictures.svelte.ts';

	let room = $state<RoomConnection | null>(null);
	// A new build after a deploy: reload by itself between songs (src/lib/core/updates/reload.ts).
	onMount(() => followNewBuilds(() => songPlaying(room?.state)));
	let missingKey = $state(false);
	let scale = $state(1);
	let canvasWidth = $state(1600);
	let canvasHeight = $state(900);

	// The canvas keeps at least 1600 by 900 design pixels and grows on the longer side, so it
	// fills a window of any shape with no dark bars at the edges.
	// Opened from "Open stage on the TV": the window already covers the TV, and its first click
	// (which also turns on sound) makes it full screen, since only a click in this page can do that.
	let tvWindow = $state(false);
	let fullScreen = $state(false);
	function stageClick() {
		stageAudio();
		if (tvWindow && !document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => {});
	}

	function fit() {
		scale = Math.min(innerWidth / 1600, innerHeight / 900);
		canvasWidth = innerWidth / scale;
		canvasHeight = innerHeight / scale;
	}

	// Not this room's host, or no room: off to the room-code page rather than a dead end.
	$effect(() => {
		if (room?.lost) void leaveRoom();
	});

	onMount(() => {
		fit();
		tvWindow = new URLSearchParams(location.search).has('tv');
		const key = hostKey();
		if (!key) {
			missingKey = true;
			void leaveRoom();
			return;
		}
		stageKey = key;
		room = new RoomConnection('stage', { hostKey: key });
		room.connect();
		// Delay checks: the stage plays the beeps the mics listen for.
		const connection = room;
		connection.onDelayCheck((check) => playBeeps(check.plan, () => connection.serverNow()));
		// Song audio shares the beeps' AudioContext, so the delay check measures the music's path.
		player = new StemPlayer(() => connection.serverNow(), stageAudio());
		soundBlocked = player.blocked;
		player.context.addEventListener('statechange', () => (soundBlocked = player?.blocked ?? false));
		// The song clock for the lane moves every frame, not only on the quarter-second tick.
		const tick = () => {
			serverNow = connection.serverNow();
			frame = requestAnimationFrame(tick);
		};
		let frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	});
	onDestroy(() => {
		room?.close();
		player?.close();
	});

	/** The server's clock in ms, every animation frame. */
	let serverNow = $state(Date.now());
	let melody = $state<Melody | null>(null);
	let melodyFor = '';
	let melodyAsked = '';

	const live = $derived(room?.state ?? null);
	// The TV shows the language the host set for it, not one picked on this computer's host screen.
	$effect(() => {
		if (live) showRoomLanguage(stageLanguage(live.languages));
	});
	const entry = $derived(live?.nowPlaying ?? null);
	const joinUrl = $derived(live?.join.url ?? '');
	const elapsed = $derived(room?.elapsed ?? 0);
	/** Seconds the song plays for once intros, breaks and endings are trimmed (trim.ts). */
	const playLength = $derived(room?.playLength ?? 0);
	// Song audio: the stems of the song on stage, played in sync with the room's clock.
	let player = $state<StemPlayer | null>(null);
	let soundBlocked = $state(false);
	let audioError = $state<string | null>(null);
	const prep = $derived(entry ? room?.prep[entry.song.id] : undefined);
	const held = $derived(!!live?.playback?.held);
	const songEnd = $derived(entry ? (live?.playback?.plan ? playLength : songEndSeconds(entry, prep)) : 0);
	const progress = $derived(entry ? Math.min(100, (elapsed / songEnd) * 100) : 0);
	$effect(() => {
		const audio = prep?.playable ? prep.audio : undefined;
		if (!player) return;
		audioError = null;
		if (!audio) return player.unload();
		player.load(audio).catch((error) => (audioError = m.stage_song_failed_play({ error: error instanceof Error ? error.message : String(error) })));
	});
	$effect(() => {
		// Runs on every clock tick too, so drift from the room's clock gets corrected.
		void room?.now;
		player?.follow(positionOf(live?.playback ?? null));
	});
	$effect(() => {
		if (live) player?.setMix(live.mix);
	});
	$effect(() => {
		// Key and tempo engine and key; the tempo comes with the playback (positionOf).
		if (live) player?.setKeyTempo(live.keyTempo, live.mix.key);
	});
	// Even volume: one gain for the whole song from its measured loudness (sound.ts), under the faders.
	$effect(() => {
		if (!live || !player) return;
		const level = songLevel(prep?.loudness ?? null, live.sound);
		player.setSongLevel(level.gain);
		player.setLimiter(level.limiter);
	});

	/**
	 * Original song time in seconds, smooth for the lane (negative during the get ready
	 * countdown). Skipped parts are left out, so lyrics, notes and scoring stay with the music.
	 */
	const songTime = $derived(live ? songSecondsAt(live, serverNow) : 0);
	const countdown = $derived(entry && songTime < 0 ? -songTime : 0);
	// Parts of the TV the host shows or hides (TV display card, mockup approved 2026-12-04).
	const parts = $derived(live ? stageParts(live.display, !!entry && countdown <= 0, live.joinShownUntil, serverNow) : null);
	const lastScore = $derived(live?.scores[0] ?? null);
	/** Seconds of the countdown the party leaderboard takes between songs (0 without Party games). */
	const standingsSeconds = $derived(live && standingsBetweenSongs(live.party, live.tally.length) ? STANDINGS_SECONDS : 0);
	const lastTally = $derived(live?.tally[0] ?? null);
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
	/** A battle's last song just ended: who won (Party games, Battle). */
	const lastBattle = $derived.by(() => {
		if (!live || !lastTally?.battle || lastTally.entryId !== live.history[0]?.id) return null;
		const outcome = battleOutcome(live.tally, lastTally.battle.id, serverNow);
		return outcome?.done ? outcome : null;
	});
	/** The get-ready countdown before each song, as the host set it on the Queue card. */
	const readySeconds = $derived(live?.queueSettings.wait ?? READY_SECONDS);
	/** The winner card takes the score card's place after a battle's last song. */
	const showBattleWin = $derived(
		!!lastBattle && !!lastTally && (entry ? countdown > readySeconds + standingsSeconds : serverNow - lastTally.at < 30_000)
	);
	/** The score card shows during the first part of the countdown, or for a while after the last song. */
	const showScore = $derived(
		!showBattleWin &&
			!!lastScore &&
			!!live &&
			scoringOn(live.scoring) &&
			lastScore.entryId === live.history[0]?.id &&
			(entry ? countdown > readySeconds + standingsSeconds : serverNow - lastScore.at < (standingsSeconds ? 15_000 : 30_000))
	);
	/** The party leaderboard follows the score card (party modes mockup), or shows alone after an unscored song. */
	const showStandings = $derived(
		!!live &&
			standingsSeconds > 0 &&
			!showScore &&
			!showBattleWin &&
			!!lastTally &&
			lastTally.entryId === live.history[0]?.id &&
			(entry ? countdown > readySeconds : serverNow - lastTally.at < 45_000)
	);
	/** The crowd's verdict on the score card, while or after phones vote (Party games, Crowd vote). */
	const scoreCrowd = $derived.by(() => {
		if (!live || !lastScore || !lastTally || lastTally.entryId !== lastScore.entryId || !live.party.on || !live.party.vote) return null;
		if (!live.party.voteLive && votingOpen(lastTally, serverNow)) return m.party_voting_now();
		return crowdWords(lastTally);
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
	const laneOn = $derived((!!live?.display.notesLane || (!!live?.party.on && entry?.twist?.kind === 'notesOnly')) && !!melody && melodyFor === entry?.song.id);

	// Each song's melody, from the room server once the song is prepared.
	$effect(() => {
		// Nothing to fetch while finding the tune is off (Admin, Pitch and scoring).
		const id = live?.scoring.tune ? entry?.song.id : undefined;
		if (!id) {
			melodyFor = '';
			melodyAsked = '';
			melody = null;
			return;
		}
		// Asked again each time the song's prep moves on, until it has one.
		const asked = `${id}:${prep?.step ?? ''}`;
		if (asked === melodyAsked) return;
		melodyAsked = asked;
		if (id !== melodyFor) {
			melodyFor = id;
			melody = null;
		} else if (melody) return;
		fetch(`/api/songs/${encodeURIComponent(id)}/melody`)
			.then((response) => (response.ok ? response.json() : null))
			.then((found: Melody | null) => {
				if (melodyFor === id) melody = found;
			})
			.catch(() => {});
	});

	// Song facts (approved mockup 2026-12-03): a strip while someone sings, a card while the next
	// singer gets ready, and a facts channel from the library when nobody is queued.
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
	const stripFact = $derived(
		factSettings && entry && stripShowing(factSettings, elapsed) ? factAt(nowList, elapsed, factSettings.interval) : null
	);
	const stripIndex = $derived(factSettings ? Math.floor(elapsed / factSettings.interval) : 0);
	const betweenFacts = $derived(factSettings?.betweenSongs ? visibleFacts(nextFacts.facts, hidden).slice(0, 3) : []);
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

	// When a song ends the room itself moves on (src/lib/core/room/song-end.ts), so it works with
	// no Soundstage open; the host chooses whether the next song starts by itself.
	// Stage look and lyric reading (approved mockups 2026-12-03, src/lib/core/stage/look.ts).
	let envelopes = $state<StemEnvelopes | null>(null);
	let lyrics = $state<TimedLyrics | null>(null);
	let stageFilesFor = '';
	let stageFilesAsked = '';
	let systemReduced = $state(false);
	onMount(() => {
		const query = matchMedia('(prefers-reduced-motion: reduce)');
		systemReduced = query.matches;
		const change = () => (systemReduced = query.matches);
		query.addEventListener('change', change);
		return () => query.removeEventListener('change', change);
	});
	$effect(() => {
		const song = entry?.song;
		if (!song) return;
		// Song prep keeps the lyrics and loudness lines as the rented GPU makes them, often after
		// the stems, so they are asked for again each time the song's prep moves on.
		const asked = `${song.id}:${prep?.step ?? ''}`;
		if (asked === stageFilesAsked) return;
		stageFilesAsked = asked;
		if (song.id !== stageFilesFor) {
			stageFilesFor = song.id;
			envelopes = null;
			lyrics = isDemoSong(song.id) ? demoLyrics(song.id, song.duration) : null;
		}
		const id = encodeURIComponent(song.id);
		if (!envelopes)
			fetch(`/api/songs/${id}/envelopes`)
			.then((response) => (response.ok ? response.json() : null))
			.then((found) => {
				if (stageFilesFor === song.id) envelopes = parseEnvelopes(found);
			})
			.catch(() => {});
		if (!lyrics)
			fetch(`/api/songs/${id}/lyrics`)
				.then((response) => (response.ok ? response.json() : null))
				.then((found: TimedLyrics | null) => {
					if (stageFilesFor === song.id && found && Array.isArray(found.lines)) lyrics = found;
				})
				.catch(() => {});
	});
	const display = $derived(live?.display ?? null);
	// The host's pictures and loops, read only while the pictures look is chosen.
	let stageKey = $state('');
	let pictures = $state<PictureSource | null>(null);
	$effect(() => {
		const kind = display?.look;
		if (!stageKey || (kind !== 'pictures' && kind !== 'photos')) return;
		const source = new PictureSource(stageKey, kind);
		source.start();
		pictures = source;
		return () => {
			source.stop();
			pictures = null;
		};
	});
	// Romanized lyrics, asked for only while romanization is on: making them can download the
	// Japanese dictionary the first time.
	let roman = $state<(RomanLine | null)[]>([]);
	let romanFor = '';
	let romanAsked = '';
	$effect(() => {
		const song = entry?.song;
		const wanted = song && display && display.romanization !== 'off' ? song.id : '';
		const asked = `${wanted}:${prep?.step ?? ''}`;
		if (asked === romanAsked) return;
		romanAsked = asked;
		if (wanted !== romanFor) {
			romanFor = wanted;
			roman = [];
		} else if (roman.length) return;
		if (!wanted) return;
		fetch(`/api/songs/${encodeURIComponent(wanted)}/roman`)
			.then((response) => (response.ok ? response.json() : null))
			.then((found) => {
				if (romanFor === wanted) roman = parseRoman(found);
			})
			.catch(() => {});
	});
	const reduced = $derived(display ? reducedMotion(display.motion, systemReduced) : systemReduced);
	const colorsNow = $derived(display ? palette(display) : null);
	const lookNow = $derived(display ? lookForSong(display, live?.history.length ?? 0) : null);
	// Video mode: the song's music video, saved by the room server from the rented GPU (prep.ts).
	const videoSrc = $derived(entry && prep?.playable ? prep.audio?.video : undefined);
	const videoWhere = $derived(display ? videoLayout(display, !!videoSrc) : 'none');
	const showAside = $derived(!parts || parts.upNext || parts.joinCode || (!!videoSrc && videoWhere === 'corner'));
	const videoClock = $derived.by(() => {
		const position = positionOf(live?.playback ?? null);
		return { time: songTime, playing: position.playing, rate: position.playing ? position.rate : 1 };
	});
	const shownLines = $derived(display && entry ? lyricWindow(lyrics, songTime, display.lines, reduced, roman) : []);
	// Duets and groups (approved duet mockups, 2026-12-03): each line tagged with who sings it, in
	// their colour, or (two singers) placed on their side. Parts come from the room server.
	const songParts = new SongPartsFetch();
	$effect(() => songParts.follow(singers.length > 1 ? entry?.song.id : null, live?.partsRev ?? 0));
	const duet = $derived.by(() => {
		// A side by side battle has no parts: everyone sings every line.
		if (!entry || singers.length < 2 || !songParts.lines.length || entry.battle?.format === 'side') return null;
		const song = partsFor(songParts.lines, songParts.saved, singers.length);
		return { song, cast: castFor(singers.length, song.parts, entry.cast) };
	});
	const tags = $derived(
		duet ? lineTags(duet.song, duet.cast, singers, shownLines.map((line) => ({ index: line.index, words: line.words.length }))) : undefined
	);
	const sides = $derived(!!duet && singers.length === 2 && display?.partsView === 'sides');
	/** During a long instrumental gap the look comes forward. */
	const dimNow = $derived(display ? (entry && inLongBreak(lyrics, songTime) ? Math.min(display.dim, 15) : display.dim) : 55);
	// Breaks, count-ins and skip notices (trim mockups approved 2026-12-03, src/lib/core/playback/trim.ts).
	const songMap = new SongMapFetch();
	$effect(() => songMap.follow(entry?.song.id));
	/** The server's song map, or sung lines from the timed lyrics until one exists. */
	const mapNow = $derived(
		songMap.map ?? (entry && lyrics?.lines.length ? plainMap(entry.song.duration, linesFromLyrics(lyrics.lines)) : null)
	);
	/** A twist (Party games) hides the lyrics: one chorus for Lyrics vanish, the whole song for Notes lane only. */
	const twistHidesLyrics = $derived(
		!!live?.party.on && !!entry?.twist && lyricsHidden(entry, songTime, entry.twist.kind === 'vanish' && mapNow ? vanishSpan(mapNow.lines) : null)
	);
	const singing = $derived(!!entry && songTime >= 0 && live?.playback?.pausedAt == null);
	const countStyle = $derived(live?.trim.countIn ?? 'off');
	const countNow = $derived(
		singing && mapNow && live ? countInAt(mapNow, live.trim, songTime, countStyle === 'numbers' ? 3 : 4) : null
	);
	const breakNow = $derived(singing && mapNow && live && !countNow ? breakAt(mapNow, live.trim, songTime) : null);
	/** The words of the next line after a break, from the timed lyrics when there are any. */
	const nextLineText = $derived.by(() => {
		if (!breakNow || !mapNow || !lyrics) return '';
		const from = mapNow.lines[breakNow.next]?.from ?? Infinity;
		const line = lyrics.lines.find((l) => l.words.length && l.words[0].start >= from - 0.5);
		return line ? line.words.map((w) => w.text).join(' ') : '';
	});
	/** The colour of the singer whose part comes next. */
	const countColor = $derived(singers[0]?.color ?? '#49b6ff');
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
	const laneVars = $derived(colorsNow ? `--lane-target: ${colorsNow.laneTarget}; --lane-gold: ${colorsNow.laneGold};` : '');
</script>

<svelte:head><title>{m.stage_page_title()}</title></svelte:head>
<!-- Browsers only play sound after a tap; the desktop app's window can play straight away. -->
<svelte:window onresize={fit} onpointerdown={stageClick} />
<svelte:document onfullscreenchange={() => (fullScreen = !!document.fullscreenElement)} />

{#if missingKey}
	<main class="locked">
		<h1>{m.stage_locked_title()}</h1>
		<p>{m.stage_locked_note()}</p>
	</main>
{:else}
	<div class="viewport">
		<div
			class="canvas"
			style:width="{canvasWidth}px"
			style:height="{canvasHeight}px"
			style:transform="translate(-50%, -50%) scale({scale})"
			 style={laneVars}>
			{#if display && lookNow}
				<StageBackground
					look={videoWhere === 'full' ? 'plain' : entry ? lookNow.look : display.look === 'plain' || display.look === 'pictures' || display.look === 'photos' ? display.look : 'glow'}
					visualizer={lookNow.visualizer}
					shader={lookNow.shader}
					quality={display.quality}
					reactTo={display.reactTo}
					colors={entry?.song.colors ?? ['#7c5cff', '#2a1650']}
					art={entry?.song.art}
					t={entry ? songTime : serverNow / 1000}
					{envelopes}
					{reduced}
					dim={dimNow}
					songKey={entry?.id ?? ''}
					{pictures}
					pictureSeconds={display.pictureSeconds}
					showNames={display.photoNames}
				/>
			{/if}
			{#if videoSrc && videoWhere === 'full'}<StageVideo src={videoSrc} layout="full" song={videoClock} dim={dimNow} />{/if}
			<header>
				<div class="brand">
					<Logo size={30} neon="flicker" />
				</div>
				<div class="meta">
					{#if !room?.connected}<span>{m.stage_connecting()}</span>
					{:else if parts?.phones !== false}<span>{m.stage_phones_connected({ count: room.listeners })}</span>{/if}
					{#if live && parts?.roomCode}<span class="code">{m.stage_room_code({ code: shownRoomCode(live.join) })}</span>{/if}
				</div>
			</header>

			{#if skipNotice}<div class="notice" role="status">{skipNotice}</div>{/if}
			<div class="grid" class:wide={!showAside}>
				<main>
					{#if showBattleWin && lastBattle && lastTally}
						<StageBattleWin
							outcome={lastBattle}
							title={lastTally.title}
							thumbs={lastTally.voteStyle === 'thumbs'}
							nextUp={entry ? m.stage_next_up_in({ singers: singerNames(entry), seconds: Math.ceil(countdown) }) : null}
						/>
					{:else if showScore && lastScore && live}
						<ScoreCard
							score={lastScore}
							scores={live.scores}
							crowd={scoreCrowd}
							nextUp={entry ? m.stage_next_up_in({ singers: singerNames(entry), seconds: Math.ceil(countdown) }) : null}
						/>
					{:else if showStandings && live && teamsOn(live.party)}
						<StageTeams
							party={live.party}
							teams={live.teams}
							tally={live.tally}
							next={entry}
							nextUp={entry ? m.stage_next_up_in({ singers: singerNames(entry), seconds: Math.ceil(countdown) }) : null}
						/>
					{:else if showStandings && live}
						<StageStandings
							party={live.party}
							tally={live.tally}
							now={serverNow}
							nextUp={entry ? m.stage_next_up_in({ singers: singerNames(entry), seconds: Math.ceil(countdown) }) : null}
						/>
					{:else if entry && countdown > 0 && live}
						{#if entry.roulette && live.party.on}
							{#key `${entry.id}:${entry.roulette.at}`}
								<StageWheel {entry} seconds={countdown} passes={passesLeft(live, entry.singer)} {reduced} />
							{/key}
						{:else if entry.twist && live.party.on}
							<StageTwist {entry} kinds={live.party.twistKinds} seconds={countdown} passes={passesLeft(live, entry.singer)} />
						{:else}
							<GetReady {entry} mics={live.mics} seconds={countdown} />
						{/if}
						{#if factSettings?.betweenSongs && nowList.length && !hiddenTitle(entry, false)}
							<!-- Song facts while the singer gets ready (facts mockup, between songs). -->
							<StageFactCards facts={nowList.slice(0, 3)} />
						{/if}
					{:else if entry}
						{#if entry.battle && live?.party.on}
							<StageBattle {entry} {singers} party={live.party} tally={live.tally} scored={scoringOn(live.scoring)} />
						{:else}
							<StageNowSinging
								{entry}
								compact={laneOn}
								{held}
								paused={live?.playback?.pausedAt != null}
								{singers}
								scores={!!live && scoringOn(live.scoring)}
								mix={live?.mix}
								team={singingTeam}
								crowned={crowned}
							/>
						{/if}

						{#if held}
							<StagePreparing {prep} />
						{:else if laneOn && melody && live && live.display.laneStyle !== 'meter'}
							<NotesLane
								{melody}
								style={live.display.laneStyle}
								t={songTime}
								{singers}
								keyShift={live.mix.key}
								octaveFree={live.scoring.octaveFree}
								tolerance={STRICTNESS[live.scoring.strictness]}
							/>
						{:else if live?.display.notesLane && live.scoring.tune && !laneOn}
							<section class="lane" aria-label={m.stage_upcoming_notes()}>
								<div class="playhead"></div>
								<span>{m.stage_notes_after_prep()}</span>
							</section>
						{/if}

						<div class="words">
							<!-- One row over the top of the words, so the lyrics keep their room. -->
							{#if countNow}
								<div class="cue" style:--count-color={countColor} role="timer" aria-label={m.stage_singing_soon()}>
									<span class="label">{m.stage_singing_starts_in()}</span>
									<div class="beats" class:numbers={countStyle === 'numbers'}>
										{#each Array.from({ length: countNow.count }, (_, i) => i) as i (i)}
											<span class:lit={i < countNow.lit}>{countStyle === 'numbers' ? countNow.count - i : ''}</span>
										{/each}
									</div>
								</div>
							{:else if breakNow && breakNow.remaining >= 2}
								<div class="cue" role="timer" aria-label={m.stage_break_label({ seconds: Math.ceil(breakNow.remaining) })}>
									<span class="label">{breakNow.kind === 'intro' ? m.stage_intro() : m.stage_instrumental()}</span>
									<strong
										><ParaglideMessage message={m.stage_time_left} inputs={{ time: formatDuration(Math.ceil(breakNow.remaining)) }}
											>{#snippet small({ children })}<small>{@render children?.()}</small>{/snippet}</ParaglideMessage
										></strong
									>
									<div class="bar"><div style:width="{breakNow.progress * 100}%" style:transition={reduced ? 'none' : null}></div></div>
									{#if nextLineText && !shownLines.length}<span class="label">{m.stage_next_line()}</span><span class="line" dir="auto">{nextLineText}</span>{/if}
								</div>
							{/if}
							<section class="lyrics {display?.position ?? 'middle'}" aria-label={m.stage_lyrics()}>
								{#if twistHidesLyrics && entry?.twist}
									<p class="waiting">{TWIST_WORDS[entry.twist.kind].head()}</p>
								{:else if shownLines.length && display && colorsNow}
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
										heads={singers}
									/>
								{:else}
									<p class="waiting">{m.stage_lyrics_after_prep()}</p>
								{/if}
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

						{#if stripFact}<FactStrip fact={stripFact} index={stripIndex} count={nowList.length} />{/if}

						<div class="progress">
							<span>{formatDuration(elapsed)}</span>
							<div class="bar"><div style:width="{progress}%"></div></div>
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
							{#if betweenFacts.length}
								<StageFactCards facts={betweenFacts} />
							{/if}
						</section>
					{/if}
				</main>

				{#if showAside}
					<aside>
						{#if videoSrc && videoWhere === 'corner'}<StageVideo src={videoSrc} layout="corner" song={videoClock} />{/if}
						{#if parts?.upNext !== false}<StageUpNext {live} now={room?.now} onStage={!!entry} />{/if}
						{#if live && parts?.joinCode}<StageJoin url={joinUrl} code={shownRoomCode(live.join)} />{/if}
					</aside>
				{/if}
			</div>

			<StageNotice connected={room?.connected ?? false} everConnected={room?.everConnected ?? false} {live} />
			{#if tvWindow && !fullScreen}<p class="full-hint">{m.stage_click_full_screen()}</p>{/if}
			{#if soundBlocked && entry}
				<button class="sound" onclick={() => player?.resume()}><Volume2 size={28} aria-hidden="true" />{m.stage_turn_on_sound()}</button>
			{/if}
			{#if audioError}<p class="audio-error" role="alert">{audioError}</p>{/if}

			{#each room?.reactions ?? [] as cheer (cheer.id)}
				<div class="float" style:left="{cheer.left}%" style:color={CHEERS[cheer.reaction].color} aria-hidden="true">
					<CheerIcon reaction={cheer.reaction} size={54} />
					<span>{cheer.from}</span>
				</div>
			{/each}
		</div>
	</div>
{/if}

<style>
	.locked {
		max-width: 32rem;
		margin: 20vh auto;
		padding: 1.5rem;
	}
	.viewport {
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
		padding: 36px 40px;
		background: var(--bg-stage);
		display: flex;
		flex-direction: column;
		gap: 24px;
		overflow: hidden;
	}
	/* Everything sits above the stage look (StageBackground). */
	header,
	.grid {
		position: relative;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.brand {
		display: flex;
		align-items: center;
	}
	.meta {
		display: flex;
		align-items: center;
		gap: 20px;
		font-size: 20px;
		color: var(--muted);
	}
	.code {
		text-transform: uppercase;
		padding: 8px 16px;
		border-radius: var(--radius-pill);
		background: var(--surface-3);
		color: var(--text);
		font-family: var(--font-display);
		font-weight: 700;
		letter-spacing: 0.12em;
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
	.cue {
		position: absolute;
		top: -26px;
		left: 50%;
		transform: translateX(-50%);
		z-index: 2;
		display: flex;
		align-items: center;
		gap: 18px;
		padding: 8px 22px;
		border-radius: var(--radius-pill);
		background: rgba(15, 10, 28, 0.7);
		white-space: nowrap;
	}
	.cue .label {
		font-size: 16px;
		letter-spacing: 0.14em;
		color: var(--muted);
	}
	.beats {
		display: flex;
		gap: 14px;
	}
	.beats span {
		width: 26px;
		height: 26px;
		border-radius: 50%;
		border: 3px solid var(--count-color);
		opacity: 0.35;
	}
	.beats.numbers span {
		width: auto;
		height: auto;
		border: 0;
		font-size: 34px;
		font-weight: 800;
		line-height: 1;
		color: var(--count-color);
	}
	/* No pulse or scale: a beat just lights, which also suits Reduce motion. */
	.beats span.lit {
		opacity: 1;
		background: var(--count-color);
	}
	.beats.numbers span.lit {
		background: none;
	}
	.cue strong {
		font-size: 30px;
		font-weight: 800;
	}
	.cue small {
		font-size: 18px;
		font-weight: 500;
		color: var(--muted);
	}
	.cue .bar {
		width: 220px;
		flex: none;
	}
	.cue .line {
		font-size: 22px;
		max-width: 420px;
		overflow: hidden;
		text-overflow: ellipsis;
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
	.cards {
		margin-top: 24px;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 20px;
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
	.sound {
		position: absolute;
		right: 40px;
		bottom: 36px;
		display: inline-flex;
		align-items: center;
		gap: 12px;
		min-height: 64px;
		padding: 0 28px;
		border-radius: 16px;
		border: 2px solid var(--accent);
		background: var(--accent-soft);
		font-size: 24px;
	}
	.full-hint {
		position: absolute;
		left: 50%;
		bottom: 36px;
		transform: translateX(-50%);
		margin: 0;
		padding: 12px 24px;
		border-radius: var(--radius-pill);
		background: var(--surface-3);
		color: var(--text);
		font-size: 22px;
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
		font-size: 18px;
		color: var(--muted);
	}
	.bar {
		flex: 1;
		height: 6px;
		border-radius: 3px;
		background: var(--surface-3);
	}
	.bar div {
		height: 6px;
		border-radius: 3px;
		background: linear-gradient(90deg, var(--accent), var(--violet));
		transition: width 0.25s linear;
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

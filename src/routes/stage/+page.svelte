<script lang="ts">
	// TV stage, built from the approved Stage mockup (2026-12-03). The design is a 1600 by 900
	// canvas, scaled to fit whatever screen the window is on.
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import { formatDecimal, formatSigned, listRows } from '#lib/client/language.svelte.ts';
	import { onDestroy, onMount } from 'svelte';
	import Logo from '#lib/brand/Logo.svelte';
	import { formatDuration, formatWait, hostKey, RoomConnection } from '#lib/client/room.svelte.ts';
	import { playBeeps, stageAudio } from '#lib/client/beeps.ts';
	import type { Melody } from '#lib/core/melody.ts';
	import { READY_SECONDS, sameSinger, secondsUntil, singersOf, songSecondsAt } from '#lib/core/queue.ts';
	import { STRICTNESS } from '#lib/core/scoring.ts';
	import { scoringOn } from '#lib/core/live-score.ts';
	import GetReady from '#lib/ui/GetReady.svelte';
	import LiveScore from '#lib/ui/LiveScore.svelte';
	import { SLOT_COLORS } from '#lib/ui/mics.ts';
	import NotesLane from '#lib/ui/NotesLane.svelte';
	import ScoreCard from '#lib/ui/ScoreCard.svelte';
	import CheerIcon from '#lib/ui/CheerIcon.svelte';
	import { CHEERS } from '#lib/ui/cheers.ts';
	import Qr from '#lib/ui/Qr.svelte';
	import SongArt from '#lib/ui/SongArt.svelte';
	import StageNotice from '#lib/ui/StageNotice.svelte';
	import RecapStage from '#lib/ui/RecapStage.svelte';
	import FactStrip from '#lib/ui/FactStrip.svelte';
	import { libraryFacts, SongFacts, type LibraryFact } from '#lib/client/facts.svelte.ts';
	import { FACT_KIND_LABELS, factAt, stripShowing, visibleFacts } from '#lib/core/facts.ts';
	import { songEndSeconds } from '#lib/core/prep.ts';
	import { prepLine, singerNames } from '#lib/client/words.ts';
	import { positionOf, StemPlayer } from '#lib/client/stem-player.ts';
	import { songLevel } from '#lib/core/sound.ts';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import ArrowUpDown from '@lucide/svelte/icons/arrow-up-down';
	import Gauge from '@lucide/svelte/icons/gauge';
	import { keyTempoChips } from '#lib/core/key-tempo.ts';
	import StageBackground from '#lib/ui/StageBackground.svelte';
	import LyricsView from '#lib/ui/LyricsView.svelte';
	import { demoLyrics, isDemoSong } from '#lib/core/demo-stage.ts';
	import {
		inLongBreak,
		lookForSong,
		lyricWindow,
		palette,
		parseEnvelopes,
		parseRoman,
		reducedMotion,
		type RomanLine,
		type StemEnvelopes
	} from '#lib/core/look.ts';
	import type { TimedLyrics } from '#lib/core/ports.ts';
	import { SongMapFetch } from '#lib/client/song-map.svelte.ts';
	import { SongPartsFetch } from '#lib/client/song-parts.svelte.ts';
	import { castFor, partsFor } from '#lib/core/parts.ts';
	import { lineTags } from '#lib/ui/parts-format.ts';
	import { breakAt, countInAt, linesFromLyrics, plainMap, SKIP_NOTICE_SECONDS } from '#lib/core/trim.ts';
	import { PictureSource } from '#lib/client/pictures.svelte.ts';

	let room = $state<RoomConnection | null>(null);
	let missingKey = $state(false);
	let scale = $state(1);
	let ended = '';

	function fit() {
		scale = Math.min(innerWidth / 1600, innerHeight / 900);
	}

	onMount(() => {
		fit();
		const key = hostKey();
		if (!key) {
			missingKey = true;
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

	const live = $derived(room?.state ?? null);
	const entry = $derived(live?.nowPlaying ?? null);
	const upNext = $derived(live?.queue.slice(0, 3) ?? []);
	const more = $derived(Math.max(0, (live?.queue.length ?? 0) - 3));
	const joinUrl = $derived(live?.join.remote ?? live?.join.local ?? '');
	const elapsed = $derived(room?.elapsed ?? 0);
	/** Seconds the song plays for once intros, breaks and endings are trimmed (trim.ts). */
	const playLength = $derived(room?.playLength ?? 0);
	// Song audio: the four stems of the song on stage, played in sync with the room's clock.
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
	const lastScore = $derived(live?.scores[0] ?? null);
	/** The score card shows during the first part of the countdown, or for a while after the last song. */
	const showScore = $derived(
		!!lastScore &&
			!!live &&
			scoringOn(live.scoring) &&
			lastScore.entryId === live.history[0]?.id &&
			(entry ? countdown > READY_SECONDS : serverNow - lastScore.at < 30_000)
	);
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
	const chips = $derived(live ? keyTempoChips(live.mix) : { key: null, tempo: null });
	const laneOn = $derived(!!live?.display.notesLane && !!melody && melodyFor === entry?.song.id);

	// Each song's melody, from the room server once the song is prepared.
	$effect(() => {
		// Nothing to fetch while finding the tune is off (Admin, Pitch and scoring).
		const id = live?.scoring.tune ? entry?.song.id : undefined;
		if (!id) {
			melodyFor = '';
			melody = null;
			return;
		}
		if (id === melodyFor) return;
		melodyFor = id;
		melody = null;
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
	const factSettings = $derived(live?.facts ?? null);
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

	// When the song's time is up, the stage moves on by itself, once per song.
	$effect(() => {
		if (!entry || !live?.playback || live.playback.pausedAt !== null) return;
		if (elapsed >= songEnd && ended !== entry.id) {
			ended = entry.id;
			room?.send({ type: 'next' });
		}
	});
	// Stage look and lyric reading (approved mockups 2026-12-03, src/lib/core/look.ts).
	let envelopes = $state<StemEnvelopes | null>(null);
	let lyrics = $state<TimedLyrics | null>(null);
	let stageFilesFor = '';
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
		if (!song || song.id === stageFilesFor) return;
		stageFilesFor = song.id;
		envelopes = null;
		lyrics = isDemoSong(song.id) ? demoLyrics(song.id, song.duration) : null;
		const id = encodeURIComponent(song.id);
		fetch(`/api/songs/${id}/envelopes`)
			.then((response) => (response.ok ? response.json() : null))
			.then((found) => {
				if (stageFilesFor === song.id) envelopes = parseEnvelopes(found);
			})
			.catch(() => {});
		// Timed lyrics come from the lyrics work once it serves them; until then only demo songs have any.
		if (!lyrics)
			fetch(`/api/songs/${id}/lyrics`)
				.then((response) => (response.ok ? response.json() : null))
				.then((found: TimedLyrics | null) => {
					if (stageFilesFor === song.id && found && Array.isArray(found.lines)) lyrics = found;
				})
				.catch(() => {});
	});
	const display = $derived(live?.display ?? null);
	// The host's pictures folder, read only while the pictures look is chosen.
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
	$effect(() => {
		const song = entry?.song;
		const wanted = song && display && display.romanization !== 'off' ? song.id : '';
		if (wanted === romanFor) return;
		romanFor = wanted;
		roman = [];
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
	const shownLines = $derived(display && entry ? lyricWindow(lyrics, songTime, display.lines, reduced, roman) : []);
	// Duets and groups (approved duet mockups, 2026-12-03): each line tagged with who sings it, in
	// their colour, or (two singers) placed on their side. Parts come from the room server.
	const songParts = new SongPartsFetch();
	$effect(() => songParts.follow(singers.length > 1 ? entry?.song.id : null, live?.partsRev ?? 0));
	const duet = $derived.by(() => {
		if (!entry || singers.length < 2 || !songParts.lines.length) return null;
		const song = partsFor(songParts.lines, songParts.saved, singers.length);
		return { song, cast: castFor(singers.length, song.parts, entry.cast) };
	});
	const tags = $derived(
		duet ? lineTags(duet.song, duet.cast, singers, shownLines.map((line) => ({ index: line.index, words: line.words.length }))) : undefined
	);
	const sides = $derived(!!duet && singers.length === 2 && display?.partsView === 'sides');
	/** During a long instrumental gap the look comes forward. */
	const dimNow = $derived(display ? (entry && inLongBreak(lyrics, songTime) ? Math.min(display.dim, 15) : display.dim) : 55);
	// Breaks, count-ins and skip notices (trim mockups approved 2026-12-03, src/lib/core/trim.ts).
	const songMap = new SongMapFetch();
	$effect(() => songMap.follow(entry?.song.id));
	/** The server's song map, or sung lines from the timed lyrics until one exists. */
	const mapNow = $derived(
		songMap.map ?? (entry && lyrics?.lines.length ? plainMap(entry.song.duration, linesFromLyrics(lyrics.lines)) : null)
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
<svelte:window onresize={fit} onpointerdown={() => stageAudio()} />

{#if missingKey}
	<main class="locked">
		<h1>{m.stage_locked_title()}</h1>
		<p>{m.stage_locked_note()}</p>
	</main>
{:else}
	<div class="viewport">
		<div class="canvas" style:transform="translate(-50%, -50%) scale({scale})" style={laneVars}>
			{#if display && lookNow}
				<StageBackground
					look={entry ? lookNow.look : display.look === 'plain' || display.look === 'pictures' || display.look === 'photos' ? display.look : 'glow'}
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
			<header>
				<div class="brand">
					<Logo size={30} neon="flicker" />
				</div>
				<div class="meta">
					<span>{room?.connected ? m.stage_phones_connected({ count: room.listeners }) : m.stage_connecting()}</span>
					{#if live}<span class="code">{m.stage_room_code({ code: live.code })}</span>{/if}
				</div>
			</header>

			{#if skipNotice}<div class="notice" role="status">{skipNotice}</div>{/if}
			<div class="grid">
				<main>
					{#if showScore && lastScore && live}
						<ScoreCard
							score={lastScore}
							scores={live.scores}
							nextUp={entry ? m.stage_next_up_in({ singers: singerNames(entry), seconds: Math.ceil(countdown) }) : null}
						/>
					{:else if entry && countdown > 0 && live}
						<GetReady {entry} mics={live.mics} seconds={countdown} />
						{#if factSettings?.betweenSongs && nowList.length}
							<!-- Song facts while the singer gets ready (facts mockup, between songs). -->
							<div class="cards" aria-label={m.stage_song_facts()}>
								{#each nowList.slice(0, 3) as fact (fact.id)}
									<article>
										<span class="kind">{FACT_KIND_LABELS[fact.kind]}</span>
										<p>{fact.text}</p>
										<span class="via">{m.stage_via({ source: fact.sourceName })}</span>
									</article>
								{/each}
							</div>
						{/if}
					{:else if entry}
						<section class="now" class:compact={laneOn}>
							<SongArt song={entry.song} size={laneOn ? 92 : 168} radius={laneOn ? 16 : 22} glow />
							<div>
								<span class="label">{held ? m.stage_getting_ready() : live?.playback?.pausedAt != null ? m.stage_paused() : m.stage_now_singing()}</span>
								<h1 dir="auto">{entry.song.title}</h1>
								{#if !laneOn}<span class="artist" dir="auto">{entry.song.artist}</span>{/if}
								<span class="singer">
									<!-- Names joined the way the screen's language joins lists, each with its singer's dot. -->
									{#each listRows(singers.map((s) => s.name)) as row, i (i)}
										{#if row.before}<span class="and">{row.before}</span>{/if}<span class="dot" style:background={singers[i]?.color}></span><span
											dir="auto">{row.name}{row.after}</span
										>
									{/each}
								</span>
								{#if chips.key !== null || chips.tempo !== null}
									<!-- Key and tempo chips (approved controls mockup, board C): why the song sounds different. -->
									<span class="chips">
										{#if chips.key !== null}<span class="chip"><ArrowUpDown size={18} aria-hidden="true" />{m.stage_chip_key({ value: formatSigned(chips.key) })}</span>{/if}
										{#if chips.tempo !== null}<span class="chip"><Gauge size={18} aria-hidden="true" />{m.stage_chip_tempo({ rate: formatDecimal(chips.tempo, 2) })}</span>{/if}
									</span>
								{/if}
							</div>
							{#if live && scoringOn(live.scoring)}<div class="scores"><LiveScore {singers} /></div>{/if}
						</section>

						{#if held}
							<section class="preparing" aria-label={m.stage_getting_ready()}>
								{#if prep?.step === 'failed'}
									<span class="line">{m.stage_prep_failed()}</span>
								{:else}
									<div class="bar"><div style:width="{Math.round((prep?.progress ?? 0) * 100)}%"></div></div>
									<span class="line">{prepLine(prep)}</span>
									<span class="hint">{m.stage_prep_hint()}</span>
								{/if}
							</section>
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
								{#if shownLines.length && display && colorsNow}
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
						<section class="channel" aria-label={m.stage_facts_channel()}>
							<span class="badge">{m.stage_facts_channel()}</span>
							<div class="channel-body">
								<SongArt song={idleItem.song} size={300} radius={28} glow />
								<div>
									<strong dir="auto">{idleItem.song.title}</strong>
									<span class="artist" dir="auto">{idleItem.song.artist}</span>
									{#key idleItem.fact.id}<p>{idleItem.fact.text}</p>{/key}
									<span class="via">{m.stage_channel_via({ source: idleItem.fact.sourceName })}</span>
								</div>
							</div>
							<span class="visually-hidden">{m.stage_fact_position({ index: (idleIndex % library.length) + 1, total: library.length })}</span>
						</section>
					{:else}
						<section class="idle">
							<span class="label">{live?.queue.length ? m.stage_get_ready() : m.stage_queue_empty()}</span>
							<h1 dir="auto">{live?.queue.length ? m.stage_up_next_you({ singers: singerNames(live.queue[0]) }) : m.stage_scan_to_pick()}</h1>
							{#if live?.queue.length}<span class="artist" dir="auto">{m.stage_title_artist({ title: live.queue[0].song.title, artist: live.queue[0].song.artist })}</span>{/if}
							{#if betweenFacts.length}
								<div class="cards" aria-label={m.stage_song_facts()}>
									{#each betweenFacts as fact (fact.id)}
										<article>
											<span class="kind">{FACT_KIND_LABELS[fact.kind]}</span>
											<p>{fact.text}</p>
											<span class="via">{m.stage_via({ source: fact.sourceName })}</span>
										</article>
									{/each}
								</div>
							{/if}
						</section>
					{/if}
				</main>

				<aside>
					<section class="next">
						<h2>{m.stage_up_next()}</h2>
						{#each upNext as item, index (item.id)}
							{@const wait = live ? formatWait(secondsUntil(live, item.id, room?.now) ?? 0) : ''}
							<div class="item" class:first={index === 0}>
								<SongArt song={item.song} size={52} radius={12} />
								<div>
									<strong dir="auto">{item.song.title}</strong>
									<span dir="auto"
										>{index === 0 && entry ? m.stage_wait_soon({ singers: singerNames(item), wait }) : m.stage_wait({ singers: singerNames(item), wait })}</span
									>
								</div>
							</div>
						{:else}
							<p class="empty">{m.stage_nobody_yet()}</p>
						{/each}
						{#if more}<span class="more">{m.stage_and_more({ count: more })}</span>{/if}
					</section>

					{#if joinUrl && live}
						<section class="join">
							<Qr text={joinUrl} size={112} label={m.stage_qr_label({ code: live.code })} />
							<div>
								<strong>{m.stage_scan_to_sing()}</strong>
								<span>{m.stage_or_open()}</span>
								<span class="addr">{joinUrl.replace(/^https?:\/\//, '')}</span>
							</div>
						</section>
					{/if}
				</aside>
			</div>

			<StageNotice connected={room?.connected ?? false} everConnected={room?.everConnected ?? false} {live} />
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
		background: #0f0a1c;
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
		border-radius: 999px;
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
	.now > div,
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
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 8px;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 12px;
		border-radius: 999px;
		background: var(--accent-soft);
		color: var(--pink);
		font-size: 20px;
		font-weight: 700;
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
	.now.compact h1 {
		font-size: 40px;
	}
	.now .scores {
		margin-left: auto;
		display: flex;
		gap: 12px;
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
		background: #ff6fae;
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
		border-radius: 999px;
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
		border-radius: 999px;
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
	.cards article {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 20px;
		border-radius: 20px;
		background: rgba(29, 18, 48, 0.9);
		border: 1px solid var(--border);
	}
	.kind {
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
	.channel-body > div {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.channel strong {
		font-family: var(--font-display);
		font-size: 40px;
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
	.preparing .bar {
		flex: none;
		height: 12px;
		border-radius: 6px;
	}
	.preparing .bar div {
		height: 12px;
		border-radius: 6px;
		background: var(--blue);
	}
	.preparing .line {
		font-size: 30px;
		color: var(--text-soft);
	}
	.preparing .hint {
		font-size: 24px;
		color: var(--muted);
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
		background: linear-gradient(90deg, #ff4f9a, #7c5cff);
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
	h2 {
		margin: 0 0 4px;
		font-family: var(--font-display);
		font-size: 24px;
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
	.item div {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.item strong {
		font-size: 20px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.item span,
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
	.join div {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.join strong {
		font-family: var(--font-display);
		font-size: 22px;
	}
	.join span {
		font-size: 17px;
	}
	.join .addr {
		font-family: var(--font-display);
		font-weight: 700;
		font-size: 20px;
		word-break: break-all;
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

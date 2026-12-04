<script lang="ts">
	// Host view, built from the approved Admin mockup (2026-12-03).
	import { onDestroy, onMount } from 'svelte';
	import Logo from '#lib/brand/Logo.svelte';
	import type { DisplaySettings, MixSettings } from '#lib/core/queue.ts';
	import { sameSinger, secondsUntil, singersOf, type QueueEntry } from '#lib/core/queue.ts';
	import { singerNames } from '#lib/client/words.ts';
	import { refusalWords } from '#lib/client/problem-words.ts';
	import { formatDuration, formatWait, hostKey, RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatPercent } from '#lib/client/language.svelte.ts';
	import { ChevronUp, FastForward, GripVertical, Scissors, SkipForward, Square, X } from '#lib/ui/icons.ts';
	import { LENGTH_CAPS, skipOffer, type SongLength, type TrimChoice, type TrimSettings } from '#lib/core/trim.ts';
	import { SongMapFetch } from '#lib/client/song-map.svelte.ts';
	import Qr from '#lib/ui/Qr.svelte';
	import { micStatus, micTitle, SLOT_COLORS } from '#lib/ui/mics.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import FactsPanel from '#lib/ui/FactsPanel.svelte';
	import SoundPanel from '#lib/ui/SoundPanel.svelte';
	import AudioProcessingPanel from '#lib/ui/AudioProcessingPanel.svelte';
	import StoragePanel from '#lib/ui/StoragePanel.svelte';
	import StageLookPanel from '#lib/ui/StageLookPanel.svelte';
	import GuestPhotosPanel from '#lib/ui/GuestPhotosPanel.svelte';
	import ReadingPanel from '#lib/ui/ReadingPanel.svelte';
	import LanguagesPanel from '#lib/ui/LanguagesPanel.svelte';
	import LaptopMics from '#lib/ui/LaptopMics.svelte';
	import WhoSings from '#lib/ui/WhoSings.svelte';
	import PartsEditor from '#lib/ui/PartsEditor.svelte';
	import { SongPartsFetch } from '#lib/client/song-parts.svelte.ts';
	import { castFor, partsFor } from '#lib/core/parts.ts';
	import { PARTS_VIEWS } from '#lib/core/queue.ts';
	import { m } from '#lib/paraglide/messages.js';
	import ProblemsBanner from '#lib/ui/ProblemsBanner.svelte';
	import ProblemsPanel from '#lib/ui/ProblemsPanel.svelte';
	import QueueProblem from '#lib/ui/QueueProblem.svelte';
	import HelpView from '#lib/ui/HelpView.svelte';
	import InstallNote from '#lib/ui/InstallNote.svelte';
	import { CircleHelp, Search } from '#lib/ui/icons.ts';
	import { describe as describeProblem, type HelpTopicId } from '#lib/core/problems.ts';
	import LibraryPanel from '#lib/ui/LibraryPanel.svelte';
	import ControllerPanel from '#lib/ui/ControllerPanel.svelte';
	import HostSearch from '#lib/ui/HostSearch.svelte';
	import { pad } from '#lib/client/pad-nav.svelte.ts';
	import SuggestionsPanel from '#lib/ui/SuggestionsPanel.svelte';
	import PrepStatus from '#lib/ui/PrepStatus.svelte';
	import type { Strictness } from '#lib/core/scoring.ts';
	import { scoringOn, type ScoringSettings } from '#lib/core/live-score.ts';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import UpdatesPanel from '#lib/ui/UpdatesPanel.svelte';
	import { AppUpdates, TauriAppUpdater } from '#lib/client/app-updates.svelte.ts';
	import { headerShowsUpdate } from '#lib/core/updates.ts';
	import { Download } from '#lib/ui/icons.ts';

	/** Every notes lane style from the approved mockups stays a choice (Trevor, 2026-12-03). */
	const LANE_STYLE_NAMES: [DisplaySettings['laneStyle'], () => string][] = [
		['bars', m.admin_lane_bars],
		['phrase', m.admin_lane_phrase],
		['words', m.admin_lane_words],
		['ribbon', m.admin_lane_ribbon],
		['meter', m.admin_lane_meter]
	];
	const STRICTNESS_CHOICES: [Strictness, () => string, () => string][] = [
		['party', m.admin_strict_party, m.admin_strict_party_hint],
		['normal', m.admin_strict_normal, m.admin_strict_normal_hint],
		['strict', m.admin_strict_strict, m.admin_strict_strict_hint]
	];
	/** The parts of the score beside pitch, each of which the host can leave out. */
	const SCORE_PARTS: ['timing' | 'steadiness' | 'bonus', () => string, () => string][] = [
		['timing', m.admin_part_timing, m.admin_part_timing_hint],
		['steadiness', m.admin_part_steadiness, m.admin_part_steadiness_hint],
		['bonus', m.admin_part_bonus, m.admin_part_bonus_hint]
	];

	let room = $state<RoomConnection | null>(null);
	let key = $state('');
	let missingKey = $state(false);
	/** Inside the desktop app the stage has its own window already. */
	let inApp = $state(false);
	let showJoin = $state(false);
	/** The "Add a song" card (host search mockup, 2026-12-03); the host can hide it on this device. */
	let showSearch = $state(true);
	let hostSearch = $state<{ startTyping: () => void } | null>(null);
	const SEARCH_KEY = 'songbird.hostSearch';
	onMount(() => {
		try {
			showSearch = localStorage.getItem(SEARCH_KEY) !== 'off';
		} catch {
			// Storage blocked: shown.
		}
	});
	function setShowSearch(on: boolean) {
		showSearch = on;
		try {
			localStorage.setItem(SEARCH_KEY, on ? 'on' : 'off');
		} catch {
			// Kept for this visit only.
		}
	}
	/** Opens the song search and puts the cursor (or the controller keyboard) in it. */
	function findSong() {
		if (!showSearch) setShowSearch(true);
		setTimeout(() => hostSearch?.startTyping(), 0);
	}
	let remoteBusy = $state(false);
	let remoteError = $state<string | null>(null);
	/** The Help page (approved mockup, 2026-12-03), open on a topic; null when closed. */
	let helpTopic = $state<HelpTopicId | null>(null);
	const problems = $derived(room?.problems ?? []);
	function songTitle(songId: string): string | null {
		const entries = [live?.nowPlaying, ...(live?.queue ?? [])];
		return entries.find((entry) => entry?.song.id === songId)?.song.title ?? null;
	}

	onMount(() => {
		inApp = '__TAURI_INTERNALS__' in window;
		key = hostKey();
		if (!key) {
			missingKey = true;
			return;
		}
		room = new RoomConnection('admin', { hostKey: key });
		room.connect();
		// Only the desktop app updates itself (docs/releasing.md).
		const updater = TauriAppUpdater.create();
		if (updater) {
			updates = new AppUpdates(updater);
			updates.start();
		}
	});
	onDestroy(() => {
		room?.close();
		updates?.close();
	});

	/** The desktop app's updates; null in a plain browser. */
	let updates = $state<AppUpdates | null>(null);
	const showUpdate = $derived(
		!!updates && headerShowsUpdate(updates.status) && updates.dismissed !== updates.status?.newer?.version
	);
	function goToUpdates() {
		document.getElementById('updates')?.scrollIntoView({ behavior: 'smooth' });
	}

	/** The queued song picked up with a controller, if any (docs/controllers.md). */
	let heldEntry = $state<string | null>(null);

	/** Picks up the focused queued song: up and down move it, the grab button drops it, back puts it back. */
	function grabSong() {
		const row = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-pad-entry]');
		const id = row?.dataset.padEntry;
		if (!id || !live) return;
		const start = live.queue.findIndex((entry) => entry.id === id);
		const indexNow = () => live?.queue.findIndex((entry) => entry.id === id) ?? -1;
		heldEntry = id;
		pad.grab = {
			move(direction) {
				const index = indexNow();
				const to = index + (direction === 'up' ? -1 : 1);
				if (index < 0 || to < 0 || to >= (live?.queue.length ?? 0)) return;
				room?.send({ type: 'move', entryId: id, toIndex: to });
				setTimeout(() => document.querySelector(`[data-pad-entry="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 80);
			},
			drop: () => (heldEntry = null),
			cancel() {
				const index = indexNow();
				if (index >= 0 && index !== start) room?.send({ type: 'move', entryId: id, toIndex: start });
				heldEntry = null;
			}
		};
	}

	// What the controller's extra buttons do on this screen (approved controller mockup, 2026-12-03).
	// The extra button opens the song search (host search mockup, 2026-12-03).
	onMount(() =>
		pad.layer({
			handlers: {
				extra: findSong,
				grab: grabSong,
				pause: () => {
					if (playback) room?.send({ type: paused ? 'resume' : 'pause' });
				},
				help: () => (helpTopic = helpTopic ? null : 'youtube')
			},
			hints: () => {
				const inQueue = !!(document.activeElement as HTMLElement | null)?.closest('[data-pad-entry]');
				return [
					{ action: 'select', label: m.pad_hint_select() },
					{ action: 'back', label: m.pad_hint_back() },
					...(inQueue ? [{ action: 'grab' as const, label: m.pad_hint_move_song() }] : []),
					{ action: 'extra', label: m.pad_hint_find_song() },
					{ action: 'nextSection', label: m.pad_hint_sections() },
					{ action: 'pause', label: m.pad_hint_pause() },
					{ action: 'help', label: m.pad_hint_help() }
				];
			}
		})
	);

	const live = $derived(room?.state ?? null);
	const playback = $derived(live?.playback ?? null);
	const paused = $derived(!!playback && playback.pausedAt !== null);
	const joinUrl = $derived(live?.join.remote ?? live?.join.local ?? (typeof location === 'undefined' ? '' : location.origin));

	const MIX: { key: keyof MixSettings; label: () => string; min: number; max: number }[] = [
		{ key: 'vocals', label: m.admin_mix_vocals, min: 0, max: 100 },
		{ key: 'drums', label: m.admin_mix_drums, min: 0, max: 100 },
		{ key: 'bass', label: m.admin_mix_bass, min: 0, max: 100 },
		{ key: 'other', label: m.admin_mix_other, min: 0, max: 100 },
		{ key: 'mic1', label: m.admin_mix_mic1, min: 0, max: 100 },
		{ key: 'mic2', label: m.admin_mix_mic2, min: 0, max: 100 },
		{ key: 'key', label: m.admin_mix_key, min: -6, max: 6 }
	];

	/** The song on stage's map, for the Skip button (trim.ts). */
	const songMap = new SongMapFetch();
	$effect(() => songMap.follow(live?.nowPlaying?.song.id));
	const offer = $derived(live && songMap.map && !paused ? skipOffer(songMap.map, live.trim, room?.songTime ?? 0) : null);
	let endChoices = $state(false);

	function setTrim(trim: Partial<TrimSettings>) {
		room?.send({ type: 'trim', trim });
	}

	/** Length choices for a song, in the words the approved mockup uses. */
	const LENGTHS: [() => string, SongLength][] = [
		[m.admin_length_full, 'full'],
		[m.admin_length_shorter, 'shorter'],
		...LENGTH_CAPS.map((cap): [() => string, SongLength] => [() => m.admin_length_up_to({ time: formatDuration(cap) }), cap])
	];
	const lengthKey = (length: SongLength) => String(length);
	const lengthFrom = (key: string): SongLength => (key === 'full' || key === 'shorter' ? key : Number(key));
	const CHOICES: [TrimChoice, () => string][] = [
		['off', m.admin_choice_off],
		['button', m.admin_choice_button],
		['auto', m.admin_choice_auto]
	];

	/** The entry whose singers are being changed, if any. */
	let editing = $state<string | null>(null);

	function saveSingers(entry: QueueEntry, singer: string, partners: string[]) {
		room?.send({ type: 'setSingers', entryId: entry.id, singer, partners });
	}

	/** The latest pitch heard on a mic during the current song; undefined when it is not being scored. */
	function pitchOf(micId: string): number | null | undefined {
		const scores = room?.live;
		if (!scores || scores.entryId !== live?.nowPlaying?.id) return undefined;
		return scores.mics[micId]?.midi;
	}

	/** Everyone on a mic or singing now, for "Who sings into what". */
	const micRows = $derived.by(() => {
		if (!live) return [];
		const singing = live.nowPlaying ? singersOf(live.nowPlaying) : [];
		const names = [...singing];
		for (const mic of live.mics) if (mic.singer && !names.some((name) => sameSinger(name, mic.singer!))) names.push(mic.singer);
		return names.map((name, index) => {
			const mic = live.mics.find((item) => item.singer !== null && sameSinger(item.singer, name));
			return { name, mic, color: SLOT_COLORS[index % SLOT_COLORS.length], status: micStatus(mic, mic ? pitchOf(mic.id) : undefined) };
		});
	});

	// Duets and groups (approved duet mockups, 2026-12-03): the song on stage's parts, for the Part
	// menu in Who's singing and the parts editor.
	const songParts = new SongPartsFetch();
	const duetEntry = $derived(live?.nowPlaying && singersOf(live.nowPlaying).length > 1 ? live.nowPlaying : null);
	$effect(() => songParts.follow(duetEntry?.song.id, live?.partsRev ?? 0));
	const duet = $derived.by(() => {
		if (!duetEntry || !songParts.lines.length) return null;
		const count = singersOf(duetEntry).length;
		const song = partsFor(songParts.lines, songParts.saved, count);
		return { song, cast: castFor(count, song.parts, duetEntry.cast) };
	});
	const PARTS_VIEW_NAMES: Record<DisplaySettings['partsView'], () => string> = { tags: m.parts_view_tags, sides: m.parts_view_sides };

	/** Everyone who has sung or queued tonight, for the mic menus. */
	const knownSingers = $derived.by(() => {
		if (!live) return [];
		const entries = [...(live.nowPlaying ? [live.nowPlaying] : []), ...live.queue, ...live.history];
		const names = new Map<string, string>();
		for (const entry of entries) for (const name of singersOf(entry)) names.set(name.toLowerCase(), name);
		for (const mic of live.mics) if (mic.singer) names.set(mic.singer.toLowerCase(), mic.singer);
		return [...names.values()];
	});

	function mixLabel(name: keyof MixSettings, value: number): string {
		if (name === 'key') return value > 0 ? `+${value}` : String(value);
		return value === 0 ? m.admin_mix_off() : formatPercent(value / 100);
	}

	let mixTimer: ReturnType<typeof setTimeout> | undefined;
	let pendingMix: Partial<MixSettings> = {};
	function setMix(name: keyof MixSettings, value: number) {
		pendingMix = { ...pendingMix, [name]: value };
		clearTimeout(mixTimer);
		// A slider fires many times a second; send the last value after a short pause.
		mixTimer = setTimeout(() => {
			room?.send({ type: 'mix', mix: pendingMix });
			pendingMix = {};
		}, 120);
	}

	function setDisplay(display: Partial<DisplaySettings>) {
		room?.send({ type: 'display', display });
	}

	function setScoring(scoring: Partial<ScoringSettings>) {
		room?.send({ type: 'scoring', scoring });
	}

	async function setRemote(on: boolean) {
		remoteBusy = true;
		remoteError = null;
		try {
			const response = await fetch('/api/remote', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-songbird-key': key },
				body: JSON.stringify({ on })
			});
			const body = (await response.json().catch(() => ({}))) as { code?: unknown };
			if (!response.ok) remoteError = refusalWords(body);
		} catch {
			remoteError = m.common_server_unreachable();
		} finally {
			remoteBusy = false;
		}
	}
</script>

<svelte:head><title>{m.admin_page_title()}</title></svelte:head>

{#if missingKey}
	<main class="locked">
		<h1>{m.admin_locked_title()}</h1>
		<p>{m.admin_locked_note()}</p>
	</main>
{:else}
	<div class="page">
		<div class="wrap">
			<header>
				<div class="title">
					<span class="brand"><Logo size={26} /></span>
					{#if live}<span class="pill strong">{m.admin_room_code({ code: live.code })}</span>{/if}
					<span class="pill">{room?.connected ? m.admin_phones_connected({ count: room.listeners }) : m.admin_connecting()}</span>
				</div>
				<div class="actions">
					{#if showUpdate}
						<button class="btn update" onclick={goToUpdates}><Download size={18} aria-hidden="true" />{m.updates_header_ready()}</button>
					{/if}
					<button class="btn ghost" onclick={() => (helpTopic = 'youtube')}><CircleHelp size={18} aria-hidden="true" />{m.admin_help()}</button>
					{#if !inApp}<a class="btn ghost" href="/stage#key={key}" target="_blank">{m.admin_open_stage()}</a>{/if}
					{#if !showSearch}<button class="btn ghost" onclick={findSong}><Search size={18} aria-hidden="true" />{m.host_search_show()}</button>{/if}
					<button class="btn ghost" onclick={() => (showJoin = !showJoin)} aria-expanded={showJoin}>
						{showJoin ? m.admin_hide_join() : m.admin_show_join()}
					</button>
				</div>
			</header>

			{#if showJoin && live}
				<section class="card joincard" aria-label={m.admin_join_code()}>
					<Qr text={joinUrl} size={140} label={m.admin_qr_label({ code: live.code })} />
					<div>
						<strong>{m.admin_scan_to_sing()}</strong>
						<p><ParaglideMessage message={m.admin_or_open} inputs={{ address: joinUrl }}>{#snippet addr({ children })}<span class="addr">{@render children?.()}</span>{/snippet}</ParaglideMessage></p>
						<InstallNote join={live.join} onhelp={() => (helpTopic = 'fixed-address')} />
					</div>
				</section>
			{/if}

			<ProblemsBanner {problems} {songTitle} />

			<div class="columns">
				<div class="main">
					<section class="card now">
						{#if live?.nowPlaying}
							{@const entry = live.nowPlaying}
							<SongArt song={entry.song} size={84} radius={14} />
							<div class="np">
								<span class="eyebrow">
									{(paused ? m.admin_paused_time : m.admin_singing_time)({ elapsed: formatDuration(room?.elapsed ?? 0), length: formatDuration(room?.playLength ?? entry.song.duration) })}
								</span>
								<strong>{entry.song.title}</strong>
								<span class="sub" dir="auto">{m.admin_song_line({ artist: entry.song.artist, singers: singerNames(entry) })}</span>
								<PrepStatus prep={room?.prep[entry.song.id]} hostKey={key} />
							</div>
							<div class="controls">
								<button class="btn" onclick={() => room?.send({ type: paused ? 'resume' : 'pause' })}>{paused ? m.admin_resume() : m.admin_pause()}</button>
								<button class="btn" onclick={() => room?.send({ type: 'restart' })}>{m.admin_restart()}</button>
								<button class="btn skip" disabled={!offer} onclick={() => room?.send({ type: 'skip' })}>
									{#if offer?.kind === 'break'}<FastForward size={18} aria-hidden="true" />{:else}<SkipForward size={18} aria-hidden="true" />{/if}
									{offer ? (offer.kind === 'break' ? m.admin_skip_break_seconds : m.admin_skip_intro_seconds)({ seconds: Math.round(offer.seconds) }) : m.admin_skip_intro()}
								</button>
								<button class="btn" aria-expanded={endChoices} onclick={() => (endChoices = !endChoices)}>
									<Square size={16} aria-hidden="true" />{m.admin_end_early()}
								</button>
								<button class="btn primary" onclick={() => room?.send({ type: 'next' })}>
									{live.queue.length ? m.admin_next_singer() : m.admin_end_song()}
								</button>
							</div>
							{#if endChoices}
								<div class="endrow">
									<span>{m.admin_end_early_label()}</span>
									<button class="btn" onclick={() => { room?.send({ type: 'endEarly', mode: 'after-line' }); endChoices = false; }}>{m.admin_end_after_line()}</button>
									<button class="btn" onclick={() => { room?.send({ type: 'endEarly', mode: 'now' }); endChoices = false; }}>{m.admin_fade_now()}</button>
									<span class="note">{m.admin_end_early_note()}</span>
								</div>
							{/if}
						{:else}
							<div class="np">
								<span class="eyebrow">{m.admin_nobody_singing()}</span>
								<strong dir="auto">{live?.queue.length ? m.admin_up_next({ singer: live.queue[0].singer }) : m.admin_queue_empty()}</strong>
								<span class="sub">{live?.queue.length ? m.admin_start_when_ready() : m.admin_guests_add()}</span>
							</div>
							<div class="controls">
								<button class="btn primary" disabled={!live?.queue.length} onclick={() => room?.send({ type: 'next' })}>{m.admin_start_next()}</button>
							</div>
						{/if}
					</section>

					{#if live?.nowPlaying}
						{@const entry = live.nowPlaying}
						<section class="card">
							<WhoSings
								{entry}
								known={knownSingers}
								mics={live.mics}
								onsingers={(singer, partners) => saveSingers(entry, singer, partners)}
								onassign={(micId, singer) => room?.send({ type: 'assignMic', micId, singer })}
								onswap={(a, b) => room?.send({ type: 'swapMics', a, b })}
								{pitchOf}
								parts={duet?.song ?? null}
								cast={duet?.cast ?? []}
								onpart={(singer, parts) => room?.send({ type: 'setPart', entryId: entry.id, singer, parts })}
							/>
						</section>
						{#if duet && duetEntry}
							<section class="card">
								<PartsEditor
									songId={duetEntry.song.id}
									song={duet.song}
									lines={songParts.lines}
									cast={duet.cast}
									colors={SLOT_COLORS}
									hostKey={key}
								/>
							</section>
						{/if}
					{/if}

					{#if room && live}<LaptopMics {room} mics={live.mics} />{/if}

					{#if showSearch}<HostSearch bind:this={hostSearch} {room} known={knownSingers} onclose={() => setShowSearch(false)} />{/if}

					<section class="card queue" aria-labelledby="queue-title">
						<div class="qhead">
							<h2 id="queue-title">{m.admin_queue_title()}</h2>
							<span>{m.admin_queue_hint()}</span>
						</div>
						{#if live}
							<ol>
								{#each live.queue as entry, index (entry.id)}
									<li data-pad-entry={entry.id} class:held={heldEntry === entry.id}>
										<GripVertical size={20} color="var(--faint)" aria-hidden="true" />
										<span class="n">{index + 1}</span>
										<SongArt song={entry.song} size={40} radius={8} />
										<div class="qtext">
											<strong dir="auto">{entry.song.title}</strong>
											<span dir="auto">{entry.round > 0 ? m.admin_song_line_round({ artist: entry.song.artist, singers: singerNames(entry), number: entry.round + 1 }) : m.admin_song_line({ artist: entry.song.artist, singers: singerNames(entry) })}</span>
											<PrepStatus prep={room?.prep[entry.song.id]} hostKey={key} reason={!problems.some((problem) => problem.songId === entry.song.id)} />
										</div>
										<button
											class="btn ghost"
											aria-label={m.admin_change_singers({ title: entry.song.title })}
											aria-expanded={editing === entry.id}
											onclick={() => (editing = editing === entry.id ? null : entry.id)}
										>{m.admin_singers()}</button>
										<label class="length">
											<span class="visually-hidden">{m.admin_length_of({ title: entry.song.title })}</span>
											<select
												value={lengthKey(entry.length ?? live.trim.length)}
												onchange={(event) => room?.send({ type: 'setLength', entryId: entry.id, length: lengthFrom(event.currentTarget.value) })}
											>
												{#each LENGTHS as [label, value] (value)}<option value={lengthKey(value)}>{label()}</option>{/each}
											</select>
										</label>
										<span class="wait">{formatWait(secondsUntil(live, entry.id, room?.now) ?? 0)}</span>
										<button
											class="btn ghost icon"
											aria-label={m.admin_move_up({ title: entry.song.title })}
											disabled={index === 0}
											onclick={() => room?.send({ type: 'move', entryId: entry.id, toIndex: index - 1 })}
										>
											<ChevronUp size={18} aria-hidden="true" />
										</button>
										<button
											class="btn ghost icon remove"
											aria-label={m.admin_remove({ title: entry.song.title })}
											onclick={() => room?.send({ type: 'remove', entryId: entry.id })}
										>
											<X size={18} aria-hidden="true" />
										</button>
										<QueueProblem songId={entry.song.id} {problems} hostKey={key} onhelp={(topic) => (helpTopic = topic)} />
										{#if editing === entry.id}
											<div class="editor">
												<WhoSings {entry} known={knownSingers} onsingers={(singer, partners) => saveSingers(entry, singer, partners)} />
											</div>
										{/if}
									</li>
								{:else}
									<li class="empty">{m.admin_queue_none()}</li>
								{/each}
							</ol>
						{/if}
					</section>

					<LibraryPanel
						library={room?.library ?? null}
						prep={room?.prep ?? {}}
						now={room?.now ?? Date.now()}
						send={(message) => room?.send(message)}
						onqueue={(song, singer) => room?.send({ type: 'enqueue', song, singer })}
					/>
				</div>

				<div class="side">
					<ProblemsPanel {problems} hostKey={key} onhelp={(topic) => (helpTopic = topic)} />
					<section class="card mix" aria-labelledby="mix-title">
						<h2 id="mix-title">{m.admin_mix_title()}</h2>
						<p class="note">{m.admin_mix_note()}</p>
						{#if live}
							{#each MIX as item (item.key)}
								<label>
									<span>{item.label()}</span>
									<input
										type="range"
										min={item.min}
										max={item.max}
										value={live.mix[item.key]}
										oninput={(event) => setMix(item.key, Number(event.currentTarget.value))}
									/>
									<span class="val">{mixLabel(item.key, live.mix[item.key])}</span>
								</label>
							{/each}
						{/if}
					</section>

					{#if live}<SoundPanel {room} {live} />{/if}
					{#if key}<AudioProcessingPanel hostKey={key} />{/if}
					{#if key}<StoragePanel hostKey={key} />{/if}

					<section class="card mics" aria-labelledby="mics-title">
						<h2 id="mics-title">{m.admin_mics_title()}</h2>
						<p class="note">{m.admin_mics_note()}</p>
						<ul class="microws">
							{#each micRows as row (row.name)}
								<li>
									<span class="dot" style:background={row.color} aria-hidden="true"></span>
									<strong dir="auto">{row.name}</strong>
									<span class="micdesc">{row.mic ? (row.mic.delay !== null ? m.admin_mic_with_delay({ mic: micTitle(row.mic), ms: Math.round(row.mic.delay * 1000) }) : micTitle(row.mic)) : m.mic_none()}</span>
									<span class="micstatus" style:color={row.status.color}>{row.status.text}</span>
								</li>
							{:else}
								<li class="empty">{m.admin_mics_none()}</li>
							{/each}
						</ul>
					</section>

					<section class="card trim" aria-labelledby="trim-title">
						<h2 id="trim-title"><Scissors size={20} aria-hidden="true" />{m.admin_trim_title()}</h2>
						{#if live}
							{@const trim = live.trim}
							<div class="setting">
								<span>{m.admin_long_intros({ seconds: trim.longGap })}</span>
								<div class="group" role="group" aria-label={m.admin_long_intros_label()}>
									{#each CHOICES as [value, label] (value)}
										<button class="btn ghost" class:selected={trim.intro === value} aria-pressed={trim.intro === value} onclick={() => setTrim({ intro: value })}>{label()}</button>
									{/each}
								</div>
							</div>
							<div class="setting">
								<span>{m.admin_long_breaks({ seconds: trim.longGap })}</span>
								<div class="group" role="group" aria-label={m.admin_long_breaks_label()}>
									{#each CHOICES as [value, label] (value)}
										<button class="btn ghost" class:selected={trim.breaks === value} aria-pressed={trim.breaks === value} onclick={() => setTrim({ breaks: value })}>{label()}</button>
									{/each}
								</div>
							</div>
							<label class="field">
								<span>{m.admin_length_new()}</span>
								<select value={lengthKey(trim.length)} onchange={(event) => setTrim({ length: lengthFrom(event.currentTarget.value) })}>
									{#each LENGTHS as [label, value] (value)}<option value={lengthKey(value)}>{label()}</option>{/each}
								</select>
							</label>
							<div class="setting">
								<span>{m.admin_count_in()}</span>
								<div class="group" role="group" aria-label={m.admin_count_in_label()}>
									{#each [['off', m.admin_count_in_off], ['dots', m.admin_count_in_dots], ['numbers', m.admin_count_in_numbers]] as const as [value, label] (value)}
										<button class="btn ghost" class:selected={trim.countIn === value} aria-pressed={trim.countIn === value} onclick={() => setTrim({ countIn: value })}>{label()}</button>
									{/each}
								</div>
							</div>
							<div class="setting">
								<span>{m.admin_crossfade()}</span>
								<div class="group" role="group" aria-label={m.admin_crossfade()}>
									{#each [['beat', m.admin_crossfade_beat], [1, () => m.admin_seconds({ seconds: 1 })], ['off', m.admin_crossfade_off]] as const as [value, label] (value)}
										<button class="btn ghost" class:selected={trim.crossfade === value} aria-pressed={trim.crossfade === value} onclick={() => setTrim({ crossfade: value })}>{label()}</button>
									{/each}
								</div>
							</div>
							<label class="field">
								<span>{m.admin_lead_in()}</span>
								<select value={String(trim.leadInBars)} onchange={(event) => setTrim({ leadInBars: Number(event.currentTarget.value) })}>
									{#each [0, 1, 2, 4, 8] as bars (bars)}<option value={String(bars)}>{m.admin_bars({ count: bars })}</option>{/each}
								</select>
							</label>
							<label class="field">
								<span>{m.admin_fade_out()}</span>
								<select value={String(trim.fadeOut)} onchange={(event) => setTrim({ fadeOut: Number(event.currentTarget.value) })}>
									{#each [0, 1, 2, 4] as seconds (seconds)}<option value={String(seconds)}>{seconds === 0 ? m.admin_fade_stop() : m.admin_seconds({ seconds })}</option>{/each}
								</select>
							</label>
							<label class="check"><input type="checkbox" checked={trim.outroFade} onchange={(event) => setTrim({ outroFade: event.currentTarget.checked })} />{m.admin_outro_fade()}</label>
							<label class="check"><input type="checkbox" checked={trim.dropRepeats} onchange={(event) => setTrim({ dropRepeats: event.currentTarget.checked })} />{m.admin_drop_repeats()}</label>
							<label class="check"><input type="checkbox" checked={trim.snapToBars} onchange={(event) => setTrim({ snapToBars: event.currentTarget.checked })} />{m.admin_snap_bars()}</label>
							<label class="check"><input type="checkbox" checked={trim.phoneSkips} onchange={(event) => setTrim({ phoneSkips: event.currentTarget.checked })} />{m.admin_phone_skips()}</label>
							<p class="note">{m.admin_trim_note()}</p>
						{/if}
					</section>

					<section class="card display" aria-labelledby="display-title">
						<h2 id="display-title">{m.admin_display_title()}</h2>
						{#if live}
							<label class="check"><input type="checkbox" checked={live.display.notesLane} disabled={!live.scoring.tune} onchange={(event) => setDisplay({ notesLane: event.currentTarget.checked })} /> {m.admin_show_lane()}</label>
							{#if !live.scoring.tune}
								<span class="note">{m.admin_lane_needs_tune()}</span>
							{:else if live.display.notesLane}
								<label class="field">
									<span>{m.admin_lane_style()}</span>
									<select value={live.display.laneStyle} onchange={(event) => setDisplay({ laneStyle: event.currentTarget.value as DisplaySettings['laneStyle'] })}>
										{#each LANE_STYLE_NAMES as [value, label] (value)}<option {value}>{label()}</option>{/each}
									</select>
								</label>
							{/if}
							<label class="field">
								<span>{m.parts_view_label()}</span>
								<select value={live.display.partsView} onchange={(event) => setDisplay({ partsView: event.currentTarget.value as DisplaySettings['partsView'] })}>
									{#each PARTS_VIEWS as value (value)}<option {value}>{PARTS_VIEW_NAMES[value]()}</option>{/each}
								</select>
							</label>
							<span class="note">{m.admin_display_note()}</span>
						{/if}
					</section>

					{#if live}<StageLookPanel {room} {live} hostKey={key} />{/if}
					{#if live}<GuestPhotosPanel {room} {live} hostKey={key} />{/if}
					{#if live}<ReadingPanel {room} {live} />{/if}
					{#if live}<LanguagesPanel {room} {live} />{/if}

					<section class="card scoring" aria-labelledby="scoring-title">
						<h2 id="scoring-title">{m.admin_scoring_title()}</h2>
						{#if live}
							<label class="check">
								<input type="checkbox" checked={live.scoring.tune} onchange={(event) => setScoring({ tune: event.currentTarget.checked })} />
								<span>{m.admin_find_tune()} <span class="note">{m.admin_find_tune_note()}</span></span>
							</label>
							<label class="check">
								<input type="checkbox" checked={live.scoring.enabled} disabled={!live.scoring.tune} onchange={(event) => setScoring({ enabled: event.currentTarget.checked })} />
								<span>{m.admin_score_songs()} <span class="note">{m.admin_score_songs_note()}</span></span>
							</label>
							{#if scoringOn(live.scoring)}
								<label class="check">
									<input type="checkbox" checked={live.scoring.phoneMics} onchange={(event) => setScoring({ phoneMics: event.currentTarget.checked })} />
									<span>{m.admin_phone_mics()} <span class="note">{m.admin_phone_mics_note()}</span></span>
								</label>
								<div class="group" role="group" aria-label={m.admin_how_strict()}>
									{#each STRICTNESS_CHOICES as [value, label, hint] (value)}
										<button
											class="btn ghost stacked"
											class:selected={live.scoring.strictness === value}
											aria-pressed={live.scoring.strictness === value}
											onclick={() => setScoring({ strictness: value })}>{label()}<span class="note">{hint()}</span></button
										>
									{/each}
								</div>
								<label class="check">
									<input type="checkbox" checked={live.scoring.octaveFree} onchange={(event) => setScoring({ octaveFree: event.currentTarget.checked })} />
									<span>{m.admin_octave_free()} <span class="note">{m.admin_octave_free_note()}</span></span>
								</label>
								<span class="note">{m.admin_score_parts()}</span>
								{#each SCORE_PARTS as [part, label, hint] (part)}
									<label class="check">
										<input type="checkbox" checked={live.scoring[part]} onchange={(event) => setScoring({ [part]: event.currentTarget.checked })} />
										<span>{label()} <span class="note">{hint()}</span></span>
									</label>
								{/each}
							{/if}
							<span class="note">{m.admin_scoring_note()}</span>
						{/if}
					</section>

					{#if live}<FactsPanel {room} {live} hostKey={key} />{/if}

					<ControllerPanel />
					<SuggestionsPanel {room} />

					<section class="card guests" aria-labelledby="guests-title">
						<h2 id="guests-title">{m.admin_guests_title()}</h2>
						{#if live}
							<p class="note"><ParaglideMessage message={m.admin_on_wifi} inputs={{ address: live.join.local ?? m.admin_no_network() }}>{#snippet addr({ children })}<span class="addr">{@render children?.()}</span>{/snippet}</ParaglideMessage></p>
							<label class="check">
								<input type="checkbox" checked={!!live.join.remote} disabled={remoteBusy} onchange={(event) => setRemote(event.currentTarget.checked)} />
								{m.admin_join_anywhere()}
							</label>
							{#if remoteBusy}<span class="note" role="status">{m.admin_starting()}</span>{/if}
							{#if live.join.remote}<p class="note"><ParaglideMessage message={m.admin_from_anywhere} inputs={{ address: live.join.remote }}>{#snippet addr({ children })}<span class="addr">{@render children?.()}</span>{/snippet}</ParaglideMessage></p>{/if}
							<InstallNote join={live.join} onhelp={() => (helpTopic = 'fixed-address')} />
							{#if remoteError}<p class="error" role="alert">{remoteError}</p>{/if}
						{/if}
					</section>
					{#if updates}<UpdatesPanel {updates} songOnStage={!!live?.nowPlaying} hostKey={key} />{/if}
				</div>
			</div>
		</div>
		{#if room?.error}<p class="toast" role="status">{room.error}</p>{/if}
		{#if helpTopic}
			<HelpView
				hostKey={key}
				bind:topic={helpTopic}
				failedSongs={problems.filter((item) => item.songId && describeProblem(item.code).retry !== 'none').length}
				onclose={() => (helpTopic = null)}
				ontestmics={() => {
					helpTopic = null;
					setTimeout(() => document.querySelector('[aria-labelledby="laptop-title"]')?.scrollIntoView({ behavior: 'smooth' }), 50);
				}}
			/>
		{/if}
	</div>
{/if}

<style>
	.page {
		min-height: 100vh;
		padding: 1.5rem;
	}
	.wrap {
		max-width: 1280px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}
	.locked {
		max-width: 32rem;
		margin: 20vh auto;
		padding: 1.5rem;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}
	.title,
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
	}
	.actions {
		gap: 0.5rem;
	}
	.btn.update {
		border-color: var(--accent);
		background: var(--accent-soft);
	}
	.brand {
		display: flex;
	}
	.pill {
		padding: 0.3rem 0.75rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		color: var(--muted);
	}
	.pill.strong {
		text-transform: uppercase;
		border: none;
		background: var(--surface-3);
		color: var(--text);
		font-weight: 700;
		letter-spacing: 0.1em;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	.joincard {
		display: flex;
		align-items: center;
		gap: 1.25rem;
	}
	.joincard strong {
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	.joincard p {
		margin: 0.3rem 0 0;
		color: var(--muted);
	}
	.addr {
		color: var(--text);
		font-weight: 700;
		word-break: break-all;
	}
	.columns {
		display: flex;
		flex-wrap: wrap;
		gap: 1.25rem;
		align-items: flex-start;
	}
	.main {
		flex: 999 1 560px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}
	.side {
		flex: 1 1 340px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}
	.now {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 1rem;
	}
	.np {
		flex: 1 1 200px;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.np strong {
		font-family: var(--font-display);
		font-size: 1.5rem;
	}
	.sub {
		color: var(--muted);
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.queue {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.qhead {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.5rem 1rem;
	}
	.qhead span {
		color: var(--muted);
		font-size: 0.9rem;
	}
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	ol li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
		padding: 0.6rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	ol li.held {
		outline: 2px dashed var(--gold);
		outline-offset: 2px;
	}
	ol li.empty {
		color: var(--muted);
	}
	.n {
		width: 1.5rem;
		color: var(--faint);
		font-weight: 700;
	}
	.qtext {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.qtext strong,
	.qtext span {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.qtext span,
	.wait {
		color: var(--muted);
		font-size: 0.9rem;
	}
	.remove {
		color: var(--danger);
	}
	.microws {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.microws li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.6rem;
		padding: 0.7rem 0.85rem;
		border-radius: 0.9rem;
		background: var(--surface-3);
	}
	.microws strong {
		flex: 1 1 5rem;
	}
	.micdesc {
		flex: 1 1 9rem;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.micstatus {
		font-weight: 700;
		font-size: 0.9rem;
	}
	.microws li.empty {
		background: none;
		color: var(--muted);
	}
	.dot {
		width: 0.75rem;
		height: 0.75rem;
		border-radius: 50%;
		flex: none;
	}
	.editor {
		flex-basis: 100%;
		padding: 0.75rem;
		border-radius: var(--radius);
		background: var(--surface);
		border: 1px solid var(--border-strong);
	}
	.mix,
	.mics,
	.display,
	.guests {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
	.mix label {
		display: grid;
		grid-template-columns: 7rem minmax(0, 1fr) 3rem;
		align-items: center;
		gap: 0.75rem;
		min-height: var(--tap);
	}
	.mix input {
		accent-color: var(--accent);
		width: 100%;
	}
	.val {
		color: var(--muted);
		text-align: right;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.field span {
		color: var(--muted);
		font-size: 0.9rem;
	}
	select {
		min-height: var(--tap);
		border-radius: var(--radius);
		background: var(--surface-2);
		border: 1px solid var(--border);
		padding: 0 0.75rem;
	}
	.group {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.btn.skip,
	.controls .btn {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}
	.endrow {
		flex-basis: 100%;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.trim h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.setting {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		margin-bottom: 0.9rem;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap, 44px);
	}
	.length select {
		min-height: var(--tap, 44px);
	}
	.btn.stacked {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		text-align: left;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}
	.check input {
		width: 1.25rem;
		height: 1.25rem;
		flex: none;
		accent-color: var(--accent);
	}
	.error {
		margin: 0;
		color: var(--danger);
	}
	.toast {
		position: fixed;
		right: 1.5rem;
		bottom: 1.5rem;
		margin: 0;
		padding: 10px 16px;
		border-radius: 999px;
		background: var(--surface-3);
		border: 1px solid var(--border-strong);
	}
	@media (max-width: 640px) {
		.page {
			padding: 1rem;
		}
		.wait {
			display: none;
		}
	}
</style>

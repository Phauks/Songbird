<script lang="ts">
	// Host view, built from the approved Admin mockup (2026-12-03).
	import { onDestroy, onMount } from 'svelte';
	import Logo from '#lib/brand/Logo.svelte';
	import type { DisplaySettings, MixSettings } from '#lib/core/queue.ts';
	import { sameSinger, secondsUntil, singerNames, singersOf, type QueueEntry } from '#lib/core/queue.ts';
	import { formatDuration, formatWait, hostKey, RoomConnection } from '#lib/client/room.svelte.ts';
	import { ChevronUp, FastForward, GripVertical, Scissors, SkipForward, Square, X } from '#lib/ui/icons.ts';
	import { LENGTH_CAPS, skipOffer, type SongLength, type TrimChoice, type TrimSettings } from '#lib/core/trim.ts';
	import { SongMapFetch } from '#lib/client/song-map.svelte.ts';
	import Qr from '#lib/ui/Qr.svelte';
	import { delayText, micStatus, micTitle, SLOT_COLORS } from '#lib/ui/mics.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import FactsPanel from '#lib/ui/FactsPanel.svelte';
	import SoundPanel from '#lib/ui/SoundPanel.svelte';
	import StageLookPanel from '#lib/ui/StageLookPanel.svelte';
	import GuestPhotosPanel from '#lib/ui/GuestPhotosPanel.svelte';
	import ReadingPanel from '#lib/ui/ReadingPanel.svelte';
	import LaptopMics from '#lib/ui/LaptopMics.svelte';
	import WhoSings from '#lib/ui/WhoSings.svelte';
	import ProblemsBanner from '#lib/ui/ProblemsBanner.svelte';
	import ProblemsPanel from '#lib/ui/ProblemsPanel.svelte';
	import QueueProblem from '#lib/ui/QueueProblem.svelte';
	import HelpView from '#lib/ui/HelpView.svelte';
	import { CircleHelp } from '#lib/ui/icons.ts';
	import { describe as describeProblem, type HelpTopicId } from '#lib/core/problems.ts';
	import LibraryPanel from '#lib/ui/LibraryPanel.svelte';
	import ControllerPanel from '#lib/ui/ControllerPanel.svelte';
	import { pad } from '#lib/client/pad-nav.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import PrepStatus from '#lib/ui/PrepStatus.svelte';
	import type { Strictness } from '#lib/core/scoring.ts';
	import { scoringOn, type ScoringSettings } from '#lib/core/live-score.ts';

	/** Every notes lane style from the approved mockups stays a choice (Trevor, 2026-12-03). */
	const LANE_STYLE_NAMES: [DisplaySettings['laneStyle'], string][] = [
		['bars', 'Scrolling bars'],
		['phrase', 'One line at a time'],
		['words', 'Words on the melody'],
		['ribbon', "The singer's real line"],
		['meter', 'Lyrics first, small meter']
	];
	const STRICTNESS_CHOICES: [Strictness, string, string][] = [
		['party', 'Party', 'within a semitone'],
		['normal', 'Normal', 'within half a semitone'],
		['strict', 'Strict', 'within a quarter']
	];
	/** The parts of the score beside pitch, each of which the host can leave out. */
	const SCORE_PARTS: ['timing' | 'steadiness' | 'bonus', string, string][] = [
		['timing', 'Timing', 'Coming in on time'],
		['steadiness', 'Steadiness', 'Holding long notes steady'],
		['bonus', 'Bonus points', 'Vibrato and long notes held']
	];

	let room = $state<RoomConnection | null>(null);
	let key = $state('');
	let missingKey = $state(false);
	/** Inside the desktop app the stage has its own window already. */
	let inApp = $state(false);
	let showJoin = $state(false);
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
	});
	onDestroy(() => room?.close());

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
	// The host screen has no song search, so the extra button shows the join code for guests.
	onMount(() =>
		pad.layer({
			handlers: {
				extra: () => (showJoin = !showJoin),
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
					{ action: 'extra', label: m.pad_hint_join_code() },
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

	const MIX: { key: keyof MixSettings; label: string; min: number; max: number }[] = [
		{ key: 'vocals', label: 'Original vocals', min: 0, max: 100 },
		{ key: 'drums', label: 'Drums', min: 0, max: 100 },
		{ key: 'bass', label: 'Bass', min: 0, max: 100 },
		{ key: 'other', label: 'Other instruments', min: 0, max: 100 },
		{ key: 'mic1', label: 'Mic 1 volume', min: 0, max: 100 },
		{ key: 'mic2', label: 'Mic 2 volume', min: 0, max: 100 },
		{ key: 'key', label: 'Key', min: -6, max: 6 }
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
	const LENGTHS: [string, SongLength][] = [
		['Full', 'full'],
		['Shorter', 'shorter'],
		...LENGTH_CAPS.map((cap): [string, SongLength] => [`Up to ${formatDuration(cap)}`, cap])
	];
	const lengthKey = (length: SongLength) => String(length);
	const lengthFrom = (key: string): SongLength => (key === 'full' || key === 'shorter' ? key : Number(key));
	const CHOICES: [TrimChoice, string][] = [
		['off', 'Off'],
		['button', 'Show button'],
		['auto', 'Automatic']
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
		return value === 0 ? 'Off' : `${value}%`;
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
			const body = (await response.json()) as { error?: string };
			if (!response.ok) remoteError = body.error ?? 'That did not work.';
		} catch {
			remoteError = 'Could not reach the room server.';
		} finally {
			remoteBusy = false;
		}
	}
</script>

<svelte:head><title>Songbird host</title></svelte:head>

{#if missingKey}
	<main class="locked">
		<h1>Host screen</h1>
		<p>Open this screen from the Songbird app on the host's computer.</p>
	</main>
{:else}
	<div class="page">
		<div class="wrap">
			<header>
				<div class="title">
					<span class="brand"><Logo size={26} /></span>
					{#if live}<span class="pill strong">ROOM {live.code}</span>{/if}
					<span class="pill">{room?.connected ? `${room.listeners} ${room.listeners === 1 ? 'phone' : 'phones'} connected` : 'Connecting…'}</span>
				</div>
				<div class="actions">
					<button class="btn ghost" onclick={() => (helpTopic = 'youtube')}><CircleHelp size={18} aria-hidden="true" />Help</button>
					{#if !inApp}<a class="btn ghost" href="/stage#key={key}" target="_blank">Open stage</a>{/if}
					<button class="btn ghost" onclick={() => (showJoin = !showJoin)} aria-expanded={showJoin}>
						{showJoin ? 'Hide join code' : 'Show join code'}
					</button>
				</div>
			</header>

			{#if showJoin && live}
				<section class="card joincard" aria-label="Join code">
					<Qr text={joinUrl} size={140} label="QR code to join room {live.code}" />
					<div>
						<strong>Scan to sing</strong>
						<p>or open <span class="addr">{joinUrl}</span></p>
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
									{paused ? 'Paused' : 'Now singing'} · {formatDuration(room?.elapsed ?? 0)} of {formatDuration(room?.playLength ?? entry.song.duration)}
								</span>
								<strong>{entry.song.title}</strong>
								<span class="sub">{entry.song.artist} · {singerNames(entry)}</span>
								<PrepStatus prep={room?.prep[entry.song.id]} hostKey={key} />
							</div>
							<div class="controls">
								<button class="btn" onclick={() => room?.send({ type: paused ? 'resume' : 'pause' })}>{paused ? 'Resume' : 'Pause'}</button>
								<button class="btn" onclick={() => room?.send({ type: 'restart' })}>Restart</button>
								<button class="btn skip" disabled={!offer} onclick={() => room?.send({ type: 'skip' })}>
									{#if offer?.kind === 'break'}<FastForward size={18} aria-hidden="true" />{:else}<SkipForward size={18} aria-hidden="true" />{/if}
									{offer ? `Skip ${offer.kind} (${Math.round(offer.seconds)} s)` : 'Skip intro'}
								</button>
								<button class="btn" aria-expanded={endChoices} onclick={() => (endChoices = !endChoices)}>
									<Square size={16} aria-hidden="true" />End early
								</button>
								<button class="btn primary" onclick={() => room?.send({ type: 'next' })}>
									{live.queue.length ? 'Next singer' : 'End song'}
								</button>
							</div>
							{#if endChoices}
								<div class="endrow">
									<span>End early:</span>
									<button class="btn" onclick={() => { room?.send({ type: 'endEarly', mode: 'after-line' }); endChoices = false; }}>End after this line</button>
									<button class="btn" onclick={() => { room?.send({ type: 'endEarly', mode: 'now' }); endChoices = false; }}>Fade out now</button>
									<span class="note">Only notes sung so far are scored.</span>
								</div>
							{/if}
						{:else}
							<div class="np">
								<span class="eyebrow">Nobody singing</span>
								<strong>{live?.queue.length ? `${live.queue[0].singer} is up next` : 'The queue is empty'}</strong>
								<span class="sub">{live?.queue.length ? 'Start when they are ready.' : 'Guests add songs from their phones.'}</span>
							</div>
							<div class="controls">
								<button class="btn primary" disabled={!live?.queue.length} onclick={() => room?.send({ type: 'next' })}>Start next song</button>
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
							/>
						</section>
					{/if}

					{#if room && live}<LaptopMics {room} mics={live.mics} />{/if}

					<section class="card queue" aria-labelledby="queue-title">
						<div class="qhead">
							<h2 id="queue-title">Queue</h2>
							<span>Fair rotation on · use the arrows to reorder</span>
						</div>
						{#if live}
							<ol>
								{#each live.queue as entry, index (entry.id)}
									<li data-pad-entry={entry.id} class:held={heldEntry === entry.id}>
										<GripVertical size={20} color="var(--faint)" aria-hidden="true" />
										<span class="n">{index + 1}</span>
										<SongArt song={entry.song} size={40} radius={8} />
										<div class="qtext">
											<strong>{entry.song.title}</strong>
											<span>{entry.song.artist} · {singerNames(entry)}{entry.round > 0 ? `, song ${entry.round + 1}` : ''}</span>
											<PrepStatus prep={room?.prep[entry.song.id]} hostKey={key} />
										</div>
										<button
											class="btn ghost"
											aria-label="Change who sings {entry.song.title}"
											aria-expanded={editing === entry.id}
											onclick={() => (editing = editing === entry.id ? null : entry.id)}
										>Singers</button>
										<label class="length">
											<span class="visually-hidden">Length of {entry.song.title}</span>
											<select
												value={lengthKey(entry.length ?? live.trim.length)}
												onchange={(event) => room?.send({ type: 'setLength', entryId: entry.id, length: lengthFrom(event.currentTarget.value) })}
											>
												{#each LENGTHS as [label, value] (label)}<option value={lengthKey(value)}>{label}</option>{/each}
											</select>
										</label>
										<span class="wait">{formatWait(secondsUntil(live, entry.id, room?.now) ?? 0)}</span>
										<button
											class="btn ghost icon"
											aria-label="Move {entry.song.title} up"
											disabled={index === 0}
											onclick={() => room?.send({ type: 'move', entryId: entry.id, toIndex: index - 1 })}
										>
											<ChevronUp size={18} aria-hidden="true" />
										</button>
										<button
											class="btn ghost icon remove"
											aria-label="Remove {entry.song.title}"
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
									<li class="empty">No songs yet. Show the join code so guests can add some.</li>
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
						<h2 id="mix-title">Mix</h2>
						<p class="note">Levels are saved now and take effect once song audio is playing.</p>
						{#if live}
							{#each MIX as item (item.key)}
								<label>
									<span>{item.label}</span>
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

					<section class="card mics" aria-labelledby="mics-title">
						<h2 id="mics-title">Who sings into what</h2>
						<p class="note">Pitch is worked out on the phone or this laptop; no sound is sent anywhere.</p>
						<ul class="microws">
							{#each micRows as row (row.name)}
								<li>
									<span class="dot" style:background={row.color} aria-hidden="true"></span>
									<strong>{row.name}</strong>
									<span class="micdesc">{row.mic ? `${micTitle(row.mic)}${row.mic.delay !== null ? ` · ${delayText(row.mic).toLowerCase()}` : ''}` : 'No mic'}</span>
									<span class="micstatus" style:color={row.status.color}>{row.status.text}</span>
								</li>
							{:else}
								<li class="empty">Nobody is on a mic yet. Start a song and its singers get the mics.</li>
							{/each}
						</ul>
					</section>

					<section class="card trim" aria-labelledby="trim-title">
						<h2 id="trim-title"><Scissors size={20} aria-hidden="true" />Intros, breaks and length</h2>
						{#if live}
							{@const trim = live.trim}
							<div class="setting">
								<span>Long intros (over {trim.longGap} s)</span>
								<div class="group" role="group" aria-label="Long intros">
									{#each CHOICES as [value, label] (value)}
										<button class="btn ghost" class:selected={trim.intro === value} aria-pressed={trim.intro === value} onclick={() => setTrim({ intro: value })}>{label}</button>
									{/each}
								</div>
							</div>
							<div class="setting">
								<span>Long breaks (over {trim.longGap} s)</span>
								<div class="group" role="group" aria-label="Long breaks">
									{#each CHOICES as [value, label] (value)}
										<button class="btn ghost" class:selected={trim.breaks === value} aria-pressed={trim.breaks === value} onclick={() => setTrim({ breaks: value })}>{label}</button>
									{/each}
								</div>
							</div>
							<label class="field">
								<span>Song length for new songs</span>
								<select value={lengthKey(trim.length)} onchange={(event) => setTrim({ length: lengthFrom(event.currentTarget.value) })}>
									{#each LENGTHS as [label, value] (label)}<option value={lengthKey(value)}>{label}</option>{/each}
								</select>
							</label>
							<div class="setting">
								<span>Count-in before lines</span>
								<div class="group" role="group" aria-label="Count-in">
									{#each [['off', 'Off'], ['dots', 'Dots'], ['numbers', '3-2-1']] as const as [value, label] (value)}
										<button class="btn ghost" class:selected={trim.countIn === value} aria-pressed={trim.countIn === value} onclick={() => setTrim({ countIn: value })}>{label}</button>
									{/each}
								</div>
							</div>
							<div class="setting">
								<span>Crossfade at each cut</span>
								<div class="group" role="group" aria-label="Crossfade at each cut">
									{#each [['beat', 'One beat'], [1, '1 s'], ['off', 'Off']] as const as [value, label] (label)}
										<button class="btn ghost" class:selected={trim.crossfade === value} aria-pressed={trim.crossfade === value} onclick={() => setTrim({ crossfade: value })}>{label}</button>
									{/each}
								</div>
							</div>
							<label class="field">
								<span>Music kept before singing</span>
								<select value={String(trim.leadInBars)} onchange={(event) => setTrim({ leadInBars: Number(event.currentTarget.value) })}>
									{#each [0, 1, 2, 4, 8] as bars (bars)}<option value={String(bars)}>{bars === 1 ? '1 bar' : `${bars} bars`}</option>{/each}
								</select>
							</label>
							<label class="field">
								<span>Fade-out length</span>
								<select value={String(trim.fadeOut)} onchange={(event) => setTrim({ fadeOut: Number(event.currentTarget.value) })}>
									{#each [0, 1, 2, 4] as seconds (seconds)}<option value={String(seconds)}>{seconds === 0 ? 'Stop at once' : `${seconds} s`}</option>{/each}
								</select>
							</label>
							<label class="check"><input type="checkbox" checked={trim.outroFade} onchange={(event) => setTrim({ outroFade: event.currentTarget.checked })} />Fade out long endings after the last line</label>
							<label class="check"><input type="checkbox" checked={trim.snapToBars} onchange={(event) => setTrim({ snapToBars: event.currentTarget.checked })} />Land cuts on bar lines</label>
							<label class="check"><input type="checkbox" checked={trim.phoneSkips} onchange={(event) => setTrim({ phoneSkips: event.currentTarget.checked })} />Singers can skip intros and breaks from their phone</label>
							<p class="note">Changes apply from the next song. Cuts keep music before singing so the count-in has a beat under it.</p>
						{/if}
					</section>

					<section class="card display" aria-labelledby="display-title">
						<h2 id="display-title">TV display</h2>
						{#if live}
							<label class="check"><input type="checkbox" checked={live.display.notesLane} disabled={!live.scoring.tune} onchange={(event) => setDisplay({ notesLane: event.currentTarget.checked })} /> Show the notes lane</label>
							{#if !live.scoring.tune}
								<span class="note">Needs "Find each song's tune" in Pitch and scoring.</span>
							{:else if live.display.notesLane}
								<label class="field">
									<span>Notes lane style</span>
									<select value={live.display.laneStyle} onchange={(event) => setDisplay({ laneStyle: event.currentTarget.value as DisplaySettings['laneStyle'] })}>
										{#each LANE_STYLE_NAMES as [value, label] (value)}<option {value}>{label}</option>{/each}
									</select>
								</label>
							{/if}
							<span class="note">Lyrics, colours and the background are in Stage look and Lyrics and reading.</span>
						{/if}
					</section>

					{#if live}<StageLookPanel {room} {live} hostKey={key} />{/if}
					{#if live}<GuestPhotosPanel {room} {live} hostKey={key} />{/if}
					{#if live}<ReadingPanel {room} {live} />{/if}

					<section class="card scoring" aria-labelledby="scoring-title">
						<h2 id="scoring-title">Pitch and scoring</h2>
						{#if live}
							<label class="check">
								<input type="checkbox" checked={live.scoring.tune} onchange={(event) => setScoring({ tune: event.currentTarget.checked })} />
								<span>Find each song's tune <span class="note">Reads the notes from the singer's voice in the song. The notes lane and scoring need it.</span></span>
							</label>
							<label class="check">
								<input type="checkbox" checked={live.scoring.enabled} disabled={!live.scoring.tune} onchange={(event) => setScoring({ enabled: event.currentTarget.checked })} />
								<span>Score songs <span class="note">Listen to the mics and show a score on the TV after each song</span></span>
							</label>
							{#if scoringOn(live.scoring)}
								<label class="check">
									<input type="checkbox" checked={live.scoring.phoneMics} onchange={(event) => setScoring({ phoneMics: event.currentTarget.checked })} />
									<span>Let phones be mics <span class="note">Guests can sing into their phone. Pitch is found on the phone.</span></span>
								</label>
								<div class="group" role="group" aria-label="How strict">
									{#each STRICTNESS_CHOICES as [value, label, hint] (value)}
										<button
											class="btn ghost stacked"
											class:selected={live.scoring.strictness === value}
											aria-pressed={live.scoring.strictness === value}
											onclick={() => setScoring({ strictness: value })}>{label}<span class="note">{hint}</span></button
										>
									{/each}
								</div>
								<label class="check">
									<input type="checkbox" checked={live.scoring.octaveFree} onchange={(event) => setScoring({ octaveFree: event.currentTarget.checked })} />
									<span>Count singing an octave off <span class="note">So anyone can sing any song</span></span>
								</label>
								<span class="note">Parts of the score beside pitch:</span>
								{#each SCORE_PARTS as [part, label, hint] (part)}
									<label class="check">
										<input type="checkbox" checked={live.scoring[part]} onchange={(event) => setScoring({ [part]: event.currentTarget.checked })} />
										<span>{label} <span class="note">{hint}</span></span>
									</label>
								{/each}
							{/if}
							<span class="note">Pitch is worked out on each phone or this computer. No sound is sent anywhere. Changes apply from the next song.</span>
						{/if}
					</section>

					{#if live}<FactsPanel {room} {live} hostKey={key} />{/if}

					<ControllerPanel />

					<section class="card guests" aria-labelledby="guests-title">
						<h2 id="guests-title">Guests joining</h2>
						{#if live}
							<p class="note">On this Wi-Fi: <span class="addr">{live.join.local ?? 'no network found'}</span></p>
							<label class="check">
								<input type="checkbox" checked={!!live.join.remote} disabled={remoteBusy} onchange={(event) => setRemote(event.currentTarget.checked)} />
								Let guests join from anywhere
							</label>
							{#if remoteBusy}<span class="note" role="status">Starting…</span>{/if}
							{#if live.join.remote}<p class="note">From anywhere: <span class="addr">{live.join.remote}</span></p>{/if}
							{#if remoteError}<p class="error" role="alert">{remoteError}</p>{/if}
						{/if}
					</section>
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

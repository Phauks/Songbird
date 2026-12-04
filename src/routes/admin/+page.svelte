<script lang="ts">
	// Host view, built from the approved Admin mockup (2026-12-03). Each card is its own part in
	// src/lib/ui; this page lays them out and holds what several cards share. Cards sit in six places
	// picked from a side menu (approved side-menu mockup, option A, Trevor 2026-12-04); which card goes
	// where is src/lib/core/host/places.ts.
	import { onDestroy, onMount } from 'svelte';
	import { singersOf, type QueueEntry } from '#lib/core/room/queue.ts';
	import { hostKey, RoomConnection } from '#lib/client/room.svelte.ts';
	import Qr from '#lib/ui/Qr.svelte';
	import { livePitch, SLOT_COLORS } from '#lib/ui/mics.ts';
	import NowPlayingPanel from '#lib/ui/NowPlayingPanel.svelte';
	import QueuePanel from '#lib/ui/QueuePanel.svelte';
	import MixPanel from '#lib/ui/MixPanel.svelte';
	import MicsPanel from '#lib/ui/MicsPanel.svelte';
	import TrimPanel from '#lib/ui/TrimPanel.svelte';
	import DisplayPanel from '#lib/ui/DisplayPanel.svelte';
	import ScoringPanel from '#lib/ui/ScoringPanel.svelte';
	import PartyGamesPanel from '#lib/ui/PartyGamesPanel.svelte';
	import GuestsPanel from '#lib/ui/GuestsPanel.svelte';
	import FactsPanel from '#lib/ui/FactsPanel.svelte';
	import SoundPanel from '#lib/ui/SoundPanel.svelte';
	import KeyTempoPanel from '#lib/ui/KeyTempoPanel.svelte';
	import AudioProcessingPanel from '#lib/ui/AudioProcessingPanel.svelte';
	import StoragePanel from '#lib/ui/StoragePanel.svelte';
	import RentedGpuPanel from '#lib/ui/RentedGpuPanel.svelte';
	import StageLookPanel from '#lib/ui/StageLookPanel.svelte';
	import GuestPhotosPanel from '#lib/ui/GuestPhotosPanel.svelte';
	import ReadingPanel from '#lib/ui/ReadingPanel.svelte';
	import LanguagesPanel from '#lib/ui/LanguagesPanel.svelte';
	import LaptopMics from '#lib/ui/LaptopMics.svelte';
	import WhoSings from '#lib/ui/WhoSings.svelte';
	import PartsEditor from '#lib/ui/PartsEditor.svelte';
	import { SongPartsFetch } from '#lib/client/song-parts.svelte.ts';
	import { castFor, partsFor } from '#lib/core/lyrics/parts.ts';
	import { m } from '#lib/paraglide/messages.js';
	import ProblemsBanner from '#lib/ui/ProblemsBanner.svelte';
	import ProblemsPanel from '#lib/ui/ProblemsPanel.svelte';
	import HelpView from '#lib/ui/HelpView.svelte';
	import ReportSheet from '#lib/ui/ReportSheet.svelte';
	import { wordsFor } from '#lib/client/problem-words.ts';
	import InstallNote from '#lib/ui/InstallNote.svelte';
	import { describe as describeProblem, needsHost, type HelpTopicId, type Problem } from '#lib/core/errors/problems.ts';
	import LibraryPanel from '#lib/ui/LibraryPanel.svelte';
	import ControllerPanel from '#lib/ui/ControllerPanel.svelte';
	import HostSearch from '#lib/ui/HostSearch.svelte';
	import { pad } from '#lib/client/pad-nav.svelte.ts';
	import SuggestionsPanel from '#lib/ui/SuggestionsPanel.svelte';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import UpdatesPanel from '#lib/ui/UpdatesPanel.svelte';
	import { AppUpdates, TauriAppUpdater } from '#lib/client/app-updates.svelte.ts';
	import { headerShowsUpdate } from '#lib/core/updates/updates.ts';
	import { Download, ExternalLink, Search } from '#lib/ui/icons.ts';
	import HostMenu from '#lib/ui/HostMenu.svelte';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { placeName, placeNote } from '#lib/ui/host-settings.ts';
	import { shownRoomCode } from '#lib/client/words.ts';

	let room = $state<RoomConnection | null>(null);
	let key = $state('');
	let missingKey = $state(false);
	/** Inside the desktop app the stage has its own window already. */
	let inApp = $state(false);
	let showJoin = $state(false);
	/** The "Add a song" card (host search mockup, 2026-12-03), in Songs. */
	let hostSearch = $state<{ startTyping: () => void } | null>(null);
	/** Opens Songs and puts the cursor (or the controller keyboard) in the song search. */
	function findSong() {
		hostPlace.go('songs');
		setTimeout(() => hostSearch?.startTyping(), 0);
	}
	const place = $derived(hostPlace.current);
	/** The Help page (approved mockup, 2026-12-03), open on a topic; null when closed. */
	let helpTopic = $state<HelpTopicId | null>(null);
	/** The problem "Report this crash" was pressed on, while its report panel is open. */
	let reportingCrash = $state<Problem | null>(null);
	const problems = $derived(room?.problems ?? []);
	function songTitle(songId: string): string | null {
		const entries = [live?.nowPlaying, ...(live?.queue ?? [])];
		return entries.find((entry) => entry?.song.id === songId)?.song.title ?? null;
	}

	onMount(() => {
		inApp = '__TAURI_INTERNALS__' in window;
		hostPlace.load();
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
		hostPlace.reveal('updates');
	}

	const live = $derived(room?.state ?? null);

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
					const playback = live?.playback;
					if (playback) room?.send({ type: playback.pausedAt !== null ? 'resume' : 'pause' });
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
	const joinUrl = $derived(live?.join.url ?? '');

	function saveSingers(entry: QueueEntry, singer: string, partners: string[]) {
		room?.send({ type: 'setSingers', entryId: entry.id, singer, partners });
	}

	/** The latest pitch heard on a mic during the current song; undefined when it is not being scored. */
	function pitchOf(micId: string): number | null | undefined {
		return livePitch(room?.live, live?.nowPlaying?.id, micId);
	}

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

	/** Everyone who has sung or queued tonight, for the mic menus. */
	const knownSingers = $derived.by(() => {
		if (!live) return [];
		const entries = [...(live.nowPlaying ? [live.nowPlaying] : []), ...live.queue, ...live.history];
		const names = new Map<string, string>();
		for (const entry of entries) for (const name of singersOf(entry)) names.set(name.toLowerCase(), name);
		for (const mic of live.mics) if (mic.singer) names.set(mic.singer.toLowerCase(), mic.singer);
		return [...names.values()];
	});
</script>

<svelte:head><title>{m.admin_page_title()}</title></svelte:head>

{#if missingKey}
	<main class="locked">
		<h1>{m.admin_locked_title()}</h1>
		<p>{m.admin_locked_note()}</p>
	</main>
{:else}
	<div class="page" class:withhelp={!!helpTopic}>
		<HostMenu
			{place}
			onplace={(next) => hostPlace.go(next)}
			code={live ? shownRoomCode(live.join) : null}
			joinOpen={showJoin}
			ontogglejoin={() => (showJoin = !showJoin)}
			alerts={needsHost(problems).length}
			onhelp={() => (helpTopic = 'youtube')}
			onfind={(card) => hostPlace.reveal(card)}
		>
			{#snippet stage()}
				{#if !inApp}<a class="stagelink" href="/stage#key={key}" target="_blank"><ExternalLink size={22} aria-hidden="true" />{m.admin_open_stage()}</a>{/if}
			{/snippet}
		</HostMenu>

		<main class="content">
			<div class="wrap">
				<header>
					<div>
						<h1>{placeName(place)}</h1>
						<p class="lead">{placeNote(place)}</p>
					</div>
					<div class="actions">
						{#if showUpdate}
							<button class="btn update" onclick={goToUpdates}><Download size={18} aria-hidden="true" />{m.updates_header_ready()}</button>
						{/if}
						<span class="pill">{room?.connected ? m.admin_phones_connected({ count: room.listeners }) : m.admin_connecting()}</span>
					</div>
				</header>

				{#if showJoin && live}
					<section class="card joincard" aria-label={m.admin_join_code()}>
						{#if joinUrl}
							<Qr text={joinUrl} size={140} label={m.admin_qr_label({ code: shownRoomCode(live.join) })} />
							<div>
								<strong>{m.admin_scan_to_sing()}</strong>
								<p><ParaglideMessage message={m.admin_or_open} inputs={{ address: joinUrl }}>{#snippet addr({ children })}<span class="addr">{@render children?.()}</span>{/snippet}</ParaglideMessage></p>
								<InstallNote join={live.join} />
							</div>
						{:else}
							<p role="status">{m.admin_relay_connecting()}</p>
						{/if}
					</section>
				{/if}

				<ProblemsBanner {problems} {songTitle} />

				<!-- Every place stays on the page and is only hidden, so mics keep listening and cards keep what was typed when the host moves between places. -->
				<div class="view columns" hidden={place !== 'tonight'}>
					<div class="main">
						<div class="slot" data-card="nowPlaying" tabindex="-1"><NowPlayingPanel {room} {live} hostKey={key} /></div>

						{#if live?.nowPlaying}
							{@const entry = live.nowPlaying}
							<section class="card slot" data-card="whoSings" tabindex="-1">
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
								<section class="card slot" data-card="parts" tabindex="-1">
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

						<div class="slot" data-card="queue" tabindex="-1">
							<QueuePanel {room} {live} hostKey={key} {problems} {knownSingers} held={heldEntry} onhelp={(topic) => (helpTopic = topic)} />
						</div>
						<!-- Song search lives in Songs; this opens it (approved side-menu mockup, 2026-12-04). -->
						<button class="btn addsong" onclick={findSong}><Search size={18} aria-hidden="true" />{m.host_search_title()}</button>
					</div>

					<div class="side">
						<div class="slot" data-card="problems" tabindex="-1">
							<ProblemsPanel {problems} hostKey={key} onhelp={(topic) => (helpTopic = topic)} onreport={(problem) => (reportingCrash = problem)} />
						</div>
						<div class="slot" data-card="mix" tabindex="-1"><MixPanel {room} {live} /></div>
						<div class="slot" data-card="singerDevices" tabindex="-1"><MicsPanel {room} {live} /></div>
						{#if live}<div class="slot" data-card="guestPhotos" tabindex="-1"><GuestPhotosPanel {room} {live} hostKey={key} /></div>{/if}
					</div>
				</div>

				<div class="view cards" hidden={place !== 'songs'}>
					<div class="slot" data-card="addSong" tabindex="-1"><HostSearch bind:this={hostSearch} {room} known={knownSingers} /></div>
					<div class="slot" data-card="library" tabindex="-1">
						<LibraryPanel
							library={room?.library ?? null}
							prep={room?.prep ?? {}}
							now={room?.now ?? Date.now()}
							send={(message) => room?.send(message)}
							onqueue={(song, singer) => room?.send({ type: 'enqueue', song, singer })}
						/>
					</div>
					<div class="slot" data-card="suggestions" tabindex="-1"><SuggestionsPanel {room} /></div>
				</div>

				<div class="view cards" hidden={place !== 'sound'}>
					{#if live}<div class="slot" data-card="even" tabindex="-1"><SoundPanel {room} {live} /></div>{/if}
					{#if live}<div class="slot" data-card="keyTempo" tabindex="-1"><KeyTempoPanel {room} {live} /></div>{/if}
					<div class="slot" data-card="trims" tabindex="-1"><TrimPanel {room} {live} /></div>
					{#if key}<div class="slot" data-card="audioProcessing" tabindex="-1"><AudioProcessingPanel hostKey={key} /></div>{/if}
					{#if room && live}<div class="slot" data-card="computerMics" tabindex="-1"><LaptopMics {room} mics={live.mics} /></div>{/if}
				</div>

				<div class="view cards" hidden={place !== 'tv'}>
					<div class="slot" data-card="tvDisplay" tabindex="-1"><DisplayPanel {room} {live} /></div>
					{#if live}<div class="slot" data-card="stageLook" tabindex="-1"><StageLookPanel {room} {live} hostKey={key} /></div>{/if}
					{#if live}<div class="slot" data-card="reading" tabindex="-1"><ReadingPanel {room} {live} /></div>{/if}
					{#if live}<div class="slot" data-card="facts" tabindex="-1"><FactsPanel {room} {live} hostKey={key} /></div>{/if}
				</div>

				<div class="view cards" hidden={place !== 'games'}>
					<div class="slot" data-card="scoring" tabindex="-1"><ScoringPanel {room} {live} /></div>
					{#if live}<div class="slot" data-card="partyGames" tabindex="-1"><PartyGamesPanel {room} {live} /></div>{/if}
				</div>

				<div class="view cards" hidden={place !== 'setup'}>
					{#if key}<div class="slot" data-card="rentedGpu" tabindex="-1"><RentedGpuPanel hostKey={key} /></div>{/if}
					{#if key}<div class="slot" data-card="storage" tabindex="-1"><StoragePanel hostKey={key} /></div>{/if}
					<div class="slot" data-card="guestsJoining" tabindex="-1">
						<GuestsPanel {live} {problems} hostKey={key} onhelp={(topic) => (helpTopic = topic)} />
					</div>
					{#if live}<div class="slot" data-card="languages" tabindex="-1"><LanguagesPanel {room} {live} /></div>{/if}
					<div class="slot" data-card="controller" tabindex="-1"><ControllerPanel /></div>
					{#if updates}<div class="slot" data-card="updates" tabindex="-1"><UpdatesPanel {updates} songOnStage={!!live?.nowPlaying} /></div>{/if}
				</div>
			</div>
		</main>
		{#if room?.error}<p class="toast" role="status">{room.error}</p>{/if}
		{#if reportingCrash}
			<ReportSheet
				hostKey={key}
				kind="crash"
				problemCode={reportingCrash.code}
				title={wordsFor(reportingCrash, 'admin')?.title ?? ''}
				onclose={() => (reportingCrash = null)}
			/>
		{/if}
		{#if helpTopic}
			<HelpView
				hostKey={key}
				bind:topic={helpTopic}
				failedSongs={problems.filter((item) => item.songId && describeProblem(item.code).retry !== 'none').length}
				onclose={() => (helpTopic = null)}
				ontestmics={() => {
					helpTopic = null;
					hostPlace.reveal('computerMics');
				}}
			/>
		{/if}
	</div>
{/if}

<style>
	.page {
		min-height: 100vh;
		display: flex;
	}
	.content {
		flex: 1;
		min-width: 0;
		padding: 1.5rem 2rem;
	}
	/* Help opens on the right; wide screens make room for it so no card is hidden under it. */
	@media (min-width: 1200px) {
		.page.withhelp .content {
			padding-right: calc(var(--help-width) + 2rem);
		}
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
		align-items: flex-end;
		justify-content: space-between;
		gap: 0.75rem;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 2rem;
	}
	.lead {
		margin: 0.25rem 0 0;
		color: var(--muted);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}
	.btn.update {
		border-color: var(--accent);
		background: var(--accent-soft);
	}
	.pill {
		padding: 0.3rem 0.75rem;
		border-radius: var(--radius-pill);
		border: 1px solid var(--border);
		color: var(--muted);
	}
	.stagelink {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 48px;
		padding: 0 14px;
		border-radius: var(--radius);
		color: var(--muted);
		text-decoration: none;
	}
	.stagelink:hover {
		background: var(--surface-2);
	}
	.joincard {
		display: flex;
		align-items: center;
		gap: 1.25rem;
	}
	.joincard strong {
		font-family: var(--font-display);
		font-size: var(--text-title);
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
	.addsong {
		align-self: flex-start;
	}
	.view[hidden] {
		display: none;
	}
	.slot {
		outline: none;
		scroll-margin-top: 1rem;
	}
	.slot:empty {
		display: none;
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
	/* Cards flow down two columns on wide screens, one on narrow ones. */
	.cards {
		columns: 2 420px;
		column-gap: 1.25rem;
	}
	.cards > .slot {
		break-inside: avoid;
		margin-bottom: 1.25rem;
	}
	.toast {
		position: fixed;
		right: 1.5rem;
		bottom: 1.5rem;
		margin: 0;
		padding: 10px 16px;
		border-radius: var(--radius-pill);
		background: var(--surface-3);
		border: 1px solid var(--border-strong);
	}
	@media (max-width: 899px) {
		.page {
			flex-direction: column;
		}
		.content {
			padding: 1rem 1rem 6rem;
		}
		h1 {
			font-size: 1.6rem;
		}
		.toast {
			bottom: 5.5rem;
		}
	}
</style>

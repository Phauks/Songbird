<script lang="ts">
	import { followNewBuilds } from '#lib/client/new-builds.svelte.ts';
	import { songPlaying } from '#lib/core/updates/reload.ts';
	// Host view, built from the approved Admin mockup (2026-12-03). Each card is its own part in
	// src/lib/ui; this page lays them out and holds what several cards share. Cards sit in six places
	// picked from a side menu (approved side-menu mockup, option A, Trevor 2026-12-04); which card goes
	// where is src/lib/core/host/places.ts. The song search and the room (code, join link, QR and guests)
	// sit in the top bar of every place (approved top search and room menu mockups, Trevor 2026-12-04).
	import { onDestroy, onMount } from 'svelte';
	import { singersOf, type QueueEntry } from '#lib/core/room/queue.ts';
	import { hostKey, leaveRoom, RoomConnection } from '#lib/client/room.svelte.ts';
	import { livePitch, SLOT_COLORS } from '#lib/ui/mics.ts';
	import NowPlayingPanel from '#lib/ui/NowPlayingPanel.svelte';
	import QueuePanel from '#lib/ui/QueuePanel.svelte';
	import MixPanel from '#lib/ui/MixPanel.svelte';
	import MicsPanel from '#lib/ui/MicsPanel.svelte';
	import TrimPanel from '#lib/ui/TrimPanel.svelte';
	import SoundSettingsPanel from '#lib/ui/SoundSettingsPanel.svelte';
	import MicSettingsPanel from '#lib/ui/MicSettingsPanel.svelte';
	import QueueSettings from '#lib/ui/QueueSettings.svelte';
	import DisplayPanel from '#lib/ui/DisplayPanel.svelte';
	import OpenSoundstage from '#lib/ui/OpenSoundstage.svelte';
	import ScoringPanel from '#lib/ui/ScoringPanel.svelte';
	import PartyGamesPanel from '#lib/ui/PartyGamesPanel.svelte';
	import FactsPanel from '#lib/ui/FactsPanel.svelte';
	import AudioProcessingPanel from '#lib/ui/AudioProcessingPanel.svelte';
	import RentedGpuPanel from '#lib/ui/RentedGpuPanel.svelte';
	import StageLookPanel from '#lib/ui/StageLookPanel.svelte';
	import GuestPhotosPanel from '#lib/ui/GuestPhotosPanel.svelte';
	import ReadingPanel from '#lib/ui/ReadingPanel.svelte';
	import LanguagesPanel from '#lib/ui/LanguagesPanel.svelte';
	import WhoSings from '#lib/ui/WhoSings.svelte';
	import PartsEditor from '#lib/ui/PartsEditor.svelte';
	import { SongPartsFetch } from '#lib/client/song-parts.svelte.ts';
	import { castFor, partsFor } from '#lib/core/lyrics/parts.ts';
	import { m } from '#lib/paraglide/messages.js';
	import HelpView from '#lib/ui/HelpView.svelte';
	import ReportSheet from '#lib/ui/ReportSheet.svelte';
	import { wordsFor } from '#lib/client/problem-words.ts';
	import { describe as describeProblem, needsHost, type HelpTopicId, type Problem } from '#lib/core/errors/problems.ts';
	import LibraryPanel from '#lib/ui/LibraryPanel.svelte';
	import { songKey } from '#lib/core/songs/library.ts';
	import HostTopBar from '#lib/ui/HostTopBar.svelte';
	import SettingsPlace, { type SettingsSection } from '#lib/ui/SettingsPlace.svelte';
	import BrowsePage from '#lib/ui/BrowsePage.svelte';
	import ChartList from '#lib/ui/ChartList.svelte';
	import { browsing } from '#lib/client/browse.svelte.ts';
	import { hostActions } from '#lib/client/song-actions.ts';
	import SuggestionsPanel from '#lib/ui/SuggestionsPanel.svelte';
	import UpdatesPanel from '#lib/ui/UpdatesPanel.svelte';
	import { AppUpdates, TauriAppUpdater } from '#lib/client/app-updates.svelte.ts';
	import { headerShowsUpdate } from '#lib/core/updates/updates.ts';
	import { AudioWaveform, Cpu, Download, Globe, ListMusic, Mic, RefreshCw, Scissors, SlidersHorizontal, Sparkles } from '#lib/ui/icons.ts';
	import HostMenu from '#lib/ui/HostMenu.svelte';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { placeName } from '#lib/ui/host-settings.ts';

	let room = $state<RoomConnection | null>(null);
	// A new build after a deploy: reload by itself between songs (src/lib/core/updates/reload.ts).
	onMount(() => followNewBuilds(() => songPlaying(room?.state)));
	let key = $state('');
	let missingKey = $state(false);
	/** Inside the desktop app the stage has its own window already. */
	let inApp = $state(false);
	const place = $derived(hostPlace.current);
	/** What song rows on artist, album and song pages do here: + adds with no singer yet. */
	const browseActions = hostActions(() => room, (text) => browsing.say(text));
	/** The Help page (approved mockup, 2026-12-03), open on a topic; null when closed. */
	let helpTopic = $state<HelpTopicId | null>(null);
	/** The problem "Report this crash" was pressed on, while its report panel is open. */
	let reportingCrash = $state<Problem | null>(null);
	const problems = $derived(room?.problems ?? []);

	onMount(() => {
		inApp = '__TAURI_INTERNALS__' in window;
		hostPlace.load();
		key = hostKey();
		if (!key) {
			missingKey = true;
			void leaveRoom();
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
	// Not this room's host, or no room: off to the room-code page rather than a dead end.
	$effect(() => {
		if (room?.lost) void leaveRoom();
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
	/** The Settings sections, in the order of PLACE_CARDS.settings, each once it can work. */
	const sections = $derived.by(() => {
		const list: SettingsSection[] = [];
		// What the host sets once for the sound, mics and queue comes first; the app's own settings
		// follow under a line (approved "One place for settings" mockup, 2026-12-05).
		if (live) {
			list.push({ card: 'soundSettings', label: m.settings_sound(), note: m.settings_sound_note(), icon: SlidersHorizontal, tone: 'var(--rose)', body: soundSection });
			list.push({ card: 'computerMics', label: m.settings_mics(), note: m.settings_mics_note(), icon: Mic, tone: 'var(--violet)', body: micsSection });
			list.push({ card: 'trims', label: m.admin_trim_title(), note: m.settings_trims_note(), icon: Scissors, tone: 'var(--gold)', body: trimsSection });
			list.push({ card: 'queueSettings', label: m.admin_queue_title(), note: m.settings_queue_note(), icon: ListMusic, tone: 'var(--blue)', body: queueSection });
		}
		if (live) list.push({ card: 'languages', rule: true, label: m.admin_languages_title(), note: m.settings_languages_note(), icon: Globe, tone: 'var(--blue)', body: languagesSection });
		if (key) list.push({ card: 'rentedGpu', label: m.gpu_title(), note: m.settings_gpu_note(), icon: Cpu, tone: 'var(--pink)', body: gpuSection });
		if (key) list.push({ card: 'audioProcessing', label: m.audioproc_title(), note: m.settings_audio_note(), icon: AudioWaveform, tone: 'var(--good-text)', body: audioSection });
		list.push({ card: 'suggestions', label: m.admin_tab_suggestions(), note: m.settings_suggestions_note(), icon: Sparkles, tone: 'var(--gold)', body: suggestionsSection });
		if (updates) list.push({ card: 'updates', label: m.updates_title(), note: m.settings_updates_note(), icon: RefreshCw, tone: 'var(--violet)', body: updatesSection });
		return list;
	});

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
			alerts={needsHost(problems).length}
			onhelp={() => (helpTopic = 'youtube')}
		>
			{#snippet stage()}
				{#if !inApp}<OpenSoundstage stageUrl="/stage#key={key}" />{/if}
			{/snippet}
		</HostMenu>

		<main class="content">
			<HostTopBar
				{room}
				hostKey={key}
				onhelp={(topic) => (helpTopic = topic)}
				onreport={(problem) => (reportingCrash = problem)}
			/>
			<div class="wrap">
				<!-- No visible title: the side menu already shows the place (Trevor, 2026-12-04). -->
				<h1 class="visually-hidden">{placeName(place)}</h1>
				{#if showUpdate}
					<header>
						<button class="btn update" onclick={goToUpdates}><Download size={18} aria-hidden="true" />{m.updates_header_ready()}</button>
					</header>
				{/if}

				<!-- Artist, album and song pages open here, under the top bar; the places stay on the page, hidden. -->
				{#if browsing.current}
					<BrowsePage target={browsing.current} actions={browseActions} notice={browsing.notice} />
				{/if}

				<!-- Every place stays on the page and is only hidden, so mics keep listening and cards keep what was typed when the host moves between places. -->
				<div class="view columns" hidden={place !== 'tonight' || !!browsing.current}>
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
							<QueuePanel {room} {live} hostKey={key} {problems} {knownSingers} />
						</div>
					</div>

					<div class="side">
						<div class="slot" data-card="singerDevices" tabindex="-1"><MicsPanel {room} {live} /></div>
						{#if live}<div class="slot" data-card="guestPhotos" tabindex="-1"><GuestPhotosPanel {room} {live} hostKey={key} /></div>{/if}
					</div>
				</div>

				<div class="view cards" hidden={place !== 'songs' || !!browsing.current}>
					<div class="slot wide" data-card="charts" tabindex="-1"><ChartList actions={browseActions} card /></div>
					<!-- Liked songs and History are two cards (approved top search mockup, Trevor 2026-12-04). -->
					{#each ['likedSongs', 'history'] as const as card (card)}
						<div class="slot" data-card={card} tabindex="-1">
							<LibraryPanel
								show={card === 'likedSongs' ? 'liked' : 'history'}
								library={room?.library ?? null}
								prep={room?.prep ?? {}}
								now={room?.now ?? Date.now()}
								send={(message) => room?.send(message)}
								onqueue={(song, singer) => room?.send({ type: 'enqueue', song, singer })}
								queued={(song) => !!live?.queue.some((entry) => songKey(entry.song) === songKey(song))}
							/>
						</div>
					{/each}
				</div>

				<!-- Sound is the mixer (the song on stage is in the top bar); its settings are sections of Settings
				     (approved "One place for settings" mockup, 2026-12-05). -->
				<div class="view stack" hidden={place !== 'sound' || !!browsing.current}>
					<div class="slot" data-card="mix" tabindex="-1"><MixPanel {room} {live} /></div>
				</div>

				<div class="view cards" hidden={place !== 'tv' || !!browsing.current}>
					<div class="slot" data-card="tvDisplay" tabindex="-1"><DisplayPanel {room} {live} /></div>
					{#if live}<div class="slot" data-card="stageLook" tabindex="-1"><StageLookPanel {room} {live} hostKey={key} /></div>{/if}
					{#if live}<div class="slot" data-card="reading" tabindex="-1"><ReadingPanel {room} {live} /></div>{/if}
					{#if live}<div class="slot" data-card="facts" tabindex="-1"><FactsPanel {room} {live} hostKey={key} /></div>{/if}
				</div>

				<div class="view cards" hidden={place !== 'games' || !!browsing.current}>
					<div class="slot" data-card="scoring" tabindex="-1"><ScoringPanel {room} {live} /></div>
					{#if live}<div class="slot" data-card="partyGames" tabindex="-1"><PartyGamesPanel {room} {live} /></div>{/if}
				</div>
				<div class="view" hidden={place !== 'settings' || !!browsing.current}>
					<SettingsPlace {sections} />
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
				onopengpu={() => {
					helpTopic = null;
					hostPlace.reveal('rentedGpu');
				}}
			/>
		{/if}
	</div>
{/if}

{#snippet soundSection()}
	{#if live}<SoundSettingsPanel {room} {live} />{/if}
{/snippet}
{#snippet micsSection()}
	{#if live}<MicSettingsPanel {room} {live} />{/if}
{/snippet}
{#snippet trimsSection()}
	<TrimPanel {room} {live} />
{/snippet}
{#snippet queueSection()}
	{#if live}<QueueSettings {room} {live} />{/if}
{/snippet}
{#snippet languagesSection()}
	{#if live}<LanguagesPanel {room} {live} />{/if}
{/snippet}
{#snippet gpuSection()}
	<RentedGpuPanel hostKey={key} />
{/snippet}
{#snippet audioSection()}
	<AudioProcessingPanel hostKey={key} />
{/snippet}
{#snippet suggestionsSection()}
	<SuggestionsPanel {room} />
{/snippet}
{#snippet updatesSection()}
	{#if updates}<UpdatesPanel {updates} songOnStage={!!live?.nowPlaying} />{/if}
{/snippet}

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
	/* Help and Settings open on the right; wide screens make room so no card is hidden under them. */
	@media (min-width: 1200px) {
		.page.withhelp .content {
			padding-right: calc(var(--help-width) + 2rem);
		}
	}
	.wrap {
		max-width: 1280px;
		margin: 1.5rem auto 0;
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}
	.locked {
		max-width: 32rem;
		margin: 20vh auto;
		padding: 1.5rem;
	}
	.locked h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 2rem;
	}
	header {
		display: flex;
		justify-content: flex-end;
	}
	.btn.update {
		border-color: var(--accent);
		background: var(--accent-soft);
	}
	.view[hidden] {
		display: none;
	}
	.slot {
		outline: none;
		/* Clear of the sticky top bar when a card is shown. */
		scroll-margin-top: 6rem;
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
	/* Sound: one full-width column, the mixer first. */
	.stack {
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
	/* Charts runs across both columns, two songs a row (charts mockup). */
	.cards > .slot.wide {
		column-span: all;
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
		.wrap {
			margin-top: 1rem;
		}
		.toast {
			bottom: 5.5rem;
		}
	}
</style>

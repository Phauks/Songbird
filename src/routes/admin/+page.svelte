<script lang="ts">
	import { followNewBuilds } from '#lib/client/new-builds.svelte.ts';
	import { songPlaying } from '#lib/core/updates/reload.ts';
	// Host view, built from the approved Admin mockup (2026-12-03). Each card is its own part in
	// src/lib/ui; this page lays them out and holds what several cards share. Cards sit in six places
	// picked from a side menu (approved side-menu mockup, option A, Trevor 2026-12-04); which card goes
	// where is src/lib/core/host/places.ts. The song search and the room (code, join link, QR and guests)
	// sit in the top bar of every place (approved top search and room menu mockups, Trevor 2026-12-04).
	import { onDestroy, onMount } from 'svelte';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import { singersOf, type QueueEntry } from '#lib/core/room/queue.ts';
	import { hostKey, leaveRoom, outputId, RoomConnection } from '#lib/client/room.svelte.ts';
	import { SongSound } from '#lib/client/song-sound.svelte.ts';
	import { livePitch, SLOT_COLORS } from '#lib/ui/mics.ts';
	import MixerPlace from '#lib/ui/MixerPlace.svelte';
	import QueuePanel from '#lib/ui/QueuePanel.svelte';
	import MicsCard from '#lib/ui/MicsCard.svelte';
	import ScreensCard from '#lib/ui/ScreensCard.svelte';
	import MicsPanel from '#lib/ui/MicsPanel.svelte';
	import TrimPanel from '#lib/ui/TrimPanel.svelte';
	import SoundSettingsPanel from '#lib/ui/SoundSettingsPanel.svelte';
	import MicSettingsPanel from '#lib/ui/MicSettingsPanel.svelte';
	import QueueSettings from '#lib/ui/QueueSettings.svelte';
	import DisplayPanel from '#lib/ui/DisplayPanel.svelte';
	import OpenSoundstage from '#lib/ui/OpenSoundstage.svelte';
	import ScoringPanel from '#lib/ui/ScoringPanel.svelte';
	import GamesPlace from '#lib/ui/GamesPlace.svelte';
	import FactsPanel from '#lib/ui/FactsPanel.svelte';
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
	import LibraryPlace from '#lib/ui/LibraryPlace.svelte';
	import SavePlaylistSheet from '#lib/ui/SavePlaylistSheet.svelte';
	import RecordingSheet from '#lib/ui/RecordingSheet.svelte';
	import LyricsDetailsSheet from '#lib/ui/LyricsDetailsSheet.svelte';
	import HostTopBar from '#lib/ui/HostTopBar.svelte';
	import SectionsPlace, { type PlaceSection } from '#lib/ui/SectionsPlace.svelte';
	import LyricsSettings from '#lib/ui/LyricsSettings.svelte';
	import BrowseView from '#lib/ui/BrowseView.svelte';
	import Discover from '#lib/ui/Discover.svelte';
	import RoomSuggestions from '#lib/ui/RoomSuggestions.svelte';
	import { browsing } from '#lib/client/browse.svelte.ts';
	import { hostActions } from '#lib/client/song-actions.ts';
	import SuggestionsPanel from '#lib/ui/SuggestionsPanel.svelte';
	import { Captions, Cpu, Globe, ListMusic, Mic, PanelLeft, Scissors, SlidersHorizontal, Sparkles, Info } from '#lib/ui/icons.ts';
	import Target from '@lucide/svelte/icons/target';
	import AboutPanel from '#lib/ui/AboutPanel.svelte';
	import SideMenuSettings from '#lib/ui/SideMenuSettings.svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import HostMenu from '#lib/ui/HostMenu.svelte';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { placeName } from '#lib/ui/host-settings.ts';

	let room = $state<RoomConnection | null>(null);
	// A new build after a deploy: reload by itself between songs (src/lib/core/updates/reload.ts).
	onMount(() => followNewBuilds(() => songPlaying(room?.state)));
	let key = $state('');
	let missingKey = $state(false);
	const place = $derived(hostPlace.current);
	/** What song rows on artist, album and song pages do here: + adds with no singer yet. */
	const browseActions = hostActions(() => room);
	/** The Help page (approved mockup, 2026-12-03), open on a topic; null when closed. */
	/** The Help topic open in the Help place. */
	let helpTopic = $state<HelpTopicId>('youtube');
	/** The problem "Report this crash" was pressed on, while its report panel is open. */
	let reportingCrash = $state<Problem | null>(null);
	const problems = $derived(room?.problems ?? []);

	/** A code from a waiting screen's QR (`/admin?screen=NNNN`), filled in on the Screens card. */
	let screenCode = $state('');

	onMount(() => {
		hostPlace.load();
		const url = new URL(location.href);
		const typed = url.searchParams.get('screen');
		if (typed) {
			screenCode = typed;
			url.searchParams.delete('screen');
			history.replaceState(null, '', url.pathname + url.search + url.hash);
			hostPlace.go('tv');
		}
		key = hostKey();
		if (!key) {
			missingKey = true;
			void leaveRoom();
			return;
		}
		output = outputId('admin');
		room = new RoomConnection('admin', { hostKey: key, output });
		room.connect();
	});
	/** This host screen's sound output id, for "This device" on the Screens card. */
	let output = $state('');
	// The song on this host screen too, once the host turns it on (Screens card), through the
	// speaker its mics use, so the song and the mics come out together.
	new SongSound(() => room, { context: () => new AudioContext({ latencyHint: 'playback' }), ownContext: true, speaker: () => room?.state?.sound.mics.output ?? null });
	onDestroy(() => {
		room?.close();
	});
	// Not this room's host, or no room: off to the room-code page rather than a dead end.
	$effect(() => {
		if (room?.lost) void leaveRoom();
	});

	const live = $derived(room?.state ?? null);
	// The Singers panel belongs to one song: it closes when the next one comes on.
	let singersFor = '';
	$effect(() => {
		const id = live?.nowPlaying?.id ?? '';
		if (id !== singersFor) {
			singersFor = id;
			hostPlace.singersOpen = false;
		}
	});
	/** The side menu shows from 900px wide (SideRail.svelte); below that its settings have nothing to change. */
	const sideMenuShown = new MediaQuery('min-width: 900px', true);
	/** The Settings sections, in the order of PLACE_CARDS.settings, each once it can work. */
	const sections = $derived.by(() => {
		const list: PlaceSection[] = [];
		// What the host sets once for the sound, mics and queue comes first; the app's own settings
		// follow under a line (approved "One place for settings" mockup, 2026-12-05).
		if (live) {
			list.push({ card: 'soundSettings', label: m.settings_sound(), note: m.settings_sound_note(), icon: SlidersHorizontal, tone: 'var(--rose)', body: soundSection });
			list.push({ card: 'computerMics', label: m.settings_mics(), note: m.settings_mics_note(), icon: Mic, tone: 'var(--violet)', body: micsSection });
			list.push({ card: 'trims', label: m.admin_trim_title(), note: m.settings_trims_note(), icon: Scissors, tone: 'var(--gold)', body: trimsSection });
			list.push({ card: 'queueSettings', label: m.admin_queue_title(), note: m.settings_queue_note(), icon: ListMusic, tone: 'var(--blue)', body: queueSection });
		}
		if (key) list.push({ card: 'lyricsSettings', label: m.settings_lyrics(), note: m.settings_lyrics_note(), icon: Captions, tone: 'var(--pink)', body: lyricsSection });
		if (live) list.push({ card: 'scoring', label: m.admin_scoring_title(), note: m.settings_scoring_note(), icon: Target, tone: 'var(--gold)', body: scoringSection });
		if (live) list.push({ card: 'languages', rule: true, label: m.admin_languages_title(), note: m.settings_languages_note(), icon: Globe, tone: 'var(--blue)', body: languagesSection });
		if (sideMenuShown.current) list.push({ card: 'sideMenu', rule: !live, label: m.settings_side_menu(), note: m.settings_side_menu_note(), icon: PanelLeft, tone: 'var(--violet)', body: sideMenuSection });
		if (key) list.push({ card: 'rentedGpu', label: m.gpu_title(), note: m.settings_gpu_note(), icon: Cpu, tone: 'var(--pink)', body: gpuSection });
		list.push({ card: 'suggestions', label: m.admin_tab_suggestions(), note: m.settings_suggestions_note(), icon: Sparkles, tone: 'var(--gold)', body: suggestionsSection });
		list.push({ card: 'about', label: m.settings_about(), note: m.settings_about_note(), icon: Info, tone: 'var(--muted)', body: aboutSection });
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
	<div class="page">
		<HostMenu
			{place}
			onplace={(next) => hostPlace.go(next)}
			alerts={needsHost(problems).length}
		>
			{#snippet stage()}
				<OpenSoundstage stageUrl="/stage#key={key}" />
			{/snippet}
		</HostMenu>

		<main class="content">
			<HostTopBar
				{room}
				hostKey={key}
				onhelp={(topic) => {
					helpTopic = topic;
					hostPlace.go('help');
				}}
				onreport={(problem) => (reportingCrash = problem)}
			/>
			<div class="wrap">
				<!-- No visible title: the side menu already shows the place (Trevor, 2026-12-04). -->
				<h1 class="visually-hidden">{placeName(place)}</h1>

				<!-- Artist, album and song pages and Discover's lists open here, under the top bar; the places stay on the page, hidden. -->
				{#if browsing.current}
					<BrowseView target={browsing.current} actions={browseActions}>
						{#snippet suggested()}<RoomSuggestions {room} actions={browseActions} full />{/snippet}
					</BrowseView>
				{/if}

				<!-- Every place stays on the page and is only hidden, so mics keep listening and cards keep what was typed when the host moves between places. -->
				<!-- Queue: only the queue (Trevor, 2026-12-06: "the room just becomes the queue"); the song on stage is in the top bar and its player in Mixer. -->
				<div class="view stack" hidden={place !== 'queue' || !!browsing.current}>
					<div class="slot" data-card="queue" tabindex="-1">
						<QueuePanel {room} {live} hostKey={key} {problems} {knownSingers} actions={browseActions} />
					</div>
				</div>

				<!-- Songs is the library: Liked songs, History and playlists (approved Library mockup, 2026-12-04). -->
				<div class="view" hidden={place !== 'songs' || !!browsing.current}>
					<LibraryPlace {room} actions={browseActions}>
						{#snippet history()}
							<LibraryPanel
								show="history"
								library={room?.library ?? null}
								prep={room?.prep ?? {}}
								now={room?.now ?? Date.now()}
								send={(message) => room?.send(message)}
								onqueue={(song, singer) => room?.send({ type: 'enqueue', song, singer })}
							/>
						{/snippet}
					</LibraryPlace>
				</div>

				<!-- Discover: suggestions, charts, editor playlists and genres (approved Discover mockup, Trevor 2026-12-05). -->
				<div class="view" hidden={place !== 'discover' || !!browsing.current}>
					<Discover actions={browseActions}>
						{#snippet suggestions()}<RoomSuggestions {room} actions={browseActions} />{/snippet}
					</Discover>
				</div>

				<!-- Mixer: the player, the faders, Key and tempo and the lyrics, on one laptop screen (approved Mixer mockup, Trevor 2026-12-06). Its settings are sections of Settings. -->
				<div class="view" hidden={place !== 'mixer' || !!browsing.current}>
					<MixerPlace {room} {live} hostKey={key} />
				</div>

				<!-- Mics: a card for each mic, then Singer devices (Trevor, 2026-12-06). -->
				<div class="view stack" hidden={place !== 'mics' || !!browsing.current}>
					<div class="slot" data-card="mics" tabindex="-1"><MicsCard {room} {live} /></div>
					<div class="slot" data-card="singerDevices" tabindex="-1"><MicsPanel {room} {live} /></div>
				</div>

				<div class="view cards" hidden={place !== 'tv' || !!browsing.current}>
					{#if live}<div class="slot" data-card="screens" tabindex="-1"><ScreensCard hostKey={key} prefill={screenCode} {output} /></div>{/if}
					<div class="slot" data-card="tvDisplay" tabindex="-1"><DisplayPanel {room} {live} /></div>
					{#if live}<div class="slot" data-card="stageLook" tabindex="-1"><StageLookPanel {room} {live} hostKey={key} /></div>{/if}
					{#if live}<div class="slot" data-card="guestPhotos" tabindex="-1"><GuestPhotosPanel {room} {live} hostKey={key} /></div>{/if}
					{#if live}<div class="slot" data-card="reading" tabindex="-1"><ReadingPanel {room} {live} /></div>{/if}
					{#if live}<div class="slot" data-card="facts" tabindex="-1"><FactsPanel {room} {live} hostKey={key} /></div>{/if}
				</div>

				<!-- Games: the Party games switch, then the game, standings and extras while it is on (Games layout mockup, 2026-12-10). -->
				<div class="view" hidden={place !== 'games' || !!browsing.current}>
					{#if live}<GamesPlace {room} {live} />{/if}
				</div>
				<div class="view" hidden={place !== 'settings' || !!browsing.current}>
					<SectionsPlace {sections} current={hostPlace.settingsSection} onopen={(card) => (hostPlace.settingsSection = card)} label={m.settings_sections()} back={m.settings_back()} />
				</div>
				{#if place === 'help' && !browsing.current}
					<HelpView
						hostKey={key}
						bind:topic={helpTopic}
						failedSongs={problems.filter((item) => item.songId && describeProblem(item.code).retry !== 'none').length}
						ontestmics={() => hostPlace.reveal('computerMics')}
						onopengpu={() => hostPlace.reveal('rentedGpu')}
					/>
				{/if}
			</div>
		</main>
		{#if room?.error}<p class="toast" role="status">{room.error}</p>{/if}
		<SavePlaylistSheet {room} actions={browseActions} />
		<RecordingSheet {room} hostKey={key} />
		<LyricsDetailsSheet {room} hostKey={key} />
		{#if reportingCrash}
			<ReportSheet
				hostKey={key}
				kind="crash"
				problemCode={reportingCrash.code}
				title={wordsFor(reportingCrash, 'admin')?.title ?? ''}
				onclose={() => (reportingCrash = null)}
			/>
		{/if}
		<!-- Singers for the song on stage, over the page (player "..." menu or Change singers; Trevor, 2026-12-05). -->
		{#if hostPlace.singersOpen && live?.nowPlaying}
			<Sheet title={m.whosings_title_live()} size="wide" onclose={() => (hostPlace.singersOpen = false)}>
				{#if live?.nowPlaying}
					{@const entry = live.nowPlaying}
					<section class="slot" data-card="whoSings" tabindex="-1">
						<WhoSings
							{entry}
							heading={false}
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
						<section class="slot" data-card="parts" tabindex="-1">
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
			</Sheet>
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
{#snippet lyricsSection()}
	<LyricsSettings hostKey={key} />
{/snippet}
{#snippet scoringSection()}
	{#if live}<ScoringPanel {room} {live} />{/if}
{/snippet}
{#snippet languagesSection()}
	{#if live}<LanguagesPanel {room} {live} />{/if}
{/snippet}
{#snippet gpuSection()}
	<RentedGpuPanel hostKey={key} />
{/snippet}
{#snippet suggestionsSection()}
	<SuggestionsPanel {room} />
{/snippet}
{#snippet sideMenuSection()}
	<SideMenuSettings />
{/snippet}
{#snippet aboutSection()}
	<AboutPanel />
{/snippet}

<style>
	.page {
		min-height: 100vh;
		display: flex;
	}
	.content {
		flex: 1;
		min-width: 0;
		padding: 0 var(--page-pad) var(--page-pad);
	}
	.wrap {
		max-width: 1600px;
		margin: var(--page-pad) auto 0;
		display: flex;
		flex-direction: column;
		gap: var(--card-gap);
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
	/* Queue and Mics: one full-width column. */
	.stack {
		display: flex;
		flex-direction: column;
		gap: var(--card-gap);
	}
	/* Cards flow down two columns on wide screens, one on narrow ones. */
	.cards {
		columns: 2 420px;
		column-gap: var(--card-gap);
	}
	.cards > .slot {
		break-inside: avoid;
		margin-bottom: var(--card-gap);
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
			padding-bottom: 6rem;
		}
		.toast {
			bottom: 5.5rem;
		}
	}
</style>

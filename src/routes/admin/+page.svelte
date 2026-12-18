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
	import TrimPanel from '#lib/ui/TrimPanel.svelte';
	import QueueSettings from '#lib/ui/QueueSettings.svelte';
	import OpenSoundstage from '#lib/ui/OpenSoundstage.svelte';
	import ScoringPanel from '#lib/ui/ScoringPanel.svelte';
	import GamesPlace from '#lib/ui/GamesPlace.svelte';
	import MicsPlace from '#lib/ui/MicsPlace.svelte';
	import SoundstagePlace from '#lib/ui/SoundstagePlace.svelte';
	import RentedGpuPanel from '#lib/ui/RentedGpuPanel.svelte';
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
	import LibraryPlace from '#lib/ui/LibraryPlace.svelte';
	import SavePlaylistSheet from '#lib/ui/SavePlaylistSheet.svelte';
	import RecordingSheet from '#lib/ui/RecordingSheet.svelte';
	import LyricsDetailsSheet from '#lib/ui/LyricsDetailsSheet.svelte';
	import HostTopBar from '#lib/ui/HostTopBar.svelte';
	import SectionsPlace, { type PlaceSection } from '#lib/ui/kit/SectionsPlace.svelte';
	import type { CardId } from '#lib/core/host/places.ts';
	import LyricsSettings from '#lib/ui/LyricsSettings.svelte';
	import SongPartsSettings from '#lib/ui/SongPartsSettings.svelte';
	import BrowseView from '#lib/ui/BrowseView.svelte';
	import Discover from '#lib/ui/Discover.svelte';
	import RoomSuggestions from '#lib/ui/RoomSuggestions.svelte';
	import { browsing } from '#lib/client/browse.svelte.ts';
	import { hostActions } from '#lib/client/song-actions.ts';
	import SuggestionsPanel from '#lib/ui/SuggestionsPanel.svelte';
	import { AudioLines, Captions, CircleHelp, CircleUserRound, Cpu, MonitorSmartphone, Globe, ListMusic, PanelLeft, Scissors, Sparkles, Info } from '#lib/ui/icons.ts';
	import Target from '@lucide/svelte/icons/target';
	import AboutPanel from '#lib/ui/AboutPanel.svelte';
	import AccountPanel from '#lib/ui/AccountPanel.svelte';
	import AccountDevices from '#lib/ui/AccountDevices.svelte';
	import { account } from '#lib/client/account.svelte.ts';
	import SideMenuSettings from '#lib/ui/SideMenuSettings.svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import HostMenu from '#lib/ui/HostMenu.svelte';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { placeName } from '#lib/ui/host-settings.ts';
	import { backGoesUp } from '#lib/client/back-steps.svelte.ts';

	let room = $state<RoomConnection | null>(null);
	// A new build after a deploy: reload by itself between songs (src/lib/core/updates/reload.ts).
	onMount(() => followNewBuilds(() => songPlaying(room?.state)));
	let key = $state('');
	let missingKey = $state(false);
	const place = $derived(hostPlace.current);
	/** What song rows on artist, album and song pages do here: + adds with no singer yet. */
	const browseActions = hostActions(() => room);
	/** The Help topic open in Settings, Help (Help page mockup, 2026-12-03). */
	let helpTopic = $state<HelpTopicId>('youtube');
	/** The problem "Report this crash" was pressed on, while its report panel is open. */
	let reportingCrash = $state<Problem | null>(null);
	const problems = $derived(room?.problems ?? []);

	/** A code from a waiting screen's QR (`/admin?screen=NNNN`), filled in on the Screens card. */
	let screenCode = $state('');

	// The place open before a reload, read before the first frame so Queue does not show first.
	hostPlace.load();
	onMount(() => {
		const url = new URL(location.href);
		const typed = url.searchParams.get('screen');
		if (typed) {
			screenCode = typed;
			url.searchParams.delete('screen');
			history.replaceState(null, '', url.pathname + url.search + url.hash);
			hostPlace.go('tv');
			hostPlace.tvSection = 'screens';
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
	// speaker its mics use, so the song and the mics come out together. At 48 kHz, the rate Opus decodes
	// at, so the song engine streams the stems (stem-player.ts).
	new SongSound(() => room, { context: () => new AudioContext({ latencyHint: 'playback', sampleRate: 48000 }), ownContext: true, speaker: () => room?.state?.sound.mics.output ?? null });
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
	// Back goes up a level: a page, a section, then the place, to Queue (src/lib/core/navigation/back.ts).
	backGoesUp({ depth: () => hostPlace.levels(!sideMenuShown.current).length, up: () => hostPlace.up(!sideMenuShown.current) });
	/** The Settings sections, in the order of PLACE_CARDS.settings, each once it can work. */
	const sections = $derived.by(() => {
		const list: PlaceSection<CardId>[] = [];
		// What the host sets once for the sound, mics and queue comes first; the app's own settings
		// follow under a line (approved "One place for settings" mockup, 2026-12-05).
		// Account and Signed-in devices first, above a line (approved accounts mockup, Trevor 2026-12-11).
		list.push({ card: 'account', label: m.account_title(), note: account.view?.email ?? m.account_sign_in(), icon: CircleUserRound, tone: 'var(--pink)', body: accountSection });
		if (account.view) list.push({ card: 'accountDevices', label: m.account_devices(), note: m.account_devices_count({ count: account.view.devices.length }), icon: MonitorSmartphone, tone: 'var(--blue)', body: devicesSection });
		if (live) {
			list.push({ card: 'trims', rule: true, label: m.admin_trim_title(), note: m.settings_trims_note(), icon: Scissors, tone: 'var(--gold)', body: trimsSection });
			list.push({ card: 'queueSettings', label: m.admin_queue_title(), note: m.settings_queue_note(), icon: ListMusic, tone: 'var(--blue)', body: queueSection });
		}
		if (key) list.push({ card: 'lyricsSettings', rule: !live, label: m.settings_lyrics(), note: m.settings_lyrics_note(), icon: Captions, tone: 'var(--pink)', body: lyricsSection });
		if (key) list.push({ card: 'songParts', label: m.settings_song_parts(), note: m.settings_song_parts_note(), icon: AudioLines, tone: 'var(--violet)', body: songPartsSection });
		if (live) list.push({ card: 'scoring', label: m.admin_scoring_title(), note: m.settings_scoring_note(), icon: Target, tone: 'var(--gold)', body: scoringSection });
		if (live) list.push({ card: 'languages', rule: true, label: m.admin_languages_title(), note: m.settings_languages_note(), icon: Globe, tone: 'var(--blue)', body: languagesSection });
		if (sideMenuShown.current) list.push({ card: 'sideMenu', rule: !live, label: m.settings_side_menu(), note: m.settings_side_menu_note(), icon: PanelLeft, tone: 'var(--violet)', body: sideMenuSection });
		if (key) list.push({ card: 'rentedGpu', label: m.gpu_title(), note: m.settings_gpu_note(), icon: Cpu, tone: 'var(--pink)', body: gpuSection });
		list.push({ card: 'suggestions', label: m.admin_tab_suggestions(), note: m.settings_suggestions_note(), icon: Sparkles, tone: 'var(--gold)', body: suggestionsSection });
		// Help is a section of Settings (Trevor, 2026-12-10: "help reimplemented into it"), under a line with About.
		if (key) list.push({ card: 'help', rule: true, fill: true, label: m.admin_help(), note: m.settings_help_note(), icon: CircleHelp, tone: 'var(--blue)', body: helpSection });
		list.push({ card: 'about', rule: !key, label: m.settings_about(), note: m.settings_about_note(), icon: Info, tone: 'var(--muted)', body: aboutSection });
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
	$effect(() => songParts.follow(duetEntry?.song.id, live?.partsRev ?? 0, duetEntry ? room?.prep[duetEntry.song.id]?.step : undefined));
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
					void hostPlace.reveal('help');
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
					<LibraryPlace {room} actions={browseActions} />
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

				<!-- Mics and speakers, and Soundstage: a list of sections beside the open one, like Settings and Games (Trevor, 2026-12-10). -->
				<div class="view" hidden={place !== 'mics' || !!browsing.current}>
					{#if live}<MicsPlace {room} {live} hostKey={key} {output} />{/if}
				</div>
				<div class="view" hidden={place !== 'tv' || !!browsing.current}>
					{#if live}<SoundstagePlace {room} {live} hostKey={key} {screenCode} {output} />{/if}
				</div>

				<!-- Games: a list of games and extras, each with its switch, beside the open one's settings (Games layout mockup, 2026-12-10). -->
				<div class="view" hidden={place !== 'games' || !!browsing.current}>
					{#if live}<GamesPlace {room} {live} />{/if}
				</div>
				<div class="view" hidden={place !== 'settings' || !!browsing.current}>
					<SectionsPlace {sections} current={hostPlace.settingsSection} onopen={(card) => (hostPlace.settingsSection = card)} label={m.settings_sections()} back={m.settings_back()} />
				</div>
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

{#snippet trimsSection()}
	<TrimPanel {room} {live} />
{/snippet}
{#snippet queueSection()}
	{#if live}<QueueSettings {room} {live} />{/if}
{/snippet}
{#snippet lyricsSection()}
	<LyricsSettings hostKey={key} />
{/snippet}
{#snippet songPartsSection()}
	<SongPartsSettings hostKey={key} />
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
{#snippet helpSection()}
	<HelpView
		hostKey={key}
		bind:topic={helpTopic}
		failedSongs={problems.filter((item) => item.songId && describeProblem(item.code).retry !== 'none').length}
		ontestmics={() => hostPlace.reveal('computerMics')}
		onopengpu={() => hostPlace.reveal('rentedGpu')}
	/>
{/snippet}
{#snippet accountSection()}
	<AccountPanel back="/admin" />
{/snippet}
{#snippet devicesSection()}
	<AccountDevices />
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
		max-width: var(--page-max);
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
	/* Queue: one full-width column. */
	.stack {
		display: flex;
		flex-direction: column;
		gap: var(--card-gap);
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

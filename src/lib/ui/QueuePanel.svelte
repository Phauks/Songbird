<script lang="ts">
	// Admin's queue card (approved Admin mockup, 2026-12-03). Each row is the simpler one Trevor
	// picked on 2026-12-10 ("Lets go for B. But I would prefer if it also said the album and what
	// year it came out as well. I don't mind having the lines about the current status ... the
	// queued songs should have the same height regardless of status"; mockup
	// https://claude.ai/artifact/4gPh5nEC6Bv8j9tkGQUrNp): the song's art and title, its artist, album
	// and first release year (song-info.ts), who sings it (a tap changes that; one gold "Pick a
	// singer" when nobody does; the only place singers are changed), its prep as a bar and one line of one height (PrepStatus.svelte),
	// the wait until it starts, and a "..." menu (QueueMenu.svelte) with everything else: length,
	// like, Battle, Team relay, moves and remove. The header has Shuffle and a button to the queue's
	// settings, which are a section of Settings (QueueSettings.svelte; approved "One place for
	// settings" mockup, 2026-12-05). Songs already sung stay under Up next (SungList.svelte;
	// approved "Sung songs and History" mockup, 2026-12-05).
	import type { Problem } from '#lib/core/errors/problems.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import { secondsUntil, type QueueEntry, type RoomState } from '#lib/core/room/queue.ts';
	import { singerNames } from '#lib/client/words.ts';
	import { formatWaitShort, type RoomConnection } from '#lib/client/room.svelte.ts';
	import { songInfo } from '#lib/client/song-info.svelte.ts';
	import PrepStatus from '#lib/ui/PrepStatus.svelte';
	import QueueMenu from '#lib/ui/QueueMenu.svelte';
	import { MicVocal, Settings, Shuffle, Users } from '#lib/ui/icons.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import WhoSings from '#lib/ui/WhoSings.svelte';
	import BattleSheet from '#lib/ui/BattleSheet.svelte';
	import Swords from '@lucide/svelte/icons/swords';
	import Dices from '@lucide/svelte/icons/dices';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import { battlesOn, teamsOn } from '#lib/core/party/settings.ts';
	import { battleNames, battleStep, FORMAT_WORDS, teamName, TWIST_WORDS } from '#lib/client/party-words.ts';
	import { entryTeam } from '#lib/core/party/teams.ts';
	import SungList from '#lib/ui/SungList.svelte';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		live,
		hostKey,
		problems,
		knownSingers,
		actions
	}: {
		room: RoomConnection | null;
		live: RoomState | null;
		hostKey: string;
		problems: Problem[];
		knownSingers: string[];
		/** What the song rows of sung songs can do (SungList.svelte). */
		actions: SongActions;
	} = $props();

	/** The entry whose singers are being changed, if any. */
	let editing = $state<string | null>(null);
	/** The entry the Battle sheet is open for (Party games, Battle). */
	let battling = $state<string | null>(null);
	const battleFor = $derived(live?.queue.find((entry) => entry.id === battling) ?? null);
	const battles = $derived(!!live && battlesOn(live.party));
	/** Playing Teams: each song shows its team, and the host can make one a team relay. */
	const teams = $derived(!!live && teamsOn(live.party));
	const relays = $derived(teams && !!live?.party.teamRelay);
	function teamFor(entry: QueueEntry) {
		const id = teams && live ? entryTeam(live.teams, entry) : null;
		return id ? (live?.teams.find((team) => team.id === id) ?? null) : null;
	}

	// Each queued song's album and year, asked once a song (song-info.svelte.ts).
	$effect(() => {
		if (live) songInfo.want(live.queue.map((entry) => entry.song));
	});

	/** The menu's top line on narrow screens: artist and singers, or the battle with its round or turn. */
	function songLine(entry: QueueEntry): string {
		if (entry.battle) {
			const step = battleStep(entry.battle);
			const line = m.battle_queue_line({ singers: battleNames(entry.battle.singers), format: FORMAT_WORDS[entry.battle.format].name() });
			return step ? `${line}, ${step}` : line;
		}
		if (entry.roulette) return `${m.roulette_eyebrow()}: ${m.admin_song_line({ artist: entry.song.artist, singers: singerNames(entry) })}`;
		if (entry.twist) return `${m.twist_queue_line({ twist: TWIST_WORDS[entry.twist.kind].name() })}, ${m.admin_song_line({ artist: entry.song.artist, singers: singerNames(entry) })}`;
		const team = teamFor(entry);
		if (team) {
			const label = entry.team ? m.teams_relay_line({ team: teamName(team) }) : teamName(team);
			return `${label}: ${m.admin_song_line({ artist: entry.song.artist, singers: singerNames(entry) })}`;
		}
		return entry.round > 0
			? m.admin_song_line_round({ artist: entry.song.artist, singers: singerNames(entry), number: entry.round + 1 })
			: m.admin_song_line({ artist: entry.song.artist, singers: singerNames(entry) });
	}

	/** Who sings, in the row: the battle's singers, the relay's team, or the singers (with a twist's name). */
	function whoWords(entry: QueueEntry, team: ReturnType<typeof teamFor>): string {
		if (entry.battle) return battleNames(entry.battle.singers);
		if (entry.team && team) return teamName(team);
		if (!entry.singer) return m.queue_pick_singer();
		return entry.twist ? m.queue_singer_twist({ singers: singerNames(entry), twist: TWIST_WORDS[entry.twist.kind].name() }) : singerNames(entry);
	}

	function saveSingers(entry: QueueEntry, singer: string, partners: string[]) {
		room?.send({ type: 'setSingers', entryId: entry.id, singer, partners });
	}
</script>

<section class="card queue" aria-labelledby="queue-title">
	<div class="qhead">
		<CardTitle id="queue-title">{m.admin_queue_title()}</CardTitle>
		{#if live}
			<div class="tools">
				<button class="btn ghost icon" aria-label={m.queue_shuffle()} title={m.queue_shuffle()} disabled={live.queue.length < 2} onclick={() => room?.send({ type: 'shuffleQueue' })}
					><Shuffle size={20} aria-hidden="true" /></button
				>
				<button class="btn ghost icon" aria-label={m.queue_settings_label()} title={m.queue_settings_label()} onclick={() => hostPlace.reveal('queueSettings')}
					><Settings size={20} aria-hidden="true" /></button
				>
			</div>
		{/if}
	</div>
	{#if live}
		{#if live.history.length && live.queue.length}<h3 class="eyebrow upnext">{m.queue_up_next_count({ count: live.queue.length })}</h3>{/if}
		<ol>
			{#each live.queue as entry, index (entry.id)}
				{@const team = teamFor(entry)}
				{@const info = songInfo.of(entry.song)}
				{@const who = whoWords(entry, team)}
				<li>
					<span class="art"><SongArt song={entry.song} size={48} radius={10} /></span>
					<div class="qtext">
						<strong dir="auto">{entry.song.title}</strong>
						<!-- The year stays in view when a long album name is cut. -->
						<span class="sub" dir="auto">
							{#if info?.album && info.year}
								<ParaglideMessage message={m.queue_sub_album_year} inputs={{ artist: entry.song.artist, album: info.album, year: String(info.year) }}
									>{#snippet cut({ children })}<span class="cut">{@render children?.()}</span>{/snippet}</ParaglideMessage
								>
							{:else if info?.year}
								<ParaglideMessage message={m.queue_sub_year} inputs={{ artist: entry.song.artist, year: String(info.year) }}
									>{#snippet cut({ children })}<span class="cut">{@render children?.()}</span>{/snippet}</ParaglideMessage
								>
							{:else}
								<span class="cut">{info?.album ? m.queue_sub_album({ artist: entry.song.artist, album: info.album }) : entry.song.artist}</span>
							{/if}
						</span>
					</div>
					<button
						class="who"
						class:open={!entry.singer && !entry.battle}
						class:battle={!!entry.battle}
						class:team={!!team}
						style:--team={team ? `var(--${team.id})` : undefined}
						aria-label={entry.singer || entry.battle ? m.queue_singers_label({ singers: who, title: entry.song.title }) : m.queue_pick_singer_label({ title: entry.song.title })}
						aria-expanded={entry.battle ? undefined : editing === entry.id}
						onclick={() => {
							if (entry.battle) battling = entry.id;
							else editing = editing === entry.id ? null : entry.id;
						}}
					>
						{#if entry.battle}<Swords size={16} aria-hidden="true" />
						{:else if entry.team && team}<Users size={16} aria-hidden="true" />
						{:else if team}<span class="dot" aria-hidden="true"></span>
						{:else if entry.roulette}<Dices size={16} aria-hidden="true" />
						{:else if entry.twist}<Sparkles size={16} aria-hidden="true" />
						{:else}<MicVocal size={16} aria-hidden="true" />{/if}
						<span dir="auto">{who}</span>
					</button>
					<div class="status"><PrepStatus prep={room?.prep[entry.song.id]} {hostKey} title={entry.song.title} {problems} now={room?.now} /></div>
					<span class="wait">{formatWaitShort(secondsUntil(live, entry.id, room?.now) ?? 0)}</span>
					<div class="more">
						<QueueMenu
							{room}
							{entry}
							{index}
							count={live.queue.length}
							length={entry.length ?? live.trim.length}
							prep={room?.prep[entry.song.id]}
							{hostKey}
							line={songLine(entry)}
							onbattle={battles ? () => (battling = entry.id) : undefined}
							relay={relays && team ? !!entry.team : undefined}
						/>
					</div>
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
		<SungList {live} {actions} />
		{#if battleFor}
			<BattleSheet {room} {live} entry={battleFor} known={knownSingers} onclose={() => (battling = null)} />
		{/if}
	{/if}
</section>

<style>
	.upnext {
		margin: 0.25rem 0 0;
		color: var(--muted);
	}
	.queue {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		container-type: inline-size;
	}
	.qhead {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
		/* The tools' height before the room answers, so the title does not move down when they come. */
		min-height: var(--tap);
	}
	.tools {
		display: flex;
		gap: 0.5rem;
	}
	.tools :global(svg) {
		color: var(--pink);
	}
	/* Every row shares the list's columns (subgrid), so singers, prep and wait line up. */
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: auto minmax(10rem, 1fr) minmax(0, 12rem) minmax(0, 16rem) auto auto;
		gap: 0.5rem 0.875rem;
	}
	/* Wide: one line a song, the same height in every status. A long title may take two lines. */
	ol li {
		grid-column: 1 / -1;
		display: grid;
		grid-template-columns: subgrid;
		grid-template-areas: 'art text who status wait more';
		align-items: center;
		gap: 0.5rem 0.875rem;
		padding-block: 0.5rem;
		padding-inline: 0.625rem 0.375rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	ol li.empty {
		display: block;
		padding: 0.6rem 0.75rem;
		color: var(--muted);
	}
	.art {
		grid-area: art;
		display: flex;
	}
	.qtext {
		grid-area: text;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.qtext strong {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
		line-height: 1.25;
	}
	.sub {
		display: flex;
		min-width: 0;
		white-space: pre;
		line-height: 1.3;
	}
	.sub,
	.wait {
		color: var(--muted);
		font-size: 0.9rem;
	}
	.cut,
	.who span:last-child {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	/* Who sings: the names with a small sign in front, and a full tap size with no box around it.
	   The whole singer area takes the tap, not only the names. */
	.who {
		grid-area: who;
		justify-self: stretch;
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		max-width: 100%;
		min-height: var(--tap);
		padding: 0;
		border: 0;
		border-radius: var(--radius);
		background: transparent;
		color: var(--text);
		font: inherit;
		font-size: 0.95rem;
		white-space: nowrap;
		cursor: pointer;
	}
	.who :global(svg),
	.who .dot {
		flex: none;
		color: var(--faint);
	}
	.who:hover span:last-child {
		text-decoration: underline;
	}
	/* A song with no singer yet (approved mockup 2026-12-04). */
	.who.open,
	.who.open :global(svg) {
		color: var(--gold);
	}
	.who.battle,
	.who.battle :global(svg) {
		color: var(--pink);
	}
	.who.team,
	.who.team :global(svg) {
		color: var(--team);
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: 999px;
		background: var(--team);
	}
	.status {
		grid-area: status;
		min-width: 0;
	}
	.wait {
		grid-area: wait;
		min-width: 3.25rem;
		white-space: nowrap;
		text-align: end;
	}
	.more {
		grid-area: more;
		display: flex;
		align-items: center;
	}
	.editor {
		grid-column: 1 / -1;
		margin-inline-end: 0.25rem;
		padding: 0.75rem;
		border-radius: var(--radius);
		background: var(--surface);
		border: 1px solid var(--border-strong);
	}
	/* Medium: the song, its singers, wait and menu on top; its prep under them. */
	@container (max-width: 50rem) {
		ol {
			grid-template-columns: auto minmax(0, 1fr) minmax(0, 12rem) auto auto;
		}
		ol li {
			grid-template-areas:
				'art text who wait more'
				'. status status status .';
		}
	}
	/* Narrow: the song with its singers under it and its menu, then its prep and wait. */
	@container (max-width: 30rem) {
		ol {
			grid-template-columns: auto minmax(0, 1fr) auto;
		}
		ol li {
			grid-template-areas:
				'art text more'
				'art who more'
				'status status wait';
			align-items: start;
			row-gap: 0;
			padding-block: 0.625rem;
		}
		/* The names sit close under the artist; the tap size reaches past them. */
		.who {
			margin-block: -0.5rem -0.25rem;
		}
		.status {
			margin-block-start: 0.5rem;
			--prep-place: flex-end;
		}
		.wait {
			align-self: end;
			min-width: 0;
			margin-inline-end: 0.5rem;
			font-size: var(--text-small);
			line-height: 1.25rem;
		}
	}
</style>

<script lang="ts">
	// Admin's queue card (approved Admin mockup, 2026-12-03; row redesigned in the approved queue
	// row mockup, Trevor 2026-12-04, https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu): each
	// song's full title, its prep with one Try again (the reason is an alert in the top bar), its
	// singers, its length (trim.ts), how long until it starts, and a "..." menu (QueueMenu.svelte)
	// to move, like or remove it. The header has Shuffle and a button to the queue's settings,
	// which are a section of Settings (QueueSettings.svelte; approved "One place for settings" mockup, 2026-12-05).
	// Songs already sung stay under Up next (SungList.svelte; approved "Sung songs and History" mockup, 2026-12-05).
	import type { Problem } from '#lib/core/errors/problems.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import { secondsUntil, type QueueEntry, type RoomState } from '#lib/core/room/queue.ts';
	import { singerNames } from '#lib/client/words.ts';
	import { formatWait, type RoomConnection } from '#lib/client/room.svelte.ts';
	import { LENGTHS, lengthFrom, lengthKey } from '#lib/ui/song-length.ts';
	import PrepStatus from '#lib/ui/PrepStatus.svelte';
	import QueueMenu from '#lib/ui/QueueMenu.svelte';
	import LikeButton from '#lib/ui/LikeButton.svelte';
	import { songKey } from '#lib/core/songs/library.ts';
	import { Settings, Shuffle } from '#lib/ui/icons.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import WhoSings from '#lib/ui/WhoSings.svelte';
	import BattleSheet from '#lib/ui/BattleSheet.svelte';
	import Swords from '@lucide/svelte/icons/swords';
	import { battlesOn, teamsOn } from '#lib/core/party/settings.ts';
	import { battleNames, battleStep, FORMAT_WORDS, teamName, TWIST_WORDS } from '#lib/client/party-words.ts';
	import { entryTeam } from '#lib/core/party/teams.ts';
	import Users from '@lucide/svelte/icons/users';
	import SungList from '#lib/ui/SungList.svelte';
	import type { SongActions } from '#lib/client/song-actions.ts';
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

	/** The song's second line: artist and singers, or the battle with its round or turn. */
	function songLine(entry: QueueEntry): string {
		if (entry.battle) {
			const step = battleStep(entry.battle);
			const line = m.battle_queue_line({ singers: battleNames(entry.battle.singers), format: FORMAT_WORDS[entry.battle.format].name() });
			return step ? `${line} · ${step}` : line;
		}
		if (entry.roulette) return `${m.roulette_eyebrow()} · ${m.admin_song_line({ artist: entry.song.artist, singers: singerNames(entry) })}`;
		if (entry.twist) return `${m.twist_queue_line({ twist: TWIST_WORDS[entry.twist.kind].name() })} · ${m.admin_song_line({ artist: entry.song.artist, singers: singerNames(entry) })}`;
		const team = teamFor(entry);
		if (team) {
			const label = entry.team ? m.teams_relay_line({ team: teamName(team) }) : teamName(team);
			return `${label} · ${m.admin_song_line({ artist: entry.song.artist, singers: singerNames(entry) })}`;
		}
		return entry.round > 0
			? m.admin_song_line_round({ artist: entry.song.artist, singers: singerNames(entry), number: entry.round + 1 })
			: m.admin_song_line({ artist: entry.song.artist, singers: singerNames(entry) });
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
				{@const line = songLine(entry)}
				<li>
					<span class="n">{index + 1}</span>
					<span class="art"><SongArt song={entry.song} size={48} radius={10} /></span>
					<div class="qtext">
						<strong dir="auto">{entry.song.title}</strong>
						<span dir="auto" class:battle={!!entry.battle} class:team={!!team} class:open={!entry.singer} style:--team={team ? `var(--${team.id})` : undefined}>{line}</span>
					</div>
					<div class="status"><PrepStatus prep={room?.prep[entry.song.id]} {hostKey} title={entry.song.title} {problems} now={room?.now} /></div>
					<div class="actions">
						<button
							class="btn ghost singers"
							aria-label={m.admin_change_singers({ title: entry.song.title })}
							aria-expanded={editing === entry.id}
							onclick={() => (editing = editing === entry.id ? null : entry.id)}
						>{entry.singer ? m.admin_singers() : m.queue_pick_singer()}</button>
						{#if battles}
							<button class="btn ghost" class:on={!!entry.battle} aria-label={m.battle_make_for({ title: entry.song.title })} onclick={() => (battling = entry.id)}
								><Swords size={18} aria-hidden="true" />{m.battle_make()}</button
							>
						{/if}
						{#if relays && team}
							<button
								class="btn ghost"
								class:on={!!entry.team}
								aria-label={entry.team ? m.teams_relay_undo_for({ title: entry.song.title }) : m.teams_relay_make_for({ title: entry.song.title })}
								aria-pressed={!!entry.team}
								onclick={() => room?.send({ type: 'teamRelay', entryId: entry.id, on: !entry.team })}><Users size={18} aria-hidden="true" />{m.teams_relay_make()}</button
							>
						{/if}
						<label class="length">
							<span class="visually-hidden">{m.admin_length_of({ title: entry.song.title })}</span>
							<select
								value={lengthKey(entry.length ?? live.trim.length)}
								onchange={(event) => room?.send({ type: 'setLength', entryId: entry.id, length: lengthFrom(event.currentTarget.value) })}
							>
								{#each LENGTHS as [label, value] (value)}<option value={lengthKey(value)}>{label()}</option>{/each}
							</select>
						</label>
					</div>
					<span class="wait">{formatWait(secondsUntil(live, entry.id, room?.now) ?? 0)}</span>
					<div class="more">
						<LikeButton
							title={entry.song.title}
							liked={!!room?.library?.favorites.some((favorite) => songKey(favorite.song) === songKey(entry.song))}
							onclick={() => {
								const key = songKey(entry.song);
								if (room?.library?.favorites.some((favorite) => songKey(favorite.song) === key)) room?.send({ type: 'unfavorite', key });
								else room?.send({ type: 'favorite', song: entry.song, on: true });
							}}
						/>
						<QueueMenu
							{room}
							{entry}
							{index}
							length={live.queue.length}
							prep={room?.prep[entry.song.id]}
							{hostKey}
							{line}
							onsingers={() => (editing = entry.id)}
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
	/* A song with no singer yet (approved mockup 2026-12-04). */
	.qtext span.open {
		color: var(--gold);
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
	}
	.tools {
		display: flex;
		gap: 0.5rem;
	}
	.tools :global(svg) {
		color: var(--pink);
	}
	/* Every row shares the list's columns (subgrid), so prep, singers and wait line up. */
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: 1.5rem auto minmax(10rem, 1fr) auto auto auto auto;
		gap: 0.5rem 0.75rem;
	}
	/* Wide: one line a song. The title gets the room it needs, up to two lines. */
	ol li {
		grid-column: 1 / -1;
		display: grid;
		grid-template-columns: subgrid;
		grid-template-areas: 'n art text status actions wait more';
		align-items: center;
		gap: 0.5rem 0.75rem;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	ol li.empty {
		display: block;
		color: var(--muted);
	}
	.n {
		grid-area: n;
		color: var(--faint);
		font-weight: 700;
		text-align: center;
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
	.status {
		grid-area: status;
		min-width: 0;
		max-width: 16rem;
	}
	.actions {
		grid-area: actions;
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.actions .btn {
		white-space: nowrap;
	}
	.wait {
		grid-area: wait;
		white-space: nowrap;
		text-align: end;
	}
	.more {
		grid-area: more;
		display: flex;
		align-items: center;
	}
	.qtext span.battle,
	.btn.on {
		color: var(--pink);
	}
	.qtext span.team {
		color: var(--team);
	}
	.editor {
		grid-column: 1 / -1;
		padding: 0.75rem;
		border-radius: var(--radius);
		background: var(--surface);
		border: 1px solid var(--border-strong);
	}
	/* Medium: the song, its wait and menu on top; its prep, singers and length under it. */
	@container (max-width: 47.5rem) {
		ol {
			grid-template-columns: 1.5rem auto minmax(0, 1fr) auto auto;
		}
		ol li {
			grid-template-areas:
				'n art text wait more'
				'. status status actions actions';
		}
		.status {
			max-width: none;
		}
		.actions {
			justify-content: flex-end;
		}
	}
	/* Narrow: the song and its menu, then its prep and wait, then its singers and length. */
	@container (max-width: 30rem) {
		ol {
			grid-template-columns: 1.5rem auto minmax(0, 1fr) auto;
		}
		ol li {
			grid-template-areas:
				'n art text more'
				'status status status wait'
				'actions actions actions actions';
			padding: 0.6rem;
		}
		.actions {
			flex-wrap: wrap;
			justify-content: flex-start;
		}
		.actions .singers {
			flex: 1;
		}
	}
</style>

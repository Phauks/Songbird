<script lang="ts">
	// Admin's queue card (approved Admin mockup, 2026-12-03): each song's prep, its singers, its
	// length (trim.ts), how long until it starts, move up, remove, and why it is not ready.
	import type { HelpTopicId, Problem } from '#lib/core/errors/problems.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import { secondsUntil, type QueueEntry, type RoomState } from '#lib/core/room/queue.ts';
	import { singerNames } from '#lib/client/words.ts';
	import { formatWait, type RoomConnection } from '#lib/client/room.svelte.ts';
	import { ChevronUp, GripVertical, X } from '#lib/ui/icons.ts';
	import { LENGTHS, lengthFrom, lengthKey } from '#lib/ui/song-length.ts';
	import PrepStatus from '#lib/ui/PrepStatus.svelte';
	import QueueProblem from '#lib/ui/QueueProblem.svelte';
	import SongArt from '#lib/ui/SongArt.svelte';
	import WhoSings from '#lib/ui/WhoSings.svelte';
	import BattleSheet from '#lib/ui/BattleSheet.svelte';
	import Swords from '@lucide/svelte/icons/swords';
	import { battlesOn, teamsOn } from '#lib/core/party/settings.ts';
	import { battleNames, battleStep, FORMAT_WORDS, teamName, TWIST_WORDS } from '#lib/client/party-words.ts';
	import { entryTeam } from '#lib/core/party/teams.ts';
	import Users from '@lucide/svelte/icons/users';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		live,
		hostKey,
		problems,
		knownSingers,
		held = null,
		onhelp
	}: {
		room: RoomConnection | null;
		live: RoomState | null;
		hostKey: string;
		problems: Problem[];
		knownSingers: string[];
		/** The song picked up with a controller (docs/controllers.md), drawn with a dashed ring. */
		held?: string | null;
		onhelp: (topic: HelpTopicId) => void;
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
		<span>{m.admin_queue_hint()}</span>
	</div>
	{#if live}
		<ol>
			{#each live.queue as entry, index (entry.id)}
				{@const team = teamFor(entry)}
				<li data-pad-entry={entry.id} class:held={held === entry.id}>
					<GripVertical size={20} color="var(--faint)" aria-hidden="true" />
					<span class="n">{index + 1}</span>
					<SongArt song={entry.song} size={40} radius={8} />
					<div class="qtext">
						<strong dir="auto">{entry.song.title}</strong>
						<span dir="auto" class:battle={!!entry.battle} class:team={!!team} class:open={!entry.singer} style:--team={team ? `var(--${team.id})` : undefined}>{songLine(entry)}</span>
						<PrepStatus prep={room?.prep[entry.song.id]} {hostKey} reason={!problems.some((problem) => problem.songId === entry.song.id)} />
					</div>
					<button
						class="btn ghost"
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
					<QueueProblem songId={entry.song.id} {problems} {hostKey} {onhelp} />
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
		{#if battleFor}
			<BattleSheet {room} {live} entry={battleFor} known={knownSingers} onclose={() => (battling = null)} />
		{/if}
	{/if}
</section>

<style>
	/* A song with no singer yet (approved mockup 2026-12-04). */
	.qtext span.open {
		color: var(--gold);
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
	.qtext span.battle,
	.btn.on {
		color: var(--pink);
	}
	.qtext span.team {
		color: var(--team);
	}
	.editor {
		flex-basis: 100%;
		padding: 0.75rem;
		border-radius: var(--radius);
		background: var(--surface);
		border: 1px solid var(--border-strong);
	}
	@media (max-width: 640px) {
		.wait {
			display: none;
		}
	}
</style>

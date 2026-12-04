<script lang="ts">
	// The host's Battle sheet (approved party modes mockup, board "Host · Battle", 2026-12-04):
	// who battles, on which song, the format, who wins, rounds, and the mic each singer will have.
	import { MAX_NAME_LENGTH, normalizeName, sameSinger, singersOf, type QueueEntry, type RoomState } from '#lib/core/room/queue.ts';
	import { battleMics, battleRules, defaultRules, MAX_BATTLE_SINGERS, type Battle } from '#lib/core/party/battle.ts';
	import { BATTLE_FORMATS, BATTLE_JUDGES, type BattleFormat, type BattleJudge, type BattleRounds } from '#lib/core/party/settings.ts';
	import { scoringOn } from '#lib/core/singing/live-score.ts';
	import { FORMAT_WORDS, JUDGE_WORDS } from '#lib/client/party-words.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { formatDuration, type RoomConnection } from '#lib/client/room.svelte.ts';
	import { micName } from '#lib/ui/mics.ts';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { Check, TriangleAlert, UserPlus, X } from '#lib/ui/icons.ts';
	import Swords from '@lucide/svelte/icons/swords';
	import Mic from '@lucide/svelte/icons/mic';
	import Smartphone from '@lucide/svelte/icons/smartphone';
	import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right';
	import ListPlus from '@lucide/svelte/icons/list-plus';
	import Play from '@lucide/svelte/icons/play';
	import { m } from '#lib/paraglide/messages.js';
	import { untrack } from 'svelte';

	let {
		room,
		live,
		entry,
		known,
		onclose
	}: {
		room: RoomConnection | null;
		live: RoomState;
		entry: QueueEntry;
		/** Everyone who has sung or queued tonight, offered in the name box. */
		known: readonly string[];
		onclose: () => void;
	} = $props();

	// The sheet edits a copy; nothing changes in the room until the host saves.
	const start = untrack(() => ({ battle: entry.battle ?? null, rules: entry.battle ?? defaultRules(live.party), singers: entry.battle?.singers ?? singersOf(entry) }));
	const rules = start.rules;
	let singers = $state<string[]>([...start.singers]);
	let format = $state<BattleFormat>(rules.format);
	let judge = $state<BattleJudge>(rules.judge);
	let rounds = $state<BattleRounds>(rules.rounds);
	let draft = $state('');

	const judges = $derived(BATTLE_JUDGES.filter((value) => value !== 'cheers' || format === 'turns'));
	const draftBattle = $derived<Battle>({ id: '', singers, ...battleRules({ format, judge, rounds }), round: 1, turn: 0 });
	const mics = $derived(battleMics(live.mics, entry, draftBattle));
	const wired = $derived(mics.plan.find((p) => p.mic?.kind === 'wired')?.name);
	const phone = $derived(mics.plan.find((p) => p.mic?.kind === 'phone')?.name);
	const ready = $derived(singers.length >= 2 && singers.length <= MAX_BATTLE_SINGERS);
	const needsScore = $derived((judge === 'score' || judge === 'half') && !scoringOn(live.scoring));
	const suggestions = $derived(known.filter((name) => !singers.some((s) => sameSinger(s, name))));
	const listId = $props.id();

	function add() {
		const name = normalizeName(draft);
		if (!name || singers.length >= MAX_BATTLE_SINGERS || singers.some((s) => sameSinger(s, name))) return;
		singers = [...singers, name];
		draft = '';
	}

	function pickFormat(value: BattleFormat) {
		format = value;
		if (value !== 'turns' && judge === 'cheers') judge = 'score';
	}

	/** The first two singers trade places, so they trade mics (mic 1 goes to the first). */
	function swap() {
		if (singers.length >= 2) singers = [singers[1], singers[0], ...singers.slice(2)];
	}

	function save(next: boolean) {
		if (!ready) return;
		room?.send({ type: 'battle', entryId: entry.id, battle: { singers, format, judge: battleRules({ format, judge, rounds }).judge, rounds } });
		if (next) {
			room?.send({ type: 'move', entryId: entry.id, toIndex: 0 });
			if (!live.nowPlaying) room?.send({ type: 'next' });
		}
		onclose();
	}

	function end() {
		room?.send({ type: 'battle', entryId: entry.id, battle: null });
		onclose();
	}
</script>

<Sheet title={m.battle_sheet_title()} {onclose} size="wide">
	<div class="body">
		<section>
			<h2>{m.battle_singers()}</h2>
			<ul class="singers">
				{#each singers as name (name)}
					<li class="chip selected">
						<span dir="auto">{name}</span>
						<button class="btn ghost icon" aria-label={m.battle_remove_singer({ name })} onclick={() => (singers = singers.filter((s) => s !== name))}>
							<X size={16} aria-hidden="true" />
						</button>
					</li>
				{/each}
			</ul>
			{#if singers.length < MAX_BATTLE_SINGERS}
				<div class="add">
					<input
						bind:value={draft}
						{@attach typing({ maxGraphemes: MAX_NAME_LENGTH })}
						list={listId}
						autocomplete="off"
						enterkeyhint="done"
						placeholder={m.battle_name_placeholder()}
						aria-label={m.battle_add_singer()}
						onkeydown={(event) => event.key === 'Enter' && add()}
					/>
					<datalist id={listId}>
						{#each suggestions as name (name)}<option value={name}></option>{/each}
					</datalist>
					<button class="btn ghost" disabled={!normalizeName(draft)} onclick={add}><UserPlus size={18} aria-hidden="true" />{m.battle_add_singer()}</button>
				</div>
			{/if}
			<p class="small">{m.battle_singers_limit()}</p>
		</section>

		<section class="song">
			<SongArt song={entry.song} size={48} radius={10} />
			<div>
				<strong dir="auto">{entry.song.title}</strong>
				<span dir="auto">{entry.song.artist} · {formatDuration(entry.song.duration)}</span>
			</div>
		</section>

		<Choices look="chips" title={m.battle_format()} value={format} items={BATTLE_FORMATS.map((value) => ({ value, label: FORMAT_WORDS[value].name() }))} onpick={pickFormat} />
		<p class="small">{FORMAT_WORDS[format].note()}</p>
		<Choices look="chips" title={m.battle_judge()} value={judge} items={judges.map((value) => ({ value, label: JUDGE_WORDS[value].name() }))} onpick={(value) => (judge = value)} />
		{#if format !== 'turns'}<p class="small">{m.battle_judge_cheers_note()}</p>{/if}
		{#if needsScore}<p class="small warn">{m.battle_needs_scoring()}</p>{/if}
		<Choices
			look="chips"
			title={m.battle_rounds()}
			value={rounds}
			items={[
				{ value: 1 as const, label: m.battle_rounds_1() },
				{ value: 3 as const, label: m.battle_rounds_3() }
			]}
			onpick={(value) => (rounds = value)}
		/>

		<section>
			<h2>{m.battle_mics()}</h2>
			<ul class="mics">
				{#each mics.plan as { name, mic } (name)}
					<li>
						{#if mic?.kind === 'phone'}<Smartphone size={20} aria-hidden="true" />{:else}<Mic size={20} aria-hidden="true" />{/if}
						<span dir="auto">{mic ? micName(mic) : m.battle_mic_none()} · {name}</span>
						{#if mic && mic.delay !== null}
							<span class="ok"><Check size={16} aria-hidden="true" />{m.battle_delay_checked()}</span>
						{:else if mic}
							<span class="warn">{m.battle_delay_unchecked()}</span>
						{/if}
					</li>
				{/each}
			</ul>
			{#if mics.mixed && wired && phone}
				<p class="notice"><TriangleAlert size={18} aria-hidden="true" />{m.battle_mixed_mics({ wired, phone })}</p>
			{/if}
			{#if format !== 'turns' && singers.length >= 2}
				<button class="btn ghost" onclick={swap}><ArrowLeftRight size={18} aria-hidden="true" />{m.battle_swap_mics()}</button>
			{/if}
		</section>

		<div class="actions">
			{#if entry.battle}<button class="btn ghost" onclick={end}><Swords size={18} aria-hidden="true" />{m.battle_end()}</button>{/if}
			<button class="btn ghost" disabled={!ready} onclick={() => save(false)}><ListPlus size={18} aria-hidden="true" />{m.battle_save()}</button>
			<button class="btn primary" disabled={!ready} onclick={() => save(true)}><Play size={18} aria-hidden="true" />{m.battle_sing_next()}</button>
		</div>
	</div>
</Sheet>

<style>
	.body {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
		overflow-y: auto;
	}
	section {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	h2 {
		margin: 0;
		font-size: var(--text-small);
		font-weight: 700;
		color: var(--muted);
	}
	.singers {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.singers li {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding-inline-end: 0.25rem;
	}
	.add {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.add input {
		flex: 1;
		min-width: 10rem;
		min-height: var(--tap);
		padding: 0 0.75rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--bg);
		color: var(--text);
		font-size: 1.05rem;
	}
	.song {
		flex-direction: row;
		align-items: center;
		gap: 0.75rem;
		padding: 0.6rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.song div {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.song span {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.small {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.warn {
		color: var(--gold);
	}
	.mics {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.mics li {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.5rem;
		min-height: var(--tap);
		padding: 0 0.6rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.mics li > span:first-of-type {
		flex: 1;
	}
	.ok {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		color: var(--good-text);
		font-size: var(--text-small);
	}
	.mics .warn {
		font-size: var(--text-small);
	}
	.notice {
		display: flex;
		gap: 0.5rem;
		align-items: flex-start;
		margin: 0;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		background: var(--warn-bg);
		border: 1px solid var(--warn-border);
		color: var(--text);
		font-size: var(--text-small);
	}
	.notice :global(svg) {
		flex: none;
		color: var(--gold);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 0.5rem;
	}
</style>

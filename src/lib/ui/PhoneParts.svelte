<script lang="ts">
	// A singer's own view of a duet or group song on their phone, from the approved duet mockups
	// (2026-12-03): before the song, pick which part to sing and see your first lines; while it
	// plays, your lines with a count to your next one. The host can change parts at any time.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import { SongPartsFetch } from '#lib/client/song-parts.svelte.ts';
	import { castFor, partsAt, partsFor, whoSings, type PartId } from '#lib/core/lyrics/parts.ts';
	import { sameSinger, singersOf, type QueueEntry } from '#lib/core/room/queue.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { joinNames } from '#lib/ui/library-format.ts';
	import { SLOT_COLORS } from '#lib/ui/mics.ts';
	import { castName, partName } from '#lib/ui/parts-format.ts';

	let {
		room,
		entry,
		name,
		partsRev,
		playing,
		songTime
	}: {
		room: RoomConnection | null;
		entry: QueueEntry;
		name: string;
		partsRev: number;
		/** The song on stage has begun: show the singer's lines instead of the part picker. */
		playing: boolean;
		songTime: number;
	} = $props();

	const parts = new SongPartsFetch();
	$effect(() => parts.follow(entry.song.id, partsRev, room?.prep[entry.song.id]?.step));

	const singers = $derived(singersOf(entry));
	const me = $derived(singers.findIndex((other) => sameSinger(other, name)));
	const duet = $derived.by(() => {
		if (!parts.lines.length || singers.length < 2) return null;
		const song = partsFor(parts.lines, parts.saved, singers.length);
		return { song, cast: castFor(singers.length, song.parts, entry.cast) };
	});
	const colorOf = (slot: number) => SLOT_COLORS[slot % SLOT_COLORS.length];
	const mine = $derived(duet && me >= 0 ? (duet.cast[me] ?? []) : []);
	const choice = $derived(mine.join(','));

	/** Each part with how many lines it has and who else sings it. */
	const choices = $derived.by(() => {
		if (!duet) return [];
		const { song, cast } = duet;
		const others = (ids: PartId[]) =>
			singers.filter((_, slot) => slot !== me && ids.every((id) => cast[slot]?.includes(id)) && (ids.length > 0 || cast[slot]?.length === 0));
		const lineCount = (id: PartId) => song.lines.filter((line) => partsAt(line, 0).includes(id)).length;
		return [
			...song.parts.map((part, i) => ({
				value: part.id,
				letter: part.id,
				title: partName(part),
				sub: m.phone_parts_lines({ count: lineCount(part.id) }),
				taken: others([part.id]),
				color: colorOf(i)
			})),
			{
				value: '',
				letter: m.parts_tag_all(),
				title: m.parts_everyone_only(),
				sub: m.phone_parts_lines({ count: song.lines.filter((line) => line.parts.length === 0).length }),
				taken: others([]),
				color: 'var(--text)'
			}
		];
	});

	function pick(value: string) {
		room?.send({ type: 'setPart', entryId: entry.id, singer: name, parts: value ? value.split(',') : [] });
	}

	/** Each line with who sings it, as the phone tags it: You, a name, or All. */
	const lines = $derived.by(() => {
		if (!duet) return [];
		return parts.lines.map((line, index) => {
			const who = whoSings(duet.song, duet.cast, index, line.text.split(/\s+/).length);
			const mineNow = !!who && who.slots.includes(me);
			const tag = !who
				? ''
				: who.everyone
					? m.parts_tag_all()
					: mineNow
						? m.phone_parts_you()
						: joinNames(who.slots.map((slot) => singers[slot]));
			return { ...line, index, mine: mineNow, everyone: !!who?.everyone, tag };
		});
	});
	const myLines = $derived(lines.filter((line) => line.mine));
	const current = $derived(lines.findLastIndex((line) => line.start <= songTime));
	const shown = $derived(lines.slice(Math.max(0, current - 1), Math.max(0, current - 1) + 6));
	/** Seconds until the singer's next line, shown when it is close and they are not singing now. */
	const nextIn = $derived.by(() => {
		if (current >= 0 && lines[current]?.mine && songTime < lines[current].end) return null;
		const next = myLines.find((line) => line.start > songTime);
		const wait = next ? next.start - songTime : Infinity;
		return wait <= 10 ? Math.ceil(wait) : null;
	});
	const myColor = $derived(me >= 0 ? colorOf(me) : 'var(--text)');
</script>

{#if duet && me >= 0}
	<section class="parts" aria-labelledby="parts-{entry.id}">
		{#if !playing}
			<span class="eyebrow" id="parts-{entry.id}">{m.phone_parts_pick()}</span>
			<div class="choices" role="radiogroup" aria-labelledby="parts-{entry.id}">
				{#each choices as option (option.value)}
					<button
						class="choice"
						role="radio"
						aria-checked={choice === option.value}
						class:selected={choice === option.value}
						style:--part={option.color}
						onclick={() => pick(option.value)}
					>
						<span class="letter">{option.letter}</span>
						<span class="text">
							<strong dir="auto">{option.title}</strong>
							<span>{option.sub}</span>
						</span>
						<span class="taken" dir="auto">{option.taken.length ? joinNames(option.taken) : m.phone_parts_free()}</span>
					</button>
				{/each}
			</div>
			{#if myLines.length}
				<span class="eyebrow">{m.phone_parts_first_lines()}</span>
				<ul class="first">
					{#each myLines.slice(0, 2) as line (line.index)}
						<li><span class="time">{formatDuration(line.start)}</span><span dir="auto">{line.text}</span></li>
					{/each}
				</ul>
			{/if}
			<span class="hint">{m.phone_parts_host_can_change()}</span>
		{:else}
			<div class="me" id="parts-{entry.id}">
				<strong style:color={myColor}>{duet ? castName(duet.song, mine) : ''}</strong>
				{#if nextIn !== null}
					<span class="next" role="timer">{m.phone_parts_your_line_in({ seconds: nextIn })}</span>
				{/if}
			</div>
			<ol class="lines">
				{#each shown as line (line.index)}
					<li class:mine={line.mine} class:all={line.everyone} class:now={line.index === current} style:--me={myColor}>
						<span class="tag" dir="auto">{line.tag}</span>
						<span dir="auto">{line.text}</span>
					</li>
				{/each}
			</ol>
		{/if}
	</section>
{/if}

<style>
	.parts {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 14px;
		border-radius: 16px;
		background: var(--surface);
		border: 1px solid var(--border);
	}
	.choices {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.choice {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: var(--tap);
		padding: 10px 12px;
		border-radius: 14px;
		border: 2px solid var(--border);
		background: var(--surface-2);
		text-align: start;
	}
	.choice.selected {
		border-color: var(--part);
		background: color-mix(in srgb, var(--part) 12%, transparent);
	}
	.letter {
		flex: none;
		display: inline-grid;
		place-items: center;
		min-width: 34px;
		height: 34px;
		padding: 0 6px;
		border-radius: 10px;
		background: var(--part);
		color: var(--bg-stage);
		font-weight: 700;
	}
	.text {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.text span,
	.taken,
	.hint,
	.time {
		color: var(--muted);
		font-size: 0.9rem;
	}
	.first {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.first li {
		display: flex;
		gap: 10px;
	}
	.me {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}
	.next {
		padding: 4px 12px;
		border-radius: var(--radius-pill);
		background: var(--accent-soft);
		color: var(--gold);
		font-weight: 700;
	}
	.lines {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.lines li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px;
		border-radius: 12px;
		opacity: 0.6;
	}
	.lines li.mine,
	.lines li.all {
		opacity: 1;
		font-weight: 700;
		background: rgba(255, 255, 255, 0.04);
	}
	.lines li.mine.now {
		background: color-mix(in srgb, var(--me) 14%, transparent);
		font-size: 1.15em;
	}
	.tag {
		flex: none;
		padding: 2px 10px;
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.1);
		color: var(--muted);
		font-size: 0.8rem;
		font-weight: 700;
	}
	.mine .tag {
		background: var(--me);
		color: var(--bg-stage);
	}
	.all .tag {
		background: rgba(255, 255, 255, 0.18);
		color: var(--text);
	}
</style>

<script lang="ts">
	// Admin's "Parts for this song", from the approved duet mockup (2026-12-03): quick rules, the
	// song's parts, and each lyric line's tag. Tap a tag to change who sings the line; in split mode
	// tap a word to give the rest of the line to another part. Saved per song on the room server.
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import {
		MAX_PARTS,
		nextTag,
		partIds,
		setLineParts,
		takeTurnsByLine,
		takeTurnsByVerse,
		type PartId,
		type PartLine,
		type SongParts
	} from '#lib/core/parts.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { Plus, Split, Undo, Users } from '#lib/ui/icons.ts';
	import { SLOT_COLORS } from '#lib/ui/mics.ts';
	import { partName } from '#lib/ui/parts-format.ts';

	let {
		songId,
		song,
		lines,
		cast,
		colors,
		hostKey
	}: {
		songId: string;
		/** The parts in use now: saved ones, or the quick rules' when nothing is saved. */
		song: SongParts;
		lines: PartLine[];
		/** The parts each singer takes, to colour each part like its singer. */
		cast: PartId[][];
		/** The singers' colours, in order. */
		colors: readonly string[];
		hostKey: string;
	} = $props();

	/** The editor's copy; null until the host changes something. */
	let draft = $state<SongParts | null>(null);
	let history = $state<SongParts[]>([]);
	let splitting = $state(false);
	let everyoneOnChorus = $state(true);
	let saving = $state(false);
	let failed = $state(false);
	let editingFor = '';
	$effect(() => {
		// A different song starts clean.
		if (songId !== editingFor) {
			editingFor = songId;
			draft = null;
			history = [];
		}
	});
	const work = $derived(draft ?? song);
	const toCheck = $derived(work.lines.filter((line) => line.unsure).length);

	function change(next: SongParts) {
		history = [...history.slice(-29), work];
		draft = next;
		failed = false;
	}

	function undo() {
		const last = history[history.length - 1];
		if (!last) return;
		history = history.slice(0, -1);
		draft = last;
	}

	/** Each part's colour: its first singer's, else the colour its letter would get. */
	function colorOf(id: PartId): string {
		const slot = cast.findIndex((ids) => ids.includes(id));
		if (slot >= 0) return colors[slot] ?? SLOT_COLORS[slot % SLOT_COLORS.length];
		const i = work.parts.findIndex((p) => p.id === id);
		return SLOT_COLORS[Math.max(0, i) % SLOT_COLORS.length];
	}

	function tagText(ids: readonly PartId[]): string {
		return ids.length === 0 ? m.parts_tag_all() : ids.join('+');
	}

	function cycle(index: number) {
		const line = work.lines[index];
		change(setLineParts(work, index, nextTag(work, line.parts), line.switchAt, line.then));
	}

	function cycleRest(index: number) {
		const line = work.lines[index];
		if (line.switchAt === undefined) return;
		change(setLineParts(work, index, line.parts, line.switchAt, nextTag(work, line.then ?? [])));
	}

	function splitAt(index: number, word: number) {
		const line = work.lines[index];
		if (word === 0 || word === line.switchAt) return change(setLineParts(work, index, line.parts));
		change(setLineParts(work, index, line.parts, word, line.then ?? nextTag(work, line.parts)));
	}

	function rule(kind: 'verse' | 'line') {
		const apply = kind === 'verse' ? takeTurnsByVerse : takeTurnsByLine;
		change(apply(lines, work.parts, { everyoneOnChorus }));
	}

	function addPart() {
		const id = partIds(work.parts.length + 1)[work.parts.length];
		if (!id) return;
		change({ ...work, parts: [...work.parts, { id, label: '' }] });
	}

	async function send(method: 'PUT' | 'DELETE') {
		saving = true;
		failed = false;
		try {
			const response = await fetch(`/api/songs/${encodeURIComponent(songId)}/parts`, {
				method,
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: method === 'PUT' ? JSON.stringify(work) : undefined
			});
			if (!response.ok) throw new Error(String(response.status));
			// The room tells every screen to read the parts again (RoomState.partsRev).
			draft = null;
			history = [];
		} catch {
			failed = true;
		} finally {
			saving = false;
		}
	}

	const words = (text: string) => text.split(/\s+/).filter(Boolean);
</script>

<section class="parts" aria-labelledby="parts-{songId}">
	<div class="head">
		<h2 id="parts-{songId}"><Users size={20} aria-hidden="true" />{m.parts_editor_title()}</h2>
		<span class="note">
			{#if work.source === 'saved'}{m.parts_source_saved()}{:else if work.source === 'none'}{m.parts_source_none()}{:else}{m.parts_source_rule()}{/if}
			{#if toCheck}· {m.parts_to_check({ count: toCheck })}{/if}
		</span>
	</div>

	<div class="rules">
		<button class="btn" onclick={() => rule('verse')}>{m.parts_rule_verse()}</button>
		<button class="btn" onclick={() => rule('line')}>{m.parts_rule_line()}</button>
		<label class="check"><input type="checkbox" bind:checked={everyoneOnChorus} />{m.parts_rule_chorus()}</label>
	</div>

	<div class="chips">
		{#each work.parts as part (part.id)}
			<span class="chip part"><span class="letter" style:background={colorOf(part.id)}>{part.id}</span><span dir="auto">{partName(part)}</span></span>
		{/each}
		<span class="chip part"><span class="letter all">{m.parts_tag_all()}</span>{m.parts_everyone()}</span>
		{#if work.parts.length < MAX_PARTS}
			<button class="btn ghost" onclick={addPart}><Plus size={18} aria-hidden="true" />{m.parts_add()}</button>
		{/if}
	</div>

	<ol class="lines">
		{#each work.lines as line, index (index)}
			{@const text = words(lines[index]?.text ?? line.text)}
			<li class:unsure={line.unsure}>
				<span class="time">{formatDuration(lines[index]?.start ?? 0)}</span>
				<button
					class="tag"
					style:--tag={line.parts.length === 1 ? colorOf(line.parts[0]) : 'var(--text)'}
					aria-label={m.parts_tag_label({ line: index + 1, who: tagText(line.parts) })}
					onclick={() => cycle(index)}>{tagText(line.parts)}</button
				>
				<span class="text" dir="auto">
					{#each text as word, k (k)}
						{#if line.switchAt === k && line.then}<button
								class="tag small"
								style:--tag={line.then.length === 1 ? colorOf(line.then[0]) : 'var(--text)'}
								aria-label={m.parts_tag_rest_label({ line: index + 1, who: tagText(line.then) })}
								onclick={() => cycleRest(index)}>{tagText(line.then)}</button
							>{/if}
						{#if splitting}<button class="word" onclick={() => splitAt(index, k)}>{word}</button>{:else}<span
								class="word"
								style:color={line.switchAt !== undefined && k >= line.switchAt && line.then?.length === 1 ? colorOf(line.then[0]) : null}
								>{word}</span
							>{/if}{' '}
					{/each}
				</span>
				{#if line.unsure}<span class="check-me">{m.parts_unsure()}</span>{/if}
			</li>
		{/each}
	</ol>

	<p class="note">{splitting ? m.parts_split_tip() : m.parts_tip()}</p>
	<div class="actions">
		<button class="btn" class:selected={splitting} aria-pressed={splitting} onclick={() => (splitting = !splitting)}
			><Split size={18} aria-hidden="true" />{m.parts_split()}</button
		>
		<button class="btn ghost" disabled={!history.length} onclick={undo}><Undo size={18} aria-hidden="true" />{m.parts_undo()}</button>
		{#if song.source === 'saved' && !draft}
			<button class="btn ghost" disabled={saving} onclick={() => send('DELETE')}>{m.parts_forget()}</button>
		{/if}
		<button class="btn primary" disabled={!draft || saving} onclick={() => send('PUT')}>{m.parts_save()}</button>
	</div>
	{#if failed}<p class="problem" role="alert">{m.parts_save_failed()}</p>{/if}
</section>

<style>
	.parts {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
	}
	h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--text-title);
	}
	.note {
		color: var(--muted);
		font-size: var(--text-note);
	}
	p.note {
		margin: 0;
	}
	.rules,
	.chips,
	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		min-height: var(--tap);
	}
	.check input {
		width: 22px;
		height: 22px;
	}
	.part {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}
	.letter {
		display: inline-grid;
		place-items: center;
		min-width: 26px;
		height: 26px;
		padding: 0 6px;
		border-radius: 7px;
		color: var(--bg-stage);
		font-weight: 700;
		font-size: 0.85rem;
	}
	.letter.all {
		background: rgba(255, 255, 255, 0.14);
		color: var(--text);
	}
	.lines {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin: 0;
		padding: 0;
		list-style: none;
		max-height: 420px;
		overflow-y: auto;
	}
	li {
		display: flex;
		align-items: center;
		gap: 0.7rem;
		padding: 4px 8px;
		border-radius: 10px;
		background: rgba(255, 255, 255, 0.03);
	}
	li.unsure {
		background: rgba(255, 209, 102, 0.08);
	}
	.time {
		flex: none;
		width: 3.2em;
		color: var(--faint);
		font-variant-numeric: tabular-nums;
	}
	.tag {
		flex: none;
		min-width: var(--tap);
		min-height: var(--tap);
		padding: 0 10px;
		border-radius: 10px;
		border: 1px solid color-mix(in srgb, var(--tag) 60%, transparent);
		background: color-mix(in srgb, var(--tag) 22%, transparent);
		color: var(--tag);
		font-weight: 700;
	}
	.tag.small {
		min-width: 36px;
		min-height: 36px;
		margin-inline-end: 0.3em;
	}
	.text {
		flex: 1;
		min-width: 0;
	}
	button.word {
		min-height: var(--tap);
		padding: 0 4px;
		border: 1px dashed var(--border-strong);
		border-radius: 6px;
		background: transparent;
	}
	.check-me {
		flex: none;
		color: var(--gold);
		font-size: 0.85rem;
	}
	.problem {
		margin: 0;
		color: var(--danger);
	}
</style>

<script lang="ts">
	// "Who's singing", built from the approved WhoSings board (pitch and scoring mockups, 2026-12-03).
	// For the song that is playing it also picks each singer's mic; for a queued song, only names.
	import { MAX_NAME_LENGTH, MAX_PARTNERS, normalizeName, sameSinger, singersOf, type Mic, type QueueEntry } from '#lib/core/room/queue.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Field from '#lib/ui/kit/Field.svelte';
	import { micStatus, micTitle, SLOT_COLORS } from '#lib/ui/mics.ts';
	import { typing as typedText } from '#lib/client/keyboard.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PartId, SongParts } from '#lib/core/lyrics/parts.ts';
	import { castName, partOption } from '#lib/ui/parts-format.ts';

	let {
		entry,
		known,
		mics = null,
		onsingers,
		onassign,
		onswap,
		pitchOf = () => undefined,
		parts = null,
		cast = [],
		onpart,
		heading = true
	}: {
		entry: QueueEntry;
		/** Shows the card title; off where a panel around it already has one (the Singers panel). */
		heading?: boolean;
		/** Everyone who has sung or queued tonight, offered in the name menus. */
		known: readonly string[];
		/** The room's mics, for the song that is playing; null for a queued song. */
		mics?: readonly Mic[] | null;
		onsingers: (singer: string, partners: string[]) => void;
		onassign?: (micId: string, singer: string | null) => void;
		onswap?: (a: string, b: string) => void;
		/** The latest pitch heard on a mic this song, for "Hearing them" or "Quiet". */
		pitchOf?: (micId: string) => number | null | undefined;
		/** Duets and groups: the song's parts, and the parts each singer takes now (duet mockups, 2026-12-03). */
		parts?: SongParts | null;
		cast?: PartId[][];
		onpart?: (singer: string, parts: PartId[]) => void;
	} = $props();

	/** The Part menu: each part, all parts together, and everyone lines only. */
	const partChoices = $derived.by(() => {
		if (!parts || !onpart || parts.parts.length === 0) return [];
		const single = parts.parts.map((p) => ({ value: p.id, text: partOption(p) }));
		const all = parts.parts.length > 1 ? [{ value: parts.parts.map((p) => p.id).join(','), text: m.parts_all() }] : [];
		return [...single, ...all, { value: '', text: m.parts_everyone_only() }];
	});

	function choicesFor(slot: number) {
		const now = (cast[slot] ?? []).join(',');
		if (!parts || partChoices.some((choice) => choice.value === now)) return partChoices;
		return [{ value: now, text: castName(parts, cast[slot] ?? []) }, ...partChoices];
	}

	const ROLES = [m.whosings_role_1, m.whosings_role_2, m.whosings_role_3, m.whosings_role_4];
	const role = (slot: number) => (ROLES[slot] ?? m.whosings_role_other)();
	const NEW = '\u0000new';
	const REMOVE = '\u0000remove';

	// A song with no singer yet shows one empty slot to pick from.
	const names = $derived(entry.singer ? singersOf(entry) : ['']);
	/** The slot whose name is being typed: an existing slot, or names.length for "Add a singer". */
	let typing = $state<number | null>(null);
	let draft = $state('');

	function micOf(name: string): Mic | undefined {
		return mics?.find((mic) => mic.singer !== null && sameSinger(mic.singer, name));
	}

	function save(list: string[]) {
		const [singer, ...partners] = list;
		if (singer) onsingers(singer, partners);
	}

	function pickName(slot: number, value: string) {
		if (value === NEW) {
			typing = slot;
			draft = '';
			return;
		}
		if (value === REMOVE) return save(names.filter((_, index) => index !== slot));
		const list = [...names];
		list[slot] = value;
		save(list);
	}

	function submitDraft(event: SubmitEvent) {
		event.preventDefault();
		const name = normalizeName(draft);
		if (!name || typing === null) return;
		const list = [...names];
		list[typing] = name;
		save(list);
		typing = null;
	}

	function pickMic(name: string, micId: string) {
		if (micId) onassign?.(micId, name);
		else {
			const current = micOf(name);
			if (current) onassign?.(current.id, null);
		}
	}

	/** The mics of the first two singers who have one; "Swap mics" trades them. */
	const swapPair = $derived.by(() => {
		const held = names.map(micOf).filter((mic): mic is Mic => !!mic);
		return held.length >= 2 ? ([held[0].id, held[1].id] as const) : null;
	});

	/** Names for a slot's menu: tonight's singers, with the slot's own name kept first. */
	function choices(current: string): string[] {
		return [current, ...known.filter((name) => !sameSinger(name, current))];
	}
</script>

<section class="who" aria-labelledby="who-{entry.id}">
	<div class="head">
		{#if heading}
			<CardTitle id="who-{entry.id}">{mics ? m.whosings_title_live() : m.whosings_title_queued({ title: entry.song.title })}</CardTitle>
		{:else}
			<h2 id="who-{entry.id}" class="visually-hidden">{m.whosings_title_live()}</h2>
		{/if}
		<span class="note">
			{mics ? m.whosings_note_live() : m.whosings_note_queued()}
		</span>
	</div>

	{#each [...names, ...(typing === names.length ? [''] : [])] as name, slot (slot)}
		{@const mic = name ? micOf(name) : undefined}
		{@const status = micStatus(mic, mic ? pitchOf(mic.id) : undefined)}
		<div class="slot">
			<span class="dot" style:background={SLOT_COLORS[slot % SLOT_COLORS.length]} aria-hidden="true"></span>
			{#if typing === slot}
				<form class="field grow" onsubmit={submitDraft}>
					<label for="name-{entry.id}-{slot}">{role(slot)}</label>
					<div class="row">
						<!-- svelte-ignore a11y_autofocus -->
						<input
							id="name-{entry.id}-{slot}"
							bind:value={draft}
							{@attach typedText({ maxGraphemes: MAX_NAME_LENGTH })}
							autocomplete="off"
							enterkeyhint="done"
							placeholder={m.whosings_name_placeholder()}
							autofocus
						/>
						<button class="btn primary" type="submit" disabled={!normalizeName(draft)}>{m.common_save()}</button>
						<button class="btn ghost" type="button" onclick={() => (typing = null)}>{m.common_cancel()}</button>
					</div>
				</form>
			{:else}
				<Field label={role(slot)} grow>
					<select value={name} onchange={(event) => pickName(slot, event.currentTarget.value)}>
						{#each choices(name) as option (option)}<option value={option} disabled={!option}>{option || m.queue_pick_singer()}</option>{/each}
						<option value={NEW}>{m.whosings_someone_new()}</option>
						{#if slot > 0}<option value={REMOVE}>{m.whosings_take_off()}</option>{/if}
					</select>
				</Field>
				{#if partChoices.length && names.length > 1 && name}
					<Field label={m.parts_part()} grow>
						<select
							value={(cast[slot] ?? []).join(',')}
							onchange={(event) => onpart?.(name, event.currentTarget.value ? event.currentTarget.value.split(',') : [])}
						>
							{#each choicesFor(slot) as choice (choice.value)}<option value={choice.value}>{choice.text}</option>{/each}
						</select>
					</Field>
				{/if}
				{#if mics}
					<Field label={m.whosings_mic()} grow>
						<select value={mic?.id ?? ''} onchange={(event) => pickMic(name, event.currentTarget.value)}>
							{#each mics as option (option.id)}<option value={option.id}>{micTitle(option)}</option>{/each}
							<option value="">{m.whosings_no_mic()}</option>
						</select>
					</Field>
					<span class="status" style:color={status.color}>{status.text}</span>
				{/if}
			{/if}
		</div>
	{/each}

	<div class="actions">
		<button
			class="btn ghost dashed"
			disabled={names.length > MAX_PARTNERS || typing !== null}
			onclick={() => {
				typing = names.length;
				draft = '';
			}}>{m.whosings_add()}</button
		>
		{#if mics}
			<button class="btn ghost" disabled={!swapPair} onclick={() => swapPair && onswap?.(swapPair[0], swapPair[1])}>{m.whosings_swap()}</button>
		{/if}
	</div>
</section>

<style>
	.who {
		flex-basis: 100%;
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: baseline;
		gap: 0.5rem;
	}
	.note {
		color: var(--muted);
		font-size: var(--text-note);
	}
	.slot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
		padding: 0.85rem;
		border-radius: 1rem;
		background: var(--surface-3);
	}
	.dot {
		width: 1rem;
		height: 1rem;
		border-radius: 50%;
		flex: none;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.grow {
		flex: 1 1 13rem;
		min-width: 0;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	select,
	input {
		min-height: 48px;
		padding: 0 0.75rem;
		border-radius: 0.75rem;
		border: 1px solid var(--border);
		background: var(--bg);
		color: var(--text);
		font-size: 1.05rem;
	}
	input {
		flex: 1 1 10rem;
		min-width: 0;
	}
	.status {
		flex: none;
		font-weight: 700;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
	}
	.dashed {
		border-style: dashed;
	}
</style>

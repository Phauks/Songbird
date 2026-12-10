<script lang="ts">
	// Phone For you tab, from the approved suggestion mockups (Trevor, 2026-12-03): "You'd sing
	// these well" (voice fit) and "You might like" (taste) kept separate, plus Duet and The room.
	// No note after adding, hiding or a range check (Trevor, 2026-12-05: "we don't need this inline
	// confirmation"): the + turns into a check while the song is in the queue (AddButton), a hidden
	// song leaves the list, and a finished range check shows as the lists it fills.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { SuggestedSong } from '#lib/core/suggest/rank.ts';
	import type { SuggestMode } from '#lib/core/suggest/messages.ts';
	import { sameSinger } from '#lib/core/room/queue.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { Plus } from '#lib/ui/icons.ts';
	import AddButton from '#lib/ui/AddButton.svelte';
	import Users from '@lucide/svelte/icons/users';
	import SongArt from '#lib/ui/SongArt.svelte';
	import SongFitView from '#lib/ui/SongFitView.svelte';
	import RangeCheckView from '#lib/ui/RangeCheckView.svelte';
	import { badgeOf, whyOf } from '#lib/ui/suggest-format.ts';

	let {
		room,
		name,
		micAllowed,
		queued,
		onremove
	}: {
		room: RoomConnection;
		name: string;
		micAllowed: boolean;
		/** In the queue for this person: its + shows a check (AddButton). */
		queued: (song: Song) => boolean;
		/** Takes a song this device added back out of the queue; undefined when it added none. */
		onremove?: (song: Song) => (() => void) | undefined;
	} = $props();

	let mode = $state<SuggestMode>('me');
	let partner = $state<string | null>(null);
	let open = $state<SuggestedSong | null>(null);
	let checking = $state(false);

	// Asks again whenever the list being looked at changes, and when the connection comes back.
	$effect(() => {
		if (!room.connected) return;
		if (mode === 'duet' && partner) room.send({ type: 'suggest', mode: 'duet', partner });
		else if (mode !== 'duet') room.send({ type: 'suggest', mode });
	});

	/** The answer for what is on screen (an older one is not shown for a different choice). */
	const view = $derived.by(() => {
		const v = room.suggestions;
		if (!v || v.mode !== mode) return null;
		if (mode === 'duet' && !(partner && v.partner && sameSinger(v.partner, partner))) return null;
		return v;
	});
	const partners = $derived(room.suggestions?.partners ?? []);
	const duet = $derived(mode === 'duet');
	const voice = $derived(view?.voice ?? null);
	const learned = $derived(!!voice && (voice.songs > 0 || voice.rangeCheck));
	const offerCheck = $derived(!!view?.rangeCheck && micAllowed && mode === 'me' && !learned);

	function add(s: SuggestedSong, key = s.fit?.keyShift ?? 0) {
		room.send({
			type: 'enqueue',
			song: s.song,
			singer: name,
			partners: duet && partner ? [partner] : undefined,
			key: key || undefined
		});
	}

	function notForMe(s: SuggestedSong) {
		room.send({ type: 'notForMe', key: s.key });
		open = null;
	}

	function wellNote(): string {
		if (!voice || !learned) return '';
		return voice.songs ? m.suggest_well_from_songs({ count: voice.songs }) : m.suggest_well_from_check();
	}

	function likeNote(): string {
		const artists = view?.likeArtists ?? [];
		if (artists.length >= 2) return m.suggest_like_artists({ first: artists[0], second: artists[1] });
		if (artists.length === 1) return m.suggest_like_artist({ artist: artists[0] });
		return m.suggest_like_general();
	}
</script>

{#if checking}
	<RangeCheckView
		onclose={() => (checking = false)}
		ondone={(lowest, highest) => {
			room.send({ type: 'rangeCheck', lowest, highest });
			checking = false;
		}}
	/>
{:else if open && view}
	<SongFitView
		suggestion={open}
		voice={view.voice}
		{duet}
		onback={() => (open = null)}
		onadd={(key) => {
			add(open as SuggestedSong, key);
			open = null;
		}}
		onnotforme={() => notForMe(open as SuggestedSong)}
	/>
{:else}
	<div class="seg" role="group" aria-label={m.suggest_for_label()}>
		<button class:on={mode === 'me'} aria-pressed={mode === 'me'} onclick={() => (mode = 'me')}>{m.suggest_mode_me()}</button>
		<button class:on={mode === 'duet'} aria-pressed={mode === 'duet'} onclick={() => (mode = 'duet')}>{m.suggest_mode_duet()}</button>
		<button class:on={mode === 'room'} aria-pressed={mode === 'room'} onclick={() => (mode = 'room')}>{m.suggest_mode_room()}</button>
	</div>

	{#if duet}
		<div class="with">
			<span class="label">{m.suggest_duet_with()}</span>
			{#if partners.length}
				<div class="partners" role="group" aria-label={m.suggest_duet_partner()}>
					{#each partners as other (other)}
						{@const on = !!partner && sameSinger(partner, other)}
						<button class="partner" class:on aria-pressed={on} onclick={() => (partner = other)}>
							<span class="initial" aria-hidden="true">{Array.from(other)[0]?.toLocaleUpperCase()}</span><span dir="auto">{other}</span>
						</button>
					{/each}
				</div>
			{:else}
				<p class="empty">{m.suggest_duet_nobody()}</p>
			{/if}
		</div>
	{/if}

	{#if view && !view.fits && !view.taste}
		<p class="empty">{m.suggest_off()}</p>
	{:else if duet && !partner}
		{#if partners.length}<p class="empty">{m.suggest_duet_pick()}</p>{/if}
	{:else if !view}
		<p class="empty" role="status">{m.suggest_loading()}</p>
	{:else}
		{#if offerCheck}
			<section class="offer">
				<div class="text">
					<strong>{m.suggest_range_offer_title()}</strong>
					<span>{m.suggest_range_offer()}</span>
				</div>
				<button class="btn primary" onclick={() => (checking = true)}>{m.suggest_range_start()}</button>
			</section>
		{/if}

		{#if view.fits}
			<section class="shelf" aria-labelledby="well-title">
				<div class="head">
					{#if mode === 'room'}
						<h2 id="well-title">{m.suggest_room_well_title()}</h2>
						<span>{m.suggest_room_well_note()}</span>
					{:else if duet && partner}
						<h2 id="well-title" dir="auto">{m.suggest_duet_title({ me: name, partner })}</h2>
						<span>{m.suggest_duet_note()}</span>
					{:else}
						<h2 id="well-title">{m.suggest_well_title()}</h2>
						{#if wellNote()}<span>{wellNote()}</span>{/if}
					{/if}
				</div>
				{#each view.shelves.well as s (s.key)}
					{@render row(s)}
				{:else}
					<p class="empty">
						{mode === 'room' ? m.suggest_room_empty() : duet ? m.suggest_duet_no_voice() : learned ? m.suggest_well_empty() : m.suggest_well_empty_new()}
					</p>
				{/each}
				{#if duet && view.shelves.well.length}<p class="foot">{m.suggest_duet_footer()}</p>{/if}
			</section>
		{/if}

		{#if view.taste}
			<section class="shelf" aria-labelledby="like-title">
				<div class="head">
					{#if mode === 'room'}
						<h2 id="like-title">{m.suggest_room_like_title()}</h2>
					{:else}
						<h2 id="like-title">{m.suggest_like_title()}</h2>
						<span dir="auto">{likeNote()}</span>
					{/if}
				</div>
				{#each view.shelves.like as s (s.key)}
					{@render row(s)}
				{:else}
					<p class="empty">{m.suggest_like_empty()}</p>
				{/each}
			</section>
		{/if}
	{/if}
{/if}

{#snippet row(s: SuggestedSong)}
	{@const badge = badgeOf(s, duet)}
	<div class="row">
		<button class="open" onclick={() => (open = s)} aria-label={m.suggest_open_label({ title: s.song.title })} disabled={mode === 'room'}>
			<SongArt song={s.song} size={44} radius={10} />
			<span class="text">
				<strong dir="auto">{s.song.title}</strong>
				<span dir="auto">{whyOf(s.reason, s.song.artist)}</span>
				{#if badge}<span class="badge {badge.tone}">{badge.text}</span>{/if}
				{#if duet && s.fit && partner}
					<span class="parts">
						{#each [name, partner] as who, i (i)}
							{@const octave = s.fit.octaves[i] ?? 0}
							<span class="part" class:second={i === 1} dir="auto"
								>{octave < 0 ? m.suggest_part_down({ name: who }) : octave > 0 ? m.suggest_part_up({ name: who }) : m.suggest_part_written({ name: who })}</span
							>
						{/each}
					</span>
				{/if}
			</span>
		</button>
		{#if queued(s.song)}
			<AddButton song={s.song} queued onadd={() => add(s)} onremove={onremove?.(s.song)} />
		{:else}
			<button
				class="btn icon add"
				onclick={() => add(s)}
				aria-label={duet ? m.suggest_add_duet_label({ title: s.song.title }) : m.suggest_add_label({ title: s.song.title })}
			>
				{#if duet}<Users size={18} aria-hidden="true" />{:else}<Plus size={20} aria-hidden="true" />{/if}
			</button>
		{/if}
	</div>
{/snippet}

<style>
	.seg {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
		padding: 4px;
		border-radius: 14px;
		background: var(--surface);
	}
	.seg button {
		min-height: var(--tap);
		border: 0;
		border-radius: 10px;
		background: transparent;
		color: var(--muted);
	}
	.seg button.on {
		background: var(--accent-soft);
		color: var(--text);
		font-weight: 700;
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	.with {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.label {
		font-size: 13px;
		color: var(--muted);
	}
	.partners {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.partner {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: var(--tap);
		padding: 0 12px;
		border-radius: var(--radius-pill);
		border: 0;
		background: var(--btn-fill);
	}
	.partner.on {
		background: var(--accent-soft);
	}
	.initial {
		width: 26px;
		height: 26px;
		border-radius: 50%;
		background: #3ad1c6;
		color: var(--bg);
		font-weight: 700;
		font-size: 13px;
		display: inline-grid;
		place-items: center;
	}
	.offer {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 14px 16px;
		border-radius: 16px;
		background: var(--hero);
		border: 1px solid var(--border-strong);
	}
	.offer .text {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.offer .text span {
		font-size: 13px;
		color: var(--muted);
	}
	.shelf {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.head {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.head h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 18px;
	}
	.head span {
		font-size: 13px;
		color: var(--muted);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 8px;
		border-radius: 14px;
		background: var(--surface);
		border: 1px solid var(--border);
	}
	.open {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 0;
		border: 0;
		background: transparent;
		text-align: start;
	}
	.open:disabled {
		opacity: 1;
		cursor: default;
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}
	.text strong,
	.text > span:not(.badge):not(.parts) {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.text strong {
		font-size: 15px;
	}
	.text > span {
		font-size: 13px;
		color: var(--muted);
	}
	.badge,
	.part {
		align-self: flex-start;
		padding: 2px 8px;
		border-radius: var(--radius-pill);
		font-size: 12px;
		font-weight: 700;
	}
	.badge.fits {
		background: var(--good-bg);
		color: var(--good-text);
	}
	.badge.key {
		background: var(--warn-bg);
		color: var(--gold);
	}
	.badge.stretch {
		background: var(--bad-bg);
		color: var(--bad-text);
	}
	.badge.unknown {
		background: var(--surface-3);
		color: var(--muted);
	}
	.parts {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.part {
		background: var(--accent-soft);
		color: var(--pink-soft);
	}
	.part.second {
		background: #143d3a;
		color: #8ff0e6;
	}
	.add {
		flex: none;
	}
	.empty,
	.foot {
		color: var(--muted);
		margin: 4px 0;
		font-size: 14px;
	}
</style>

<script lang="ts">
	// What the room menu opens (approved room menu mockup, Trevor 2026-12-04: "combine the qr code,
	// share code, and who is in the room into a single, easy to use component"; round 2: QR always
	// on the left, a copy button by the link, and Close room). The guest list and its Remove step
	// follow the approved phones list mockup; their rules are in src/lib/core/room/phones.ts.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { shownRoomCode } from '#lib/client/words.ts';
	import { RELAY_ROOM_TTL_MS } from '#lib/core/joining/relay.ts';
	import { phoneRows, type PhoneRow } from '#lib/core/room/phones.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import Qr from '#lib/ui/Qr.svelte';
	import ShareJoin from '#lib/ui/ShareJoin.svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import { timeOfDay } from '#lib/ui/library-format.ts';
	import { Check, DoorClosed, Tv, UserX } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection; live: RoomState } = $props();

	/** The guest being removed, while its question shows. */
	let removing = $state<PhoneRow | null>(null);
	let block = $state(false);
	let dropSongs = $state(true);
	/** Close room's question shows; then, once sent, the room is closing. */
	let closing = $state<'ask' | 'sent' | null>(null);
	let confirmBox = $state<HTMLElement | null>(null);
	// The question opens at the bottom of the menu; bring it into view when the menu scrolls.
	$effect(() => {
		confirmBox?.scrollIntoView({ block: 'nearest' });
	});

	const code = $derived(shownRoomCode(live.join));
	const rows = $derived(phoneRows(room.phones, live));
	const onStage = $derived(live.joinShownUntil > room.now);
	const closeHours = Math.round(RELAY_ROOM_TTL_MS / 3_600_000);

	function nameOf(row: PhoneRow): string {
		return row.name || m.phones_no_name();
	}
	function detailOf(row: PhoneRow): string {
		if (row.singing) return m.phones_singing();
		return row.queued ? m.phones_queued({ count: row.queued }) : m.phones_no_songs();
	}
	function ask(row: PhoneRow) {
		removing = row;
		block = false;
		dropSongs = true;
	}
	function remove() {
		if (!removing) return;
		room.send({ type: 'removeGuest', deviceId: removing.deviceId, block, dropSongs: dropSongs && removing.queued > 0 });
		removing = null;
	}
	function close() {
		// The room's sockets close; the page then finds no room and goes to the room-code page.
		room.send({ type: 'closeRoom' });
		closing = 'sent';
	}
</script>

{#if removing}
	<h2>{m.phones_remove_title({ name: nameOf(removing) })}</h2>
	<p class="note">{m.phones_remove_note()}</p>
	{#if removing.queued > 0}
		<Checkbox bind:checked={dropSongs}>{m.phones_drop_songs({ count: removing.queued })}</Checkbox>
	{/if}
	<Choices
		look="tiles"
		align="start"
		label={m.phones_after_label()}
		value={block}
		onpick={(value) => (block = value)}
		items={[
			{ value: false, label: m.phones_rejoin(), detail: m.phones_rejoin_note() },
			{ value: true, label: m.phones_block(), detail: m.phones_block_note() }
		]}
	/>
	<div class="foot end">
		<button class="btn ghost" onclick={() => (removing = null)}>{m.common_cancel()}</button>
		<button class="btn danger" onclick={remove}>{m.phones_remove()}</button>
	</div>
{:else}
	{#if live.join.url}
		<div class="join">
			<Qr text={live.join.url} {code} size={168} label={m.admin_qr_label({ code })} />
			<div class="side">
				<span class="eyebrow">{m.room_join_link()}</span>
				<ShareJoin url={live.join.url} {code} />
				<div class="stage">
					{#if onStage}
						<span class="btn shown" role="status"><Check size={18} aria-hidden="true" />{m.room_showing_on_stage()}</span>
					{:else}
						<button class="btn" onclick={() => room.send({ type: 'showJoinCode' })}><Tv size={18} aria-hidden="true" />{m.room_show_on_stage()}</button>
					{/if}
					<span class="note faint">{m.room_show_on_stage_note()}</span>
				</div>
			</div>
		</div>
	{:else}
		<p class="note" role="status">{m.admin_relay_connecting()}</p>
	{/if}

	<hr />
	<div class="head">
		<h2>{m.room_guests_title({ count: rows.length })}</h2>
		{#if rows.length > 1}<span class="note">{m.phones_newest()}</span>{/if}
	</div>
	<ul>
		{#each rows as row (row.deviceId)}
			<li>
				<span class="initial" aria-hidden="true">{row.name ? row.name.slice(0, 1).toUpperCase() : '?'}</span>
				<span class="text">
					<strong dir="auto" class:unnamed={!row.name}>{nameOf(row)}</strong>
					<span>{detailOf(row)} · <span class="faint">{m.phones_joined({ time: timeOfDay(row.joinedAt) })}</span></span>
				</span>
				<button class="btn ghost icon remove" aria-label={m.phones_remove_label({ name: nameOf(row) })} onclick={() => ask(row)}>
					<UserX size={18} aria-hidden="true" />
				</button>
			</li>
		{:else}
			<li class="empty">{m.phones_none()}</li>
		{/each}
	</ul>

	<hr />
	<!-- Close room asks right here, in the same spot, so nothing above it moves (Trevor, 2026-12-04: "don't reflow the confirm close"). -->
	{#if closing}
		<div class="confirm" role="group" aria-label={m.room_close_title({ code })} bind:this={confirmBox}>
			<strong>{m.room_close_title({ code })}</strong>
			{#if closing === 'sent'}
				<p class="note" role="status">{m.room_closing()}</p>
			{:else}
				<p class="note">{m.room_close_note()}</p>
				<div class="foot end">
					<button class="btn ghost" onclick={() => (closing = null)}>{m.common_cancel()}</button>
					<button class="btn danger" onclick={close}><DoorClosed size={18} aria-hidden="true" />{m.room_close()}</button>
				</div>
			{/if}
		</div>
	{:else}
		<div class="foot">
			<p class="note faint">{m.room_close_auto({ count: closeHours })}</p>
			<button class="btn danger-soft" onclick={() => (closing = 'ask')}><DoorClosed size={18} aria-hidden="true" />{m.room_close()}</button>
		</div>
	{/if}
{/if}

<style>
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.1rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
		line-height: 1.4;
	}
	.faint {
		color: var(--faint);
	}
	hr {
		width: 100%;
		margin: 0;
		border: 0;
		border-top: 1px solid var(--border);
	}
	.join {
		display: flex;
		align-items: flex-start;
		gap: 16px;
	}
	.side {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.stage {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 4px;
	}
	.shown {
		border-color: var(--good-text);
		color: var(--good-text);
	}
	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	li {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 56px;
		padding: 6px 4px 6px 12px;
		border-radius: var(--radius);
		background: var(--surface);
	}
	li.empty {
		min-height: 0;
		padding: 2px 0;
		color: var(--muted);
		background: none;
	}
	.initial {
		flex: none;
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: var(--radius-pill);
		background: var(--accent-soft);
		color: var(--pink);
		font-weight: 700;
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		line-height: 1.3;
	}
	.text > span {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.unnamed {
		color: var(--muted);
		font-style: italic;
	}
	.remove {
		border: none;
		color: var(--danger);
	}
	.foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.foot.end {
		justify-content: flex-end;
	}
	.confirm {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 14px;
		border: 1px solid var(--bad-border);
		border-radius: var(--radius);
		background: var(--bad-bg);
	}
	.confirm .note {
		color: var(--bad-text-soft);
	}
	.foot .note {
		flex: 1;
	}
	.foot .btn {
		flex: none;
	}
	/* Narrow: the QR stays on the left, smaller, and Show on the Soundstage goes under both. */
	@media (max-width: 899px) {
		.join {
			display: grid;
			grid-template-columns: auto minmax(0, 1fr);
		}
		.join :global(.qr) {
			width: 128px !important;
		}
		.side {
			display: contents;
		}
		.eyebrow {
			display: none;
		}
		/* Clear of the panel's close button, which sits at the top right. */
		.join :global(.joinlink) {
			margin-top: 52px;
		}
		.stage {
			grid-column: 1 / -1;
			align-items: stretch;
			text-align: center;
		}
		.foot {
			flex-direction: column-reverse;
			align-items: stretch;
		}
	}
</style>

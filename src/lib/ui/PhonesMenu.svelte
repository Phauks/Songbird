<script lang="ts">
	// "N phones connected" opens the phones in the room, each with Remove (approved phones list
	// mockup, Trevor 2026-12-04: "allow clicking phones connect to see which phones are connected"
	// and "allow kicking or removing users or devices"). Rules: src/lib/core/room/phones.ts.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { phoneRows, type PhoneRow } from '#lib/core/room/phones.ts';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import { timeOfDay } from '#lib/ui/library-format.ts';
	import { ChevronDown, Smartphone, UserX } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room }: { room: RoomConnection | null } = $props();

	let root = $state<HTMLElement | null>(null);
	let open = $state(false);
	/** The phone being removed, while its question shows. */
	let removing = $state<PhoneRow | null>(null);
	let block = $state(false);
	let dropSongs = $state(true);
	const panelId = $props.id();

	const live = $derived(room?.state ?? null);
	const rows = $derived(live ? phoneRows(room?.phones ?? [], live) : []);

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
		if (!removing || !room) return;
		room.send({ type: 'removeGuest', deviceId: removing.deviceId, block, dropSongs: dropSongs && removing.queued > 0 });
		removing = null;
	}
	function close() {
		open = false;
		removing = null;
	}
</script>

<svelte:window
	onpointerdown={(event) => {
		if (open && root && !root.contains(event.target as Node)) close();
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape' && open) close();
	}}
/>

<div class="phonesmenu" bind:this={root}>
	<button class="pill" aria-expanded={open} aria-controls={panelId} onclick={() => (open ? close() : (open = true))} disabled={!room?.connected}>
		<Smartphone size={18} aria-hidden="true" />
		{#if room?.connected}
			<span class="long">{m.admin_phones_connected({ count: room.listeners })}</span>
			<span class="short" aria-hidden="true">{room.listeners}</span>
			<ChevronDown size={16} aria-hidden="true" />
		{:else}
			<span>{m.admin_connecting()}</span>
		{/if}
	</button>

	{#if open}
		<section class="panel" id={panelId} aria-label={m.phones_title()}>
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
				<div class="foot">
					<button class="btn ghost" onclick={() => (removing = null)}>{m.common_cancel()}</button>
					<button class="btn danger" onclick={remove}>{m.phones_remove()}</button>
				</div>
			{:else}
				<div class="head">
					<h2>{m.phones_title()}</h2>
					{#if rows.length > 1}<span class="note">{m.phones_newest()}</span>{/if}
				</div>
				<ul>
					{#each rows as row (row.deviceId)}
						<li>
							<span class="initial" aria-hidden="true">{nameOf(row).slice(0, 1).toUpperCase()}</span>
							<span class="text">
								<strong dir="auto">{nameOf(row)}</strong>
								<span>{detailOf(row)}</span>
								<span class="faint">{m.phones_joined({ time: timeOfDay(row.joinedAt) })}</span>
							</span>
							<button class="btn ghost icon remove" aria-label={m.phones_remove_label({ name: nameOf(row) })} onclick={() => ask(row)}>
								<UserX size={18} aria-hidden="true" />
							</button>
						</li>
					{:else}
						<li class="empty">{m.phones_none()}</li>
					{/each}
				</ul>
				<p class="note">{m.phones_note()}</p>
			{/if}
		</section>
	{/if}
</div>

<style>
	.phonesmenu {
		position: relative;
		display: flex;
	}
	.pill {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 52px;
		padding: 0 14px;
		border: 1px solid var(--border);
		border-radius: var(--radius-pill);
		background: transparent;
		color: var(--muted);
		font: inherit;
		white-space: nowrap;
	}
	.pill[aria-expanded='true'] {
		border-color: var(--accent);
		color: var(--text);
	}
	.short {
		display: none;
	}
	.panel {
		position: absolute;
		top: calc(100% + 8px);
		inset-inline-end: 0;
		z-index: 30;
		width: min(400px, calc(100vw - 2rem));
		max-height: min(34rem, calc(100dvh - 9rem));
		overflow-y: auto;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 16px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-card);
		background: var(--surface-2);
		box-shadow: 0 18px 48px var(--scrim);
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.1rem;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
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
		padding: 6px 6px 6px 12px;
		border-radius: var(--radius);
		background: var(--surface);
	}
	li.empty {
		color: var(--muted);
		background: none;
		padding: 6px 0;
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
	}
	.text span {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.text .faint {
		color: var(--faint);
	}
	.remove {
		color: var(--danger);
	}
	.foot {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
	@media (max-width: 899px) {
		.pill {
			min-height: var(--tap);
		}
		.long {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
		.short {
			display: inline;
		}
	}
</style>

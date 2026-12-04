<script lang="ts">
	// The room in the host screen's top bar: one button with the room code and how many guests
	// are in, which opens the join link, QR code, guest list and Close room (approved room menu
	// mockup, Trevor 2026-12-04: "combine the qr code, share code, and who is in the room into a
	// single, easy to use component", "I don't want the qr code spamming people in the face all
	// the time, and we don't need to repeat stuff"). Below the button on wide screens; a panel at
	// the bottom of the screen on narrow ones, as kit/Menu.svelte does.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { shownRoomCode } from '#lib/client/words.ts';
	import RoomPanel from '#lib/ui/RoomPanel.svelte';
	import { ChevronDown, ChevronUp, Users, X } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room }: { room: RoomConnection | null } = $props();

	let root = $state<HTMLElement | null>(null);
	let open = $state(false);
	const panelId = $props.id();

	const live = $derived(room?.state ?? null);
	const code = $derived(live ? shownRoomCode(live.join) : '');
	const count = $derived(room?.phones.length ?? 0);
</script>

<svelte:window
	onpointerdown={(event) => {
		if (open && root && !root.contains(event.target as Node)) open = false;
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape' && open) open = false;
	}}
/>

{#if room && live}
	<div class="roommenu" bind:this={root}>
		<button
			class="room"
			aria-expanded={open}
			aria-controls={panelId}
			aria-haspopup="dialog"
			aria-label={m.room_menu_label({ code, count })}
			onclick={() => (open = !open)}
		>
			<span class="word" aria-hidden="true">{m.room_menu_word()}</span>
			<span class="code" aria-hidden="true">{code}</span>
			<span class="sep" aria-hidden="true"></span>
			<span class="count" aria-hidden="true">
				<Users size={18} />
				{#if room.connected}
					<span class="long">{m.room_menu_guests({ count })}</span><span class="short">{count}</span>
				{:else}
					<span>{m.admin_connecting()}</span>
				{/if}
			</span>
			{#if open}<ChevronUp size={16} aria-hidden="true" />{:else}<ChevronDown size={16} aria-hidden="true" />{/if}
		</button>

		{#if open}
			<div class="scrim" aria-hidden="true"></div>
			<div class="panel" id={panelId} role="dialog" aria-label={m.room_menu_title({ code })}>
				<button class="btn ghost icon shut" aria-label={m.common_close()} onclick={() => (open = false)}><X size={20} aria-hidden="true" /></button>
				<RoomPanel {room} {live} />
			</div>
		{/if}
	</div>
{/if}

<style>
	.roommenu {
		position: relative;
		display: flex;
	}
	.room {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 52px;
		padding: 0 14px 0 16px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		background: var(--surface-3);
		color: var(--text);
		font: inherit;
		white-space: nowrap;
		cursor: pointer;
	}
	.room[aria-expanded='true'] {
		border-color: var(--accent);
		background: var(--accent-soft);
	}
	.word {
		color: var(--faint);
	}
	.code {
		font-weight: 700;
		letter-spacing: 0.12em;
	}
	.sep {
		width: 1px;
		height: 22px;
		background: var(--border-strong);
	}
	.count {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--text-soft);
	}
	.short {
		display: none;
	}
	.scrim,
	.shut {
		display: none;
	}
	.panel {
		position: absolute;
		top: calc(100% + 8px);
		inset-inline-end: 0;
		z-index: 30;
		width: min(540px, calc(100vw - 2rem));
		max-height: calc(100dvh - 7rem);
		overflow-y: auto;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 18px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-card);
		background: var(--surface-2);
		box-shadow: 0 18px 48px var(--scrim);
	}
	@media (max-width: 899px) {
		.room {
			min-height: var(--tap);
			gap: 8px;
			padding: 0 12px;
		}
		.word,
		.long {
			display: none;
		}
		.short {
			display: inline;
		}
		.scrim {
			display: block;
			position: fixed;
			inset: 0;
			z-index: 29;
			background: var(--scrim);
		}
		.panel {
			position: fixed;
			top: auto;
			bottom: 0;
			inset-inline: 0;
			width: auto;
			max-height: 88dvh;
			padding: 16px 16px 24px;
			border-radius: var(--radius-card) var(--radius-card) 0 0;
		}
		.shut {
			display: inline-flex;
			position: absolute;
			top: 12px;
			inset-inline-end: 12px;
			border: none;
		}
	}
</style>

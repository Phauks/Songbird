<script lang="ts">
	// The join card on the TV (approved Stage mockup, 2026-12-03): QR code, with the mark and the
	// room code drawn into it (Trevor, 2026-12-04), and the address. Without
	// an address the room is not open on the relay yet, so it says so (relay-only mockup,
	// 2026-12-04: "Getting phones ready").
	import Qr from '#lib/ui/Qr.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { url, code }: { url: string; code: string } = $props();
</script>

<section class="join">
	{#if url}
		<Qr text={url} {code} size={150} label={m.stage_qr_label({ code })} />
		<div>
			<strong>{m.stage_scan_to_sing()}</strong>
			<span>{m.stage_or_open()}</span>
			<span class="addr">{url.replace(/^https?:\/\//, '')}</span>
		</div>
	{:else}
		<div role="status">
			<strong>{m.stage_phones_getting_ready()}</strong>
			<span>{m.stage_phones_need_internet()}</span>
		</div>
	{/if}
</section>

<style>
	.join {
		display: flex;
		align-items: center;
		gap: 18px;
		padding: 20px;
		border-radius: 22px;
		background: var(--text);
		color: var(--surface);
	}
	.join div {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.join strong {
		font-family: var(--font-display);
		font-size: 22px;
	}
	.join span {
		font-size: 17px;
	}
	.join .addr {
		font-family: var(--font-display);
		font-weight: 700;
		font-size: 20px;
		word-break: break-all;
	}
</style>

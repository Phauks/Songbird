<script lang="ts">
	// The join card on the Soundstage: only the QR picture, with the Songbird name, the mark and the
	// room code on a pink ribbon (Trevor, 2026-12-04: "just the code should be sufficient"; picked
	// mockup D1). Without an address the room is not open on the relay yet, so it says so
	// (relay-only mockup, 2026-12-04: "Getting phones ready").
	import Qr from '#lib/ui/Qr.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { url, code }: { url: string; code: string } = $props();
</script>

{#if url}
	<div class="join">
		<Qr text={url} {code} size={260} label={m.stage_qr_label({ code })} />
	</div>
{:else}
	<section class="waiting" role="status">
		<strong>{m.stage_phones_getting_ready()}</strong>
		<span>{m.stage_phones_need_internet()}</span>
	</section>
{/if}

<style>
	.join {
		display: flex;
		justify-content: flex-end;
	}
	.waiting {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 20px;
		border-radius: 22px;
		background: var(--text);
		color: var(--surface);
	}
	.waiting strong {
		font-family: var(--font-display);
		font-size: 22px;
	}
	.waiting span {
		font-size: 17px;
	}
</style>

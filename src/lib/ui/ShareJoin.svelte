<script lang="ts">
	// Share buttons under the join QR code on the host screen (Trevor, 2026-12-04: "make it
	// something that can be shared as well"). Where the browser can share, Share sends the QR
	// picture with the join link (Web Share API); elsewhere Download image saves the picture.
	// Copy link is always there.
	import { Copy, Download, Share } from '#lib/ui/icons.ts';
	import { joinQrPng, shareWay } from '#lib/client/qr-image.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { url, code }: { url: string; code: string } = $props();

	let file = $state<File | null>(null);
	let status = $state<{ text: string; error: boolean } | null>(null);
	const way = $derived(typeof navigator === 'undefined' ? 'none' : shareWay(navigator, file));

	// Made ahead, so a tap shares at once: browsers only share straight after a tap
	// (https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share#security).
	$effect(() => {
		const forUrl = url;
		const forCode = code;
		file = null;
		joinQrPng(forUrl, forCode).then(
			(made) => {
				if (url === forUrl && code === forCode) file = made;
			},
			() => {}
		);
	});

	async function share() {
		status = null;
		const text = m.share_join_text({ code, address: url });
		const title = m.share_join_title({ code });
		try {
			if (way === 'picture' && file) await navigator.share({ title, text, files: [file] });
			else await navigator.share({ title, text, url });
		} catch (error) {
			// Closing the share sheet is not a problem.
			if (!(error instanceof DOMException && error.name === 'AbortError')) status = { text: m.common_did_not_work(), error: true };
		}
	}

	function download() {
		if (!file) return;
		const link = document.createElement('a');
		link.href = URL.createObjectURL(file);
		link.download = file.name;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 1000);
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(url);
			status = { text: m.share_join_copied(), error: false };
		} catch {
			status = { text: m.common_did_not_work(), error: true };
		}
	}
</script>

<div class="share">
	{#if way === 'none'}
		<button class="btn" onclick={download} disabled={!file}><Download size={18} aria-hidden="true" />{m.share_join_download()}</button>
	{:else}
		<button class="btn" onclick={share}><Share size={18} aria-hidden="true" />{m.share_join_button()}</button>
	{/if}
	<button class="btn" onclick={copy}><Copy size={18} aria-hidden="true" />{m.share_join_copy()}</button>
	{#if status}
		<span class="status" class:error={status.error} role="status">{status.text}</span>
	{/if}
</div>

<style>
	.share {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		margin-top: 0.75rem;
	}
	.status {
		font-size: 0.9rem;
		color: var(--good-text);
	}
	.status.error {
		color: var(--bad-text);
	}
</style>

<script lang="ts">
	// The join link in the room menu (approved room menu mockup, Trevor 2026-12-04): the address
	// with Copy and Share as two matching icon buttons beside it ("instead of copy link, just have a
	// copy symbol next to the url", "put the share icon next to copy so they are together and look
	// the same"). Copy shows a tick for a moment instead of words ("just flash the icon"). Where
	// the browser can share, Share sends the QR picture with the join link (Web Share API);
	// elsewhere Download image saves the picture.
	import { Check, Copy, Download, Share } from '#lib/ui/icons.ts';
	import { joinQrPng, shareWay } from '#lib/client/qr-image.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { url, code }: { url: string; code: string } = $props();

	let file = $state<File | null>(null);
	let copied = $state(false);
	let failed = $state(false);
	let copiedTimer: ReturnType<typeof setTimeout> | null = null;
	const way = $derived(typeof navigator === 'undefined' ? 'none' : shareWay(navigator, file));
	/** The address without https://, in pieces that may wrap after a dot or before a slash. */
	const pieces = $derived(
		url
			.replace(/^https?:\/\//, '')
			.replace(/[./]/g, (mark) => (mark === '.' ? '.\n' : '\n/'))
			.split('\n')
	);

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
		failed = false;
		const text = m.share_join_text({ code, address: url });
		const title = m.share_join_title({ code });
		try {
			if (way === 'picture' && file) await navigator.share({ title, text, files: [file] });
			else await navigator.share({ title, text, url });
		} catch (error) {
			// Closing the share sheet is not a problem.
			if (!(error instanceof DOMException && error.name === 'AbortError')) failed = true;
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
		failed = false;
		try {
			await navigator.clipboard.writeText(url);
			copied = true;
			if (copiedTimer) clearTimeout(copiedTimer);
			copiedTimer = setTimeout(() => (copied = false), 2000);
		} catch {
			failed = true;
		}
	}
</script>

<div class="joinlink">
	<div class="url">
		<span class="address">{#each pieces as piece, index (index)}{#if index}<wbr />{/if}{piece}{/each}</span>
		<button class="btn ghost icon tool" class:done={copied} aria-label={copied ? m.share_join_copied() : m.share_join_copy()} onclick={copy}>
			{#if copied}<Check size={18} aria-hidden="true" />{:else}<Copy size={18} aria-hidden="true" />{/if}
		</button>
		{#if way === 'none'}
			<button class="btn ghost icon tool" aria-label={m.share_join_download()} onclick={download} disabled={!file}><Download size={18} aria-hidden="true" /></button>
		{:else}
			<button class="btn ghost icon tool" aria-label={m.share_join_button()} onclick={share}><Share size={18} aria-hidden="true" /></button>
		{/if}
	</div>
	{#if failed}<span class="status" role="status">{m.common_did_not_work()}</span>{/if}
</div>

<style>
	.joinlink {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 10px;
		min-width: 0;
	}
	.url {
		align-self: stretch;
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 4px 4px 4px 12px;
		border-radius: var(--radius);
		background: var(--surface);
	}
	.address {
		flex: 1;
		min-width: 0;
		font-weight: 700;
		font-size: var(--text-note);
		line-height: 1.35;
	}
	.tool {
		flex: none;
		border: none;
		color: var(--pink);
	}
	.tool.done {
		color: var(--good-text);
	}
	.status {
		font-size: var(--text-small);
		color: var(--bad-text);
	}
</style>

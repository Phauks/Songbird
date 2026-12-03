<script lang="ts">
	// "Send a photo" on a guest's phone, from the approved PhonePhoto board (2026-12-03): take or
	// choose a photo, send it to the host, and see how earlier ones are doing. The photo is shrunk
	// and re-encoded here first, which also drops its location and camera details.
	import { onDestroy, onMount } from 'svelte';
	import { PHOTO_EDGE, PHOTO_PROBLEM_WORDS, type MyPhoto, type PhotoProblem } from '#lib/core/photos.ts';
	import { ChevronLeft } from '#lib/ui/icons.ts';
	import Camera from '@lucide/svelte/icons/camera';
	import ImageIcon from '@lucide/svelte/icons/image';

	let { name, device, onclose }: { name: string; device: string; onclose: () => void } = $props();

	let photo = $state<Blob | null>(null);
	let preview = $state<string | null>(null);
	let showName = $state(true);
	let sending = $state(false);
	let problem = $state<PhotoProblem | 'failed' | 'unreadable' | null>(null);
	let sent = $state<MyPhoto[]>([]);
	let camera = $state<HTMLInputElement | null>(null);
	let library = $state<HTMLInputElement | null>(null);
	let timer: ReturnType<typeof setInterval> | undefined;

	const STATE_WORDS = { waiting: 'Waiting for the host', shown: 'On the stage now', declined: 'Not shown' } as const;

	async function refresh() {
		try {
			const response = await fetch(`/api/photos/mine?device=${encodeURIComponent(device)}`);
			if (response.ok) sent = (await response.json()) as MyPhoto[];
		} catch {
			// Kept as it was; the list is only a convenience.
		}
	}

	onMount(() => {
		void refresh();
		timer = setInterval(() => void refresh(), 10_000);
	});
	onDestroy(() => {
		clearInterval(timer);
		if (preview) URL.revokeObjectURL(preview);
	});

	/** Shrinks the photo to PHOTO_EDGE on its longest side and re-encodes it as JPEG. */
	async function shrink(file: File): Promise<Blob> {
		const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
		const scale = Math.min(1, PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
		const canvas = document.createElement('canvas');
		canvas.width = Math.round(bitmap.width * scale);
		canvas.height = Math.round(bitmap.height * scale);
		canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		bitmap.close();
		return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encode'))), 'image/jpeg', 0.85));
	}

	async function picked(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = '';
		if (!file) return;
		problem = null;
		try {
			photo = await shrink(file);
			if (preview) URL.revokeObjectURL(preview);
			preview = URL.createObjectURL(photo);
		} catch {
			problem = 'unreadable';
		}
	}

	async function send() {
		if (!photo || sending) return;
		sending = true;
		problem = null;
		try {
			const response = await fetch('/api/photos', {
				method: 'POST',
				headers: {
					'content-type': 'image/jpeg',
					'x-songbird-device': device,
					...(showName && name ? { 'x-songbird-name': encodeURIComponent(name) } : {})
				},
				body: photo
			});
			if (!response.ok) {
				const answer = (await response.json().catch(() => ({}))) as { problem?: PhotoProblem };
				problem = answer.problem && answer.problem in PHOTO_PROBLEM_WORDS ? answer.problem : 'failed';
				return;
			}
			photo = null;
			if (preview) URL.revokeObjectURL(preview);
			preview = null;
			await refresh();
		} catch {
			problem = 'failed';
		} finally {
			sending = false;
		}
	}
</script>

<div class="sheet" role="dialog" aria-labelledby="photo-title">
	<div class="top">
		<button class="btn ghost icon" aria-label="Back" onclick={onclose}><ChevronLeft size={22} aria-hidden="true" /></button>
		<h1 id="photo-title">Send a photo</h1>
	</div>
	<p class="muted">It shows behind the lyrics on the TV once the host says yes.</p>

	<div class="preview" class:empty={!preview}>
		{#if preview}
			<img src={preview} alt="Ready to send" />
		{:else}
			<ImageIcon size={40} aria-hidden="true" />
			<span>No photo picked yet</span>
		{/if}
	</div>

	<div class="pick">
		<button class="btn" onclick={() => camera?.click()}><Camera size={20} aria-hidden="true" /> Take a photo</button>
		<button class="btn" onclick={() => library?.click()}><ImageIcon size={20} aria-hidden="true" /> Choose one</button>
		<input bind:this={camera} type="file" accept="image/*" capture="environment" hidden onchange={picked} />
		<input bind:this={library} type="file" accept="image/*" hidden onchange={picked} />
	</div>

	{#if name}
		<label class="check"><input type="checkbox" bind:checked={showName} /> Show my name with it ({name})</label>
	{/if}

	{#if problem}
		<p class="alert" role="alert">
			{problem === 'unreadable' ? 'That photo couldn’t be opened. Try another one.' : PHOTO_PROBLEM_WORDS[problem]}
		</p>
	{/if}

	<button class="btn primary send" disabled={!photo || sending} onclick={send}>{sending ? 'Sending…' : 'Send to the host'}</button>

	{#if sent.length}
		<section class="sent" aria-labelledby="sent-title">
			<strong id="sent-title">Sent tonight</strong>
			{#each sent as item, i (item.id)}
				<span class="row" class:shown={item.state === 'shown'}>Photo {sent.length - i} · {STATE_WORDS[item.state]}</span>
			{/each}
		</section>
	{/if}
	<p class="muted small">Photos stay on the host’s laptop and are deleted when the night ends.</p>
</div>

<style>
	.sheet {
		position: fixed;
		inset: 0;
		z-index: 20;
		overflow-y: auto;
		padding: 20px 18px 24px;
		background: var(--bg, #120a1f);
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.top {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.5rem;
	}
	.muted {
		margin: 0;
		color: var(--muted);
		line-height: 1.4;
	}
	.small {
		font-size: 0.875rem;
	}
	.preview {
		height: 260px;
		border-radius: 18px;
		overflow: hidden;
		background: var(--surface-2);
		border: 1px solid var(--border);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 8px;
		color: var(--muted);
	}
	.preview img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.pick {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 10px;
	}
	.pick .btn,
	.send {
		min-height: 52px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: var(--tap);
	}
	.check input {
		width: 22px;
		height: 22px;
		accent-color: var(--accent);
	}
	.alert {
		margin: 0;
		padding: 10px 12px;
		border-radius: 12px;
		background: var(--surface-2);
		border: 1px solid var(--gold);
	}
	.sent {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 12px;
		border-radius: 14px;
		background: var(--surface);
		border: 1px solid var(--border);
	}
	.row {
		color: var(--muted);
	}
	.row.shown {
		color: var(--text);
		font-weight: 700;
	}
</style>

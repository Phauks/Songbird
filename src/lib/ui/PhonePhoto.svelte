<script lang="ts">
	// "Send a photo" on a guest's phone, from the approved PhonePhoto board (2026-12-03): take or
	// choose a photo, send it to the host, and see how earlier ones are doing. The photo is shrunk
	// and re-encoded here first, which also drops its location and camera details.
	import { onDestroy, onMount } from 'svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import { MAX_WAITING_PER_PHONE, PHOTO_EDGE, type MyPhoto, type PhotoProblem } from '#lib/core/stage/photos.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ChevronLeft, X } from '#lib/ui/icons.ts';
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

	const STATE_WORDS = { waiting: m.photo_state_waiting, shown: m.photo_state_shown, declined: m.photo_state_declined };
	/** What went wrong, from the room server's problem code. */
	const PROBLEM_WORDS: Record<PhotoProblem | 'failed' | 'unreadable', () => string> = {
		'photos-off': m.photo_problem_off,
		'too-big': m.photo_problem_too_big,
		'not-a-photo': m.photo_problem_not_photo,
		'too-many-waiting': () => m.photo_problem_too_many({ count: MAX_WAITING_PER_PHONE }),
		'too-soon': m.photo_problem_too_soon,
		full: m.photo_problem_full,
		failed: m.photo_problem_failed,
		unreadable: m.photo_problem_unreadable
	};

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
				problem = answer.problem && answer.problem in PROBLEM_WORDS ? answer.problem : 'failed';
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

<div class="cover">
	<div class="sheet" role="dialog" aria-labelledby="photo-title">
		<div class="top">
			<button class="btn ghost icon back" aria-label={m.photo_back()} onclick={onclose}><ChevronLeft size={22} aria-hidden="true" /></button>
			<h1 id="photo-title">{m.photo_title()}</h1>
			<button class="btn ghost icon shut" aria-label={m.common_close()} onclick={onclose}><X size={18} aria-hidden="true" /></button>
		</div>
		<p class="muted">{m.photo_intro()}</p>

		<div class="preview" class:empty={!preview}>
			{#if preview}
				<img src={preview} alt={m.photo_preview_alt()} />
			{:else}
				<ImageIcon size={40} aria-hidden="true" />
				<span>{m.photo_none_picked()}</span>
			{/if}
		</div>

		<div class="pick">
			<button class="btn" onclick={() => camera?.click()}><Camera size={20} aria-hidden="true" /> {m.photo_take()}</button>
			<button class="btn" onclick={() => library?.click()}><ImageIcon size={20} aria-hidden="true" /> {m.photo_choose()}</button>
			<input bind:this={camera} type="file" accept="image/*" capture="environment" hidden onchange={picked} />
			<input bind:this={library} type="file" accept="image/*" hidden onchange={picked} />
		</div>

		{#if name}
			<Checkbox bind:checked={showName}><span dir="auto">{m.photo_show_name({ name })}</span></Checkbox>
		{/if}

		{#if problem}
			<p class="alert" role="alert">
				{PROBLEM_WORDS[problem]()}
			</p>
		{/if}

		<button class="btn primary send" disabled={!photo || sending} onclick={send}>{sending ? m.photo_sending() : m.photo_send()}</button>

		{#if sent.length}
			<section class="sent" aria-labelledby="sent-title">
				<strong id="sent-title">{m.photo_sent_title()}</strong>
				{#each sent as item, i (item.id)}
					<span class="row" class:shown={item.state === 'shown'}>{m.photo_sent_row({ number: sent.length - i, state: STATE_WORDS[item.state]() })}</span>
				{/each}
			</section>
		{/if}
		<p class="muted small">{m.photo_privacy()}</p>
	</div>
</div>

<style>
	/* The whole screen under 640px; from 640px a box in the middle over the dimmed page (Trevor, 2026-12-07). */
	.cover {
		position: fixed;
		inset: 0;
		z-index: 20;
		display: flex;
		background: var(--bg);
	}
	.sheet {
		flex: 1;
		overflow-y: auto;
		padding: 20px 18px 24px;
		background: var(--bg);
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	@media (min-width: 640px) {
		.cover {
			padding: 24px;
			background: var(--scrim);
		}
		.sheet {
			flex: 0 1 560px;
			margin: auto;
			max-height: 100%;
			padding: 22px 24px 24px;
			border: 1px solid var(--border-strong);
			border-radius: 22px;
			background: var(--surface);
		}
	}
	.top {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.top .shut {
		display: none;
		margin-inline-start: auto;
	}
	@media (min-width: 640px) {
		.top .back {
			display: none;
		}
		.top .shut {
			display: inline-flex;
		}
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

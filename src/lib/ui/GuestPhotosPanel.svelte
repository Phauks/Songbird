<script lang="ts">
	// Admin's "Guest photos" card, from the approved AdminPhotos board (2026-12-03): let guests
	// send photos, show or decline each one, take shown ones down, and delete tonight's photos.
	import { onDestroy } from 'svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { PICTURE_SECONDS, type PictureSeconds } from '#lib/core/look.ts';
	import type { GuestPhoto } from '#lib/core/photos.ts';
	import type { DisplaySettings, RoomState } from '#lib/core/queue.ts';
	import { Check, X } from '#lib/ui/icons.ts';
	import ImageIcon from '@lucide/svelte/icons/image';

	let { room, live, hostKey }: { room: RoomConnection | null; live: RoomState; hostKey: string } = $props();
	const d = $derived(live.display);

	type HostPhoto = Omit<GuestPhoto, 'device'>;
	let photos = $state<HostPhoto[]>([]);
	let thumbs = $state<Record<string, string>>({});
	let failed = $state(false);
	let timer: ReturnType<typeof setInterval> | undefined;
	const waiting = $derived(photos.filter((p) => p.state === 'waiting'));
	const shown = $derived(photos.filter((p) => p.state === 'shown'));

	function set(display: Partial<DisplaySettings>) {
		room?.send({ type: 'display', display });
	}

	async function call(path: string, init: RequestInit = {}) {
		const response = await fetch(path, { ...init, headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey, ...init.headers } });
		if (!response.ok) throw new Error(String(response.status));
		return response;
	}

	async function refresh() {
		if (!hostKey) return;
		try {
			photos = (await (await call('/api/photos')).json()) as HostPhoto[];
			failed = false;
			for (const photo of photos)
				if (photo.state !== 'declined' && !(photo.id in thumbs)) {
					thumbs = { ...thumbs, [photo.id]: '' };
					void call(`/api/photos/file/${photo.id}`)
						.then((response) => response.blob())
						.then((blob) => (thumbs = { ...thumbs, [photo.id]: URL.createObjectURL(blob) }))
						.catch(() => {});
				}
		} catch {
			failed = true;
		}
	}

	$effect(() => {
		void hostKey;
		void refresh();
		clearInterval(timer);
		timer = setInterval(() => void refresh(), 5000);
		return () => clearInterval(timer);
	});
	onDestroy(() => {
		for (const url of Object.values(thumbs)) if (url) URL.revokeObjectURL(url);
	});

	async function decide(id: string, state: 'shown' | 'declined') {
		try {
			await call(`/api/photos/${id}`, { method: 'POST', body: JSON.stringify({ state }) });
		} catch {
			failed = true;
		}
		await refresh();
	}

	let confirmDelete = $state(false);
	async function deleteAll() {
		confirmDelete = false;
		try {
			await call('/api/photos', { method: 'DELETE' });
		} catch {
			failed = true;
		}
		for (const url of Object.values(thumbs)) if (url) URL.revokeObjectURL(url);
		thumbs = {};
		await refresh();
	}

	function ago(at: number) {
		const minutes = Math.floor(((room?.now ?? Date.now()) - at) / 60_000);
		return minutes < 1 ? 'just now' : minutes === 1 ? '1 min ago' : `${minutes} min ago`;
	}
</script>

<section class="card photos" aria-labelledby="photos-title">
	<div class="head">
		<h2 id="photos-title"><ImageIcon size={22} aria-hidden="true" /> Guest photos</h2>
		<label class="check strong"
			><input type="checkbox" checked={d.guestPhotos} onchange={(event) => set({ guestPhotos: event.currentTarget.checked })} /> Let guests send photos</label
		>
	</div>
	<span class="note">
		Nothing reaches the TV until you choose Show on stage.
		{#if d.look !== 'photos'}
			<button class="link" onclick={() => set({ look: 'photos' })}>Use the Guest photos look</button> to show them behind the lyrics.
		{:else}
			Showing with the Guest photos look.
		{/if}
	</span>
	{#if failed}<p class="note" role="status">Couldn’t reach Songbird on this laptop. Trying again.</p>{/if}

	<div class="block">
		<h3>Waiting for you · {waiting.length}</h3>
		{#if waiting.length === 0}
			<span class="note">{d.guestPhotos ? 'No new photos. Guests send them from the Send a photo button on their phones.' : 'Guests can’t send photos right now.'}</span>
		{:else}
			<div class="grid">
				{#each waiting as photo (photo.id)}
					<div class="tile">
						{#if thumbs[photo.id]}<img src={thumbs[photo.id]} alt="Photo from {photo.from ?? 'a guest'}" />{:else}<div class="img"></div>{/if}
						<span>From <strong>{photo.from ?? 'a guest'}</strong> · {ago(photo.at)}</span>
						<div class="two">
							<button class="btn primary" onclick={() => decide(photo.id, 'shown')}><Check size={18} aria-hidden="true" /> Show on stage</button>
							<button class="btn ghost" onclick={() => decide(photo.id, 'declined')}><X size={18} aria-hidden="true" /> Don’t show</button>
						</div>
					</div>
				{/each}
			</div>
		{/if}
	</div>

	<div class="block">
		<h3>On the stage · {shown.length}</h3>
		{#if shown.length === 0}
			<span class="note">Photos you show appear here.</span>
		{:else}
			<div class="row-list">
				{#each shown as photo (photo.id)}
					<div class="small">
						{#if thumbs[photo.id]}<img src={thumbs[photo.id]} alt="Photo from {photo.from ?? 'a guest'}" />{:else}<div class="img"></div>{/if}
						<span class="note">From {photo.from ?? 'a guest'}</span>
						<button class="btn ghost" onclick={() => decide(photo.id, 'declined')}>Take down</button>
					</div>
				{/each}
			</div>
		{/if}
	</div>

	<div class="foot">
		<label class="field">
			<span>Each photo stays</span>
			<select value={d.pictureSeconds} onchange={(event) => set({ pictureSeconds: Number(event.currentTarget.value) as PictureSeconds })}>
				{#each PICTURE_SECONDS as seconds (seconds)}<option value={seconds}>{seconds} seconds</option>{/each}
			</select>
		</label>
		<label class="check"
			><input type="checkbox" checked={d.photoNames} onchange={(event) => set({ photoNames: event.currentTarget.checked })} /> Show the sender’s name on the photo</label
		>
		{#if confirmDelete}
			<span class="confirm">
				<button class="btn danger" onclick={deleteAll}>Delete them all</button>
				<button class="btn ghost" onclick={() => (confirmDelete = false)}>Keep them</button>
			</span>
		{:else}
			<button class="btn ghost danger-text" disabled={photos.length === 0} onclick={() => (confirmDelete = true)}>Delete tonight’s photos</button>
		{/if}
	</div>
	<span class="note">Photos are kept only on this laptop and deleted when the night ends. Each picture time is shared with your own pictures.</span>
</section>

<style>
	.photos {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
	}
	h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	h2 :global(svg) {
		color: var(--pink);
	}
	h3 {
		margin: 0;
		font-size: 1.05rem;
	}
	.block {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
	.note {
		color: var(--muted);
		font-size: 0.9rem;
		line-height: 1.4;
	}
	.link {
		background: none;
		border: 0;
		padding: 0;
		min-height: var(--tap);
		color: var(--accent);
		font: inherit;
		text-decoration: underline;
		cursor: pointer;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
		gap: 0.7rem;
	}
	.tile {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 0.7rem;
		border-radius: 0.8rem;
		background: var(--surface-2);
		border: 1px solid var(--border);
	}
	.tile img,
	.tile .img {
		height: 150px;
		width: 100%;
		object-fit: cover;
		border-radius: 0.5rem;
		background: var(--bg);
	}
	.two {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.4rem;
	}
	.two .btn,
	.foot .btn,
	.small .btn {
		min-height: var(--tap);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.3rem;
	}
	.row-list {
		display: flex;
		flex-wrap: wrap;
		gap: 0.7rem;
	}
	.small {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		width: 160px;
	}
	.small img,
	.small .img {
		height: 90px;
		width: 100%;
		object-fit: cover;
		border-radius: 0.5rem;
		background: var(--bg);
	}
	.foot {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.9rem;
		padding-top: 0.8rem;
		border-top: 1px solid var(--border);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.field span {
		color: var(--muted);
		font-size: 0.9rem;
	}
	.field select {
		min-height: var(--tap);
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}
	.check.strong {
		font-weight: 700;
	}
	.check input {
		width: 1.25rem;
		height: 1.25rem;
		accent-color: var(--accent);
	}
	.confirm {
		display: inline-flex;
		gap: 0.4rem;
		margin-inline-start: auto;
	}
	.danger-text {
		margin-inline-start: auto;
		color: #ff9b9b;
	}
	.danger {
		background: #b3261e;
		color: #fff;
	}
</style>

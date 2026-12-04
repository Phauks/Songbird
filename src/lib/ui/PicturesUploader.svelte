<script lang="ts">
	// The host's own pictures and loops for the "My pictures and loops" look, from the uploads
	// mockup Trevor approved (2026-12-04, https://claude.ai/artifact/Cnc3HW81NJ4zMgAhaxXDTp): add
	// files, see each upload's progress, remove one. The files are kept with the host's data on the
	// relay (relay/src/pictures.ts) and only the host key opens them.
	import { onDestroy } from 'svelte';
	import ImagePlus from '@lucide/svelte/icons/image-plus';
	import Film from '@lucide/svelte/icons/film';
	import { X } from '#lib/ui/icons.ts';
	import {
		MAX_PICTURE_BYTES,
		MAX_PICTURES,
		MAX_PICTURES_TOTAL,
		pictureKind,
		pictureProblem,
		picturesUsage,
		pictureType,
		type Picture,
		type PictureKind,
		type PictureProblem
	} from '#lib/core/stage/pictures.ts';
	import { formatPercent, formatSize } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { hostKey }: { hostKey: string } = $props();

	interface Upload {
		id: number;
		title: string;
		kind: PictureKind;
		/** 0 to 1. */
		progress: number;
		url: string;
	}

	let pictures = $state<Picture[]>([]);
	let uploads = $state<Upload[]>([]);
	/** Object URLs by picture name: files uploaded from here, or images read back from the relay. */
	let thumbs = $state<Record<string, string>>({});
	let note = $state('');
	let unreachable = $state(false);
	let nextId = 0;
	let dragging = $state(false);
	const usage = $derived(picturesUsage(pictures));

	const PROBLEMS: Record<PictureProblem | 'failed', (name: string) => string> = {
		'too-big': (name) => m.look_pictures_too_big({ name, size: formatSize(MAX_PICTURE_BYTES) }),
		'not-a-picture': (name) => m.look_pictures_not_picture({ name }),
		'too-many': () => m.look_pictures_too_many({ max: MAX_PICTURES }),
		full: (name) => m.look_pictures_full({ name }),
		failed: (name) => m.look_pictures_failed({ name })
	};

	async function refresh() {
		if (!hostKey) return;
		try {
			const response = await fetch('/api/pictures', { headers: { 'x-songbird-key': hostKey } });
			if (!response.ok) throw new Error(String(response.status));
			pictures = ((await response.json()) as { files: Picture[] }).files;
			unreachable = false;
			void loadThumbs();
		} catch {
			unreachable = true;
		}
	}

	/** Reads images back one at a time; loops show a symbol instead, so large videos are not downloaded here. */
	async function loadThumbs() {
		for (const picture of pictures) {
			if (picture.kind !== 'image' || picture.name in thumbs) continue;
			thumbs = { ...thumbs, [picture.name]: '' };
			try {
				const response = await fetch(`/api/pictures/file/${picture.name}`, { headers: { 'x-songbird-key': hostKey } });
				if (response.ok) thumbs = { ...thumbs, [picture.name]: URL.createObjectURL(await response.blob()) };
			} catch {
				// The tile keeps its plain background.
			}
		}
	}

	$effect(() => {
		void hostKey;
		void refresh();
	});

	onDestroy(() => {
		for (const url of Object.values(thumbs)) if (url) URL.revokeObjectURL(url);
	});

	async function add(files: FileList | null | undefined) {
		note = '';
		for (const file of files ?? []) {
			const type = pictureType(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
			const problem = pictureProblem(pictures, file.size, type);
			if (problem || !type) {
				note = PROBLEMS[problem ?? 'not-a-picture'](file.name);
				if (problem === 'too-many') return;
				continue;
			}
			const upload: Upload = { id: nextId++, title: file.name, kind: pictureKind(type), progress: 0, url: URL.createObjectURL(file) };
			uploads = [...uploads, upload];
			const answer = await send(file, (progress) => (uploads = uploads.map((u) => (u.id === upload.id ? { ...u, progress } : u))));
			uploads = uploads.filter((u) => u.id !== upload.id);
			if ('picture' in answer) {
				pictures = [...pictures, answer.picture];
				thumbs = { ...thumbs, [answer.picture.name]: upload.url };
			} else {
				URL.revokeObjectURL(upload.url);
				note = PROBLEMS[answer.problem](file.name);
				if (answer.problem === 'too-many') return;
			}
		}
	}

	/** Uploads one file. XMLHttpRequest, because fetch does not report upload progress in every browser. */
	function send(file: File, progress: (share: number) => void): Promise<{ picture: Picture } | { problem: PictureProblem | 'failed' }> {
		return new Promise((resolve) => {
			const request = new XMLHttpRequest();
			request.open('POST', '/api/pictures');
			request.setRequestHeader('x-songbird-key', hostKey);
			request.setRequestHeader('x-songbird-name', encodeURIComponent(file.name));
			request.upload.onprogress = (event) => event.lengthComputable && progress(event.loaded / event.total);
			request.onload = () => {
				try {
					const body = JSON.parse(request.responseText) as { picture?: Picture; problem?: PictureProblem };
					resolve(body.picture ? { picture: body.picture } : { problem: body.problem ?? 'failed' });
				} catch {
					resolve({ problem: 'failed' });
				}
			};
			request.onerror = () => resolve({ problem: 'failed' });
			request.send(file);
		});
	}

	async function remove(picture: Picture) {
		const before = pictures;
		pictures = pictures.filter((p) => p.name !== picture.name);
		try {
			const response = await fetch(`/api/pictures/file/${picture.name}`, { method: 'DELETE', headers: { 'x-songbird-key': hostKey } });
			if (!response.ok && response.status !== 404) throw new Error(String(response.status));
			if (thumbs[picture.name]) URL.revokeObjectURL(thumbs[picture.name]);
		} catch {
			pictures = before;
			unreachable = true;
		}
	}
</script>

<div
	class="uploader"
	class:dragging
	role="region"
	aria-label={m.look_pictures_title()}
	ondragover={(event) => {
		if (!event.dataTransfer?.types.includes('Files')) return;
		event.preventDefault();
		dragging = true;
	}}
	ondragleave={(event) => {
		if (!event.currentTarget.contains(event.relatedTarget as Node | null)) dragging = false;
	}}
	ondrop={(event) => {
		event.preventDefault();
		dragging = false;
		void add(event.dataTransfer?.files);
	}}
>
	<div class="top">
		<label class="btn primary add" class:off={usage.files >= MAX_PICTURES}>
			<input
				class="file"
				type="file"
				multiple
				accept="image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm"
				disabled={usage.files >= MAX_PICTURES}
				onchange={(event) => {
					const input = event.currentTarget;
					void add(input.files).finally(() => (input.value = ''));
				}}
			/>
			<ImagePlus size={18} aria-hidden="true" />
			{m.look_pictures_add()}
		</label>
		<span class="drop note">{m.look_pictures_drop()}</span>
		<span class="usage">
			{m.look_pictures_usage({ count: usage.files, max: MAX_PICTURES, used: formatSize(usage.bytes), total: formatSize(MAX_PICTURES_TOTAL) })}
		</span>
	</div>

	{#if note || unreachable}
		<p class="problem" role="alert">{note || m.look_pictures_unreachable()}</p>
	{/if}

	{#if pictures.length || uploads.length}
		<ul class="grid">
			{#each pictures as picture (picture.name)}
				<li class="tile">
					{#if thumbs[picture.name] && picture.kind === 'image'}
						<img src={thumbs[picture.name]} alt={picture.title} />
					{:else if thumbs[picture.name]}
						<!-- svelte-ignore a11y_media_has_caption -->
						<video src={thumbs[picture.name]} muted preload="metadata" aria-label={picture.title}></video>
					{:else}
						<span class="blank" role="img" aria-label={picture.title}>{#if picture.kind === 'video'}<Film size={28} aria-hidden="true" />{/if}</span>
					{/if}
					{#if picture.kind === 'video'}<span class="badge">{m.look_pictures_loop()}</span>{/if}
					<button class="btn icon remove" aria-label={m.look_pictures_remove({ name: picture.title || m.look_pictures_loop() })} onclick={() => void remove(picture)}>
						<X size={18} aria-hidden="true" />
					</button>
				</li>
			{/each}
			{#each uploads as upload (upload.id)}
				<li class="tile uploading" aria-label={m.look_pictures_uploading({ name: upload.title })}>
					{#if upload.kind === 'image'}<img src={upload.url} alt="" />{:else}<span class="blank"><Film size={28} aria-hidden="true" /></span>{/if}
					<span class="progress">
						<span class="bar" style:width={`${Math.round(upload.progress * 100)}%`}></span>
						<span class="share">{formatPercent(upload.progress)}</span>
					</span>
				</li>
			{/each}
		</ul>
	{:else if !unreachable}
		<span class="note">{m.look_pictures_empty()}</span>
	{/if}

	<span class="note">{m.look_pictures_hint({ size: formatSize(MAX_PICTURE_BYTES) })}</span>
	<span class="note">{m.look_pictures_kept()}</span>
</div>

<style>
	.uploader {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		border-radius: var(--radius);
		outline: 2px dashed transparent;
		outline-offset: 4px;
	}
	.uploader.dragging {
		outline-color: var(--accent);
	}
	/* Dropping files needs a mouse; touch screens only see the button. */
	@media (pointer: coarse) {
		.drop {
			display: none;
		}
	}
	.top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.6rem 1rem;
	}
	.add {
		min-height: var(--tap);
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		cursor: pointer;
		position: relative;
	}
	.add:focus-within {
		outline: 2px solid var(--pink);
		outline-offset: 2px;
	}
	.add.off {
		opacity: 0.5;
		cursor: default;
	}
	/* The real file box stays for keyboards and screen readers; the label is what shows. */
	.file {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
		overflow: hidden;
	}
	.usage,
	.note {
		color: var(--muted);
		font-size: var(--text-note);
	}
	.problem {
		margin: 0;
		padding: 0.5rem 0.7rem;
		border-radius: var(--radius);
		background: var(--bad-bg);
		border: 1px solid var(--bad-border);
		color: var(--bad-text);
		font-size: var(--text-note);
	}
	.grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
		gap: 0.6rem;
	}
	.tile {
		position: relative;
		aspect-ratio: 16 / 10;
		border-radius: var(--radius);
		overflow: hidden;
		background: var(--surface-3);
		border: 1px solid var(--border);
	}
	.tile img,
	.tile video,
	.blank {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: grid;
		place-items: center;
		color: var(--faint);
	}
	.badge {
		position: absolute;
		left: 0.4rem;
		bottom: 0.4rem;
		padding: 1px 8px;
		border-radius: var(--radius-pill);
		background: var(--scrim);
		color: var(--text);
		font-size: var(--text-small);
		font-weight: 700;
	}
	.remove {
		position: absolute;
		top: 0;
		right: 0;
		min-width: var(--tap);
		min-height: var(--tap);
		background: var(--scrim);
		border-radius: 0 0 0 var(--radius);
	}
	.uploading img {
		opacity: 0.5;
	}
	.progress {
		position: absolute;
		left: 0.5rem;
		right: 0.5rem;
		bottom: 0.5rem;
		height: 1.4rem;
		border-radius: var(--radius-pill);
		background: var(--scrim);
		overflow: hidden;
		display: grid;
		place-items: center;
	}
	.bar {
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		background: var(--accent);
		opacity: 0.6;
	}
	.share {
		position: relative;
		font-size: var(--text-small);
		font-weight: 700;
	}
</style>

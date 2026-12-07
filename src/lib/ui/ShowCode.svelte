<script lang="ts">
	// A screen waiting to show the Soundstage (approved mockup, Trevor 2026-12-06:
	// https://claude.ai/artifact/VLWfT6pyeUxzx12P2t55zp). It asks the relay every SHOW_POLL_MS for
	// its code; once a host types that code, the answer is a key and the screen opens the Soundstage.
	// Rules: src/lib/core/screens/screens.ts; the relay's side: relay/src/screen.ts.
	import { onMount } from 'svelte';
	import BrandBar from '#lib/ui/kit/BrandBar.svelte';
	import Qr from '#lib/ui/Qr.svelte';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import { PAIR_CODE_TTL_MS, screenAddUrl, SHOW_POLL_MS, type ShowAnswer } from '#lib/core/screens/screens.ts';
	import { m } from '#lib/paraglide/messages.js';

	let code = $state('');
	let expiresAt = $state(0);
	let offline = $state(false);
	let now = $state(Date.now());
	/** The relay's clock less this screen's, from the Date header: screens' own clocks can be wrong. */
	let clockSkew = 0;

	// The Date header counts whole seconds, so the time left is kept within a code's life.
	const left = $derived(Math.min(PAIR_CODE_TTL_MS / 1000, Math.max(0, Math.ceil((expiresAt - now - clockSkew) / 1000))));
	const qrText = $derived(code ? screenAddUrl(location.origin, code) : '');

	async function ask(): Promise<boolean> {
		try {
			const response = await fetch('/api/screen', { cache: 'no-store' });
			if (!response.ok) throw new Error(String(response.status));
			const date = Date.parse(response.headers.get('date') ?? '');
			if (Number.isFinite(date)) clockSkew = date - Date.now();
			const answer = (await response.json()) as ShowAnswer;
			offline = false;
			if (answer.kind === 'room') {
				location.replace(`/stage#key=${answer.key}&screen=1`);
				return false;
			}
			code = answer.code;
			expiresAt = answer.expiresAt;
		} catch {
			offline = true;
		}
		return true;
	}

	onMount(() => {
		let timer: ReturnType<typeof setTimeout> | null = null;
		let stopped = false;
		const next = async () => {
			if (stopped) return;
			if (await ask()) timer = setTimeout(() => void next(), SHOW_POLL_MS);
		};
		void next();
		const clock = setInterval(() => (now = Date.now()), 1000);
		return () => {
			stopped = true;
			if (timer) clearTimeout(timer);
			clearInterval(clock);
		};
	});
</script>

<div class="show">
	<BrandBar tag="div" />
	<main>
		<div class="words">
			<h1>{m.show_page_title()}</h1>
			{#if code}
				<p class="digits" aria-label={m.show_code_label({ code: code.split('').join(' ') })}>
					{#each code.split('') as digit, index (index)}<span aria-hidden="true">{digit}</span>{/each}
				</p>
				<p class="note">{m.show_code_note()}</p>
			{/if}
			{#if offline}<p class="note" role="status">{m.show_offline()}</p>{/if}
		</div>
		{#if qrText}
			<div class="scan">
				<Qr text={qrText} size={240} label={m.show_qr_label()} />
				<span>{m.show_scan_note()}</span>
			</div>
		{/if}
	</main>
	<p class="time">{code ? m.show_new_code({ time: formatDuration(left) }) : ''}</p>
</div>

<style>
	.show {
		min-height: 100dvh;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		padding-bottom: clamp(1.5rem, 4vh, 3.5rem);
		background: radial-gradient(ellipse at 20% 0%, var(--surface-2), var(--bg-stage) 60%);
		color: var(--text);
	}
	main {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: clamp(2rem, 5vw, 4rem);
		padding-inline: clamp(1.5rem, 6vw, 4.5rem);
	}
	.words {
		display: flex;
		flex-direction: column;
		gap: clamp(1.25rem, 3vh, 2rem);
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-weight: 700;
		font-size: clamp(2rem, 4.4vw, 3.5rem);
		line-height: 1.1;
	}
	.digits {
		margin: 0;
		display: flex;
		gap: clamp(0.6rem, 1.6vw, 1.25rem);
	}
	.digits span {
		width: clamp(4rem, 9vw, 7.25rem);
		aspect-ratio: 116 / 148;
		border-radius: var(--radius-card);
		background: var(--text);
		color: var(--bg);
		display: flex;
		align-items: center;
		justify-content: center;
		font-family: var(--font-display);
		font-weight: 700;
		font-size: clamp(3.5rem, 7.5vw, 6rem);
	}
	.note {
		margin: 0;
		font-size: clamp(1.1rem, 2.2vw, 1.75rem);
		color: var(--text-soft);
	}
	.scan {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1rem;
		color: var(--muted);
		font-size: clamp(1rem, 1.7vw, 1.4rem);
	}
	.time {
		margin: 0;
		min-height: 1.5em;
		padding-inline: clamp(1.5rem, 6vw, 4.5rem);
		color: var(--faint);
		font-size: clamp(0.95rem, 1.6vw, 1.25rem);
	}
	/* Upright and narrow screens: one centered column, as on the upright mockup. */
	@media (max-aspect-ratio: 1/1) {
		main {
			flex-direction: column;
			justify-content: center;
			text-align: center;
		}
		.words {
			align-items: center;
		}
		.time {
			text-align: center;
		}
	}
</style>

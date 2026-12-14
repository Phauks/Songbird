<script lang="ts">
	// A screen waiting to show the Soundstage (approved mockup, Trevor 2026-12-06:
	// https://claude.ai/artifact/VLWfT6pyeUxzx12P2t55zp). It asks the relay every SHOW_POLL_MS for
	// its code; once a host types that code, the answer is a key and the screen opens the Soundstage.
	// Rules: src/lib/core/screens/screens.ts; the relay's side: relay/src/screen.ts.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { stageAudio } from '#lib/client/beeps.ts';
	import { Check, Volume2 } from '#lib/ui/icons.ts';
	import BrandBar from '#lib/ui/kit/BrandBar.svelte';
	import Qr from '#lib/ui/Qr.svelte';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import { PAIR_CODE_LENGTH, PAIR_CODE_TTL_MS, screenAddUrl, SHOW_POLL_MS, type ShowAnswer } from '#lib/core/screens/screens.ts';
	import { m } from '#lib/paraglide/messages.js';

	let code = $state('');
	let expiresAt = $state(0);
	let offline = $state(false);
	let now = $state(Date.now());
	/** The relay's clock less this screen's, from the Date header: screens' own clocks can be wrong. */
	let clockSkew = 0;
	/** Whether the browser lets this page play sound: it waits for a press on the page first. */
	let soundOn = $state(false);
	let soundButton = $state<HTMLButtonElement | null>(null);

	/**
	 * Browsers keep sound off until someone presses on the page, and a screen opened from far away
	 * may get no press once the Soundstage shows (https://developer.chrome.com/blog/autoplay). One
	 * press here makes the Soundstage's audio context and lets it play (beeps.ts stageAudio); the
	 * Soundstage opens in this same page (goto), so it keeps that context with its sound on.
	 */
	function turnOnSound() {
		if (soundOn) return;
		const context = stageAudio();
		const check = () => (soundOn = context.state === 'running');
		void context.resume().then(check, check);
	}

	// The Date header counts whole seconds, so the time left is kept within a code's life.
	const left = $derived(Math.min(PAIR_CODE_TTL_MS / 1000, Math.max(0, Math.ceil((expiresAt - now - clockSkew) / 1000))));
	/**
	 * Until the relay answers, the code, its note and the QR are drawn unseen with a stand-in code of
	 * the same length, so they hold their places and the title does not jump up when the code comes
	 * (a layout shift of 0.16 on an upright 412x771 screen, own measurement, 2026-12-14).
	 */
	const shownCode = $derived(code || '0'.repeat(PAIR_CODE_LENGTH));
	const qrText = $derived(screenAddUrl(location.origin, shownCode));

	async function ask(): Promise<boolean> {
		try {
			const response = await fetch('/api/screen', { cache: 'no-store' });
			if (!response.ok) throw new Error(String(response.status));
			const date = Date.parse(response.headers.get('date') ?? '');
			if (Number.isFinite(date)) clockSkew = date - Date.now();
			const answer = (await response.json()) as ShowAnswer;
			offline = false;
			if (answer.kind === 'room') {
				// In this same page, so the sound turned on here stays on (turnOnSound).
				void goto(`/stage#key=${answer.key}&screen=1`, { replaceState: true });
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
		// The remote's OK key or a tap is the press the browser waits for.
		soundButton?.focus();
		const clock = setInterval(() => (now = Date.now()), 1000);
		return () => {
			stopped = true;
			if (timer) clearTimeout(timer);
			clearInterval(clock);
		};
	});
</script>

<!-- Any press on the page counts: the browser lets sound play after it. -->
<svelte:window onpointerdown={turnOnSound} onkeydown={turnOnSound} />

<div class="show">
	<BrandBar tag="div" />
	<main>
		<div class="words">
			<h1>{m.show_page_title()}</h1>
			<p class="digits" class:held={!code} aria-hidden={code ? undefined : 'true'} aria-label={code ? m.show_code_label({ code: code.split('').join(' ') }) : undefined}>
				{#each shownCode.split('') as digit, index (index)}<span aria-hidden="true">{digit}</span>{/each}
			</p>
			<p class="note" class:held={!code} aria-hidden={code ? undefined : 'true'}>{m.show_code_note()}</p>
			{#if soundOn}
				<p class="sound on" role="status"><Check size={28} aria-hidden="true" />{m.show_sound_on()}</p>
			{:else}
				<button class="sound" bind:this={soundButton} onclick={turnOnSound}><Volume2 size={28} aria-hidden="true" />{m.stage_turn_on_sound()}</button>
			{/if}
			{#if offline}<p class="note" role="status">{m.show_offline()}</p>{/if}
		</div>
		<div class="scan" class:held={!code} aria-hidden={code ? undefined : 'true'}>
			<Qr text={qrText} size={240} label={m.show_qr_label()} />
			<span>{m.show_scan_note()}</span>
		</div>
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
	.sound {
		align-self: flex-start;
		display: inline-flex;
		align-items: center;
		gap: 0.75rem;
		min-height: max(var(--tap), 3.5rem);
		margin: 0;
		padding: 0 1.75rem;
		border-radius: var(--radius-card);
		font-size: clamp(1.1rem, 2vw, 1.6rem);
	}
	button.sound {
		border: none;
		background: var(--accent-soft);
		color: var(--text);
	}
	button.sound:focus-visible {
		outline: 3px solid var(--text);
		outline-offset: 4px;
	}
	.sound.on {
		padding: 0;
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
	.held {
		visibility: hidden;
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
		.sound {
			align-self: center;
		}
		.time {
			text-align: center;
		}
	}
</style>

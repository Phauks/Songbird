<script lang="ts">
	// Settings > Lyrics (approved mockup "Lyric timing source setting", Trevor 2026-12-07: "Remove
	// recommended. Beyond that, yes";
	// https://claude.ai/artifact/PnoPjDUzsQTVzLdydN5tWn): where each word's start comes from when a
	// song's lyrics are timed. The choices and their evidence are in
	// src/lib/core/lyrics/word-timing.ts; the host's object keeps them (relay/src/lyrics-settings.ts).
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import { DEFAULT_WORD_TIMING, isWordTiming, type WordTiming } from '#lib/core/lyrics/word-timing.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { hostKey }: { hostKey: string } = $props();

	let wordTiming = $state<WordTiming | null>(null);
	let failed = $state(false);

	async function call(method: 'GET' | 'POST', body?: unknown): Promise<void> {
		if (!hostKey) return;
		try {
			const response = await fetch('/api/lyrics/settings', {
				method,
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: body === undefined ? undefined : JSON.stringify(body)
			});
			const answer = (await response.json().catch(() => null)) as { wordTiming?: unknown } | null;
			failed = !response.ok || !isWordTiming(answer?.wordTiming);
			if (!failed && isWordTiming(answer?.wordTiming)) wordTiming = answer.wordTiming;
		} catch {
			failed = true;
		}
	}

	$effect(() => {
		void call('GET');
	});

	function pick(choice: WordTiming) {
		const before = wordTiming;
		wordTiming = choice;
		void call('POST', { wordTiming: choice }).then(() => {
			if (failed) wordTiming = before;
		});
	}

	const items = $derived([
		{ value: 'songbird-lrclib' as const, label: m.lyrics_timing_songbird_lrclib(), detail: m.lyrics_timing_songbird_lrclib_note() },
		{ value: 'songbird' as const, label: m.lyrics_timing_songbird(), detail: m.lyrics_timing_songbird_note() },
		{ value: 'lrclib-first' as const, label: m.lyrics_timing_lrclib_first(), detail: m.lyrics_timing_lrclib_first_note() },
		{ value: 'lrclib-only' as const, label: m.lyrics_timing_lrclib_only(), detail: m.lyrics_timing_lrclib_only_note() }
	]);
</script>

<section class="card lyrics-settings" aria-labelledby="lyrics-settings-title">
	<CardTitle id="lyrics-settings-title">{m.settings_lyrics()}</CardTitle>
	<SettingGroup title={m.lyrics_timing_title()} note={m.lyrics_timing_foot()}>
		<div class="choices">
			<Choices look="tiles" align="start" min="16rem" label={m.lyrics_timing_title()} {items} value={wordTiming ?? DEFAULT_WORD_TIMING} disabled={wordTiming === null} onpick={pick} />
		</div>
	</SettingGroup>
	{#if failed}<p class="warn" role="alert">{m.lyrics_timing_failed()}</p>{/if}
</section>

<style>
	/* The section's first heading sits at the top of the card (Settings gives card headings space above). */
	.lyrics-settings.card :global(.setgroup:first-of-type > h3) {
		margin-top: 0;
	}
	.choices :global(.tile.detailed) {
		min-height: 5.5rem;
		justify-content: flex-start;
		padding: 0.7rem 0.85rem;
		gap: 0.25rem;
	}
	.choices :global(.tile .detail) {
		line-height: 1.35;
	}
	.warn {
		margin: 0.5rem 0 0;
		color: var(--gold);
		font-size: var(--text-note);
	}
</style>

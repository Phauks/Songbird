<script lang="ts">
	// More about an artist or album on its page (Trevor, 2026-12-04: "We should find a good public
	// source of info to populate the artist and album pages"): Wikipedia's opening paragraph,
	// credited and linked as its CC BY-SA 4.0 licence asks
	// (https://en.wikipedia.org/wiki/Wikipedia:Reusing_Wikipedia_content), and years, country and
	// genres from MusicBrainz (CC0). Loads after the page, since the lookups are slow; shows
	// nothing when the sources know nothing.
	import type { About, AboutFact, AboutFactKind } from '#lib/core/songs/about.ts';
	import { loadAbout } from '#lib/client/browse.svelte.ts';
	import { language } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import { ExternalLink } from '#lib/ui/icons.ts';

	let { id, name, artist }: { id: string; name: string; artist?: string } = $props();

	let about = $state<About | null>(null);

	$effect(() => {
		let current = true;
		about = null;
		void loadAbout(id, name, artist).then((found) => {
			if (current) about = found;
		});
		return () => {
			current = false;
		};
	});

	const LABELS: Record<AboutFactKind, () => string> = {
		formed: m.browse_fact_formed,
		born: m.browse_fact_born,
		ended: m.browse_fact_ended,
		died: m.browse_fact_died,
		country: m.browse_fact_country,
		genres: m.browse_fact_genres,
		released: m.browse_fact_released
	};

	function value(fact: AboutFact): string {
		if (fact.kind !== 'country') return fact.value;
		try {
			return new Intl.DisplayNames([language()], { type: 'region' }).of(fact.value) ?? fact.value;
		} catch {
			return fact.value;
		}
	}
</script>

{#if about && (about.summary || about.facts.length)}
	<section class="about" aria-label={m.browse_about()}>
		{#if about.facts.length}
			<dl>
				{#each about.facts as fact (fact.kind)}
					<div>
						<dt>{LABELS[fact.kind]()}</dt>
						<dd>{value(fact)}</dd>
					</div>
				{/each}
			</dl>
		{/if}
		{#if about.summary}
			<p class="summary" lang="en" dir="auto">{about.summary}</p>
			{#if about.sourceUrl}
				<p class="credit">
					<ParaglideMessage message={m.browse_about_credit} inputs={{}}>
						{#snippet link({ children })}<a href={about?.sourceUrl} target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}
					</ParaglideMessage>
				</p>
			{/if}
		{/if}
		{#if about.musicbrainzUrl}
			<a class="more" href={about.musicbrainzUrl} target="_blank" rel="noopener noreferrer">{m.browse_about_musicbrainz()}<ExternalLink size={14} aria-hidden="true" /></a>
		{/if}
	</section>
{/if}

<style>
	.about {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 0.9rem 1rem;
		border-radius: var(--radius-card);
		background: var(--surface);
		border: 1px solid var(--border);
	}
	dl {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem 1.4rem;
		margin: 0;
	}
	dl div {
		display: flex;
		flex-direction: column;
	}
	dt {
		color: var(--muted);
		font-size: var(--text-small);
	}
	dd {
		margin: 0;
		font-weight: 700;
	}
	.summary {
		margin: 0;
		line-height: 1.5;
		color: var(--text-soft);
	}
	.credit {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.credit a,
	.more {
		color: var(--pink);
	}
	.more {
		align-self: flex-start;
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		min-height: var(--tap);
		font-size: var(--text-small);
	}
</style>

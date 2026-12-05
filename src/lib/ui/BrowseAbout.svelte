<script lang="ts">
	// More about an artist or album on its page (Trevor, 2026-12-04: "We should find a good public
	// source of info to populate the artist and album pages"): Wikipedia's opening paragraph,
	// credited and linked as its CC BY-SA 4.0 licence asks
	// (https://en.wikipedia.org/wiki/Wikipedia:Reusing_Wikipedia_content), and years, country and
	// genres from MusicBrainz (CC0). Loads after the page, since the lookups are slow; shows
	// nothing when the sources know nothing. Each genre opens its artists (Trevor, 2026-12-05: "can
	// we make genres clickable on an artist page to see other artists?"; GenreArtists).
	import type { About, AboutFact, AboutFactKind } from '#lib/core/songs/about.ts';
	import { browsing, loadAbout } from '#lib/client/browse.svelte.ts';
	import { genreNames } from '#lib/core/songs/artist-links.ts';
	import { language } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import { ChevronRight, ExternalLink } from '#lib/ui/icons.ts';

	let {
		id,
		name,
		artist,
		inHero = false,
		placeholder = false
	}: {
		id?: string;
		name?: string;
		artist?: string;
		/** Inside the page's top band, to the right of the name on wide screens and under it on narrow ones (Trevor, 2026-12-04). */
		inHero?: boolean;
		/** Only the loading shape, while the page itself loads. */
		placeholder?: boolean;
	} = $props();

	/** undefined while loading, null when the open sources know nothing. */
	let about = $state<About | null | undefined>(undefined);
	/** The paragraph shows three lines until More is tapped. */
	let open = $state(false);
	let paragraph = $state<HTMLElement | null>(null);
	/** More shows only when the paragraph is longer than its three lines. */
	let clipped = $state(false);
	$effect(() => {
		if (paragraph && about?.summary && !open) clipped = paragraph.scrollHeight > paragraph.clientHeight + 1;
	});

	$effect(() => {
		let current = true;
		about = undefined;
		open = false;
		if (placeholder || !id || !name) return;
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

{#if about === undefined}
	<!-- Holds the place while the lookups run, so nothing below moves when the text arrives (Trevor, 2026-12-04). -->
	<div class="about loading" class:inhero={inHero} aria-hidden="true">
		<span class="skel line facts"></span>
		<span class="skel line"></span>
		<span class="skel line"></span>
		<span class="skel line mid"></span>
	</div>
{:else if about && (about.summary || about.facts.length)}
	<section class="about" class:inhero={inHero} aria-label={m.browse_about()}>
		{#if about.facts.length}
			<dl>
				{#each about.facts as fact (fact.kind)}
					<div>
						<dt>{LABELS[fact.kind]()}</dt>
						{#if fact.kind === 'genres'}
							<dd class="genres">
								{#each genreNames(fact.value) as genre (genre)}
									<button class="chip" onclick={() => browsing.open({ kind: 'tag', id: genre })}>{genre}<ChevronRight size={16} aria-hidden="true" /></button>
								{/each}
							</dd>
						{:else}
							<dd>{value(fact)}</dd>
						{/if}
					</div>
				{/each}
			</dl>
		{/if}
		{#if about.summary}
			<p class="summary" class:open lang="en" dir="auto" bind:this={paragraph}>{about.summary}</p>
			{#if clipped || open}
				<button class="toggle" aria-expanded={open} onclick={() => (open = !open)}>{open ? m.browse_less() : m.browse_more()}</button>
			{/if}
		{/if}
		{#if (about.summary && about.sourceUrl) || about.musicbrainzUrl}
		<p class="credit">
			{#if about.summary && about.sourceUrl}
				<span
					><ParaglideMessage message={m.browse_about_credit} inputs={{}}
						>{#snippet link({ children })}<a href={about?.sourceUrl} target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}</ParaglideMessage
					></span
				>
			{/if}
			{#if about.musicbrainzUrl}
				{#if about.summary && about.sourceUrl}<span aria-hidden="true">·</span>{/if}
				<a href={about.musicbrainzUrl} target="_blank" rel="noopener noreferrer">{m.browse_about_musicbrainz()}<ExternalLink size={12} aria-hidden="true" /></a>
			{/if}
		</p>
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
	/* In the top band: no box of its own, a line between it and the name. */
	.about.inhero {
		flex: 1;
		min-width: 0;
		padding: 0 0 0 1.4rem;
		border: 0;
		border-inline-start: 1px solid var(--border-strong);
		border-radius: 0;
		background: none;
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
	/* Each genre is the kit's chip, a button that opens the genre's artists. */
	.genres {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		margin-top: 0.25rem;
	}
	.genres .chip {
		display: inline-flex;
		align-items: center;
		gap: 0.15rem;
		min-height: var(--tap);
		padding-inline: 0.8rem 0.55rem;
		color: inherit;
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}
	.genres .chip:hover {
		border-color: var(--border-strong);
	}
	.summary {
		margin: 0;
		line-height: 1.5;
		color: var(--text-soft);
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.summary.open {
		display: block;
	}
	.toggle {
		align-self: flex-start;
		min-height: var(--tap);
		margin: -0.6rem 0 -0.4rem;
		padding: 0;
		border: 0;
		background: none;
		color: var(--pink);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}
	.credit {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem;
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.credit a {
		display: inline-flex;
		align-items: center;
		gap: 0.2rem;
		color: var(--pink);
	}
	/* In the top band the place is held at the height of the facts, three lines and the credit. */
	.about.inhero {
		min-height: 11.25rem;
	}
	.loading {
		gap: 0.7rem;
		justify-content: center;
	}
	.skel.facts {
		width: 45%;
		height: 1.6rem;
	}
	.skel.mid {
		width: 70%;
	}
	/* Narrow screens: under the name, the line moves to the top. */
	@media (max-width: 640px) {
		.about.inhero {
			flex: 1 1 100%;
			min-height: 14rem;
			padding: 0.8rem 0 0;
			border-inline-start: 0;
			border-top: 1px solid var(--border-strong);
			text-align: start;
		}
		/* Facts as short label and value pairs, so they take one or two lines. */
		dl {
			gap: 0.15rem 1rem;
		}
		dl div {
			flex-direction: row;
			align-items: baseline;
			gap: 0.35rem;
		}
	}
</style>

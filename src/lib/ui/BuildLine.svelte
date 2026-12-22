<script lang="ts">
	// The build this page runs, as one quiet line at the foot of the page where a guest types a name
	// (Trevor, 2026-12-11: "Also on the guest name page"). The same values, words and look as the
	// line on the room-code page (relay/src/page.ts) and the rows of Settings > About (AboutPanel).
	import { BUILD } from '#lib/client/build-info.ts';
	import { builtDate, commitLink, shortCommit } from '#lib/core/updates/build.ts';
	import { regionalLanguage } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	const built = builtDate(BUILD);
	const builtText = $derived(built ? new Intl.DateTimeFormat(regionalLanguage(), { dateStyle: 'medium', timeStyle: 'short' }).format(built) : '');
	const commit = shortCommit(BUILD.commit);
	const link = commitLink(BUILD.commit);
</script>

<dl class="build">
	<div><dt>{m.about_version()}</dt><dd>{BUILD.version}</dd></div>
	{#if built}
		<div><dt>{m.about_built()}</dt><dd><time datetime={BUILD.builtAt}>{builtText}</time></dd></div>
	{/if}
	{#if commit && link}
		<div><dt>{m.about_commit()}</dt><dd><a href={link} target="_blank" rel="noreferrer"><code>{commit}</code></a></dd></div>
	{/if}
</dl>

<style>
	/* Always at the bottom edge of the screen, with no scrolling (Trevor, 2026-12-11): on a screen
	   too short for the page, the rest scrolls under it. 16px under the line on every screen; the
	   link's space for a tap (15px above and below, so at least var(--tap) with the line's height)
	   takes no room and stays inside the page. */
	.build {
		position: sticky;
		bottom: 0;
		margin: 0;
		padding: 8px 18px max(16px, env(safe-area-inset-bottom));
		background: var(--bg);
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		align-items: baseline;
		gap: 0 16px;
		color: var(--faint);
		font-size: var(--text-small);
	}
	.build div {
		display: flex;
		align-items: baseline;
		gap: 6px;
	}
	dt,
	dd {
		margin: 0;
	}
	dd {
		color: var(--muted);
	}
	a {
		display: inline-block;
		padding: 15px 8px;
		margin: -15px -8px;
		color: inherit;
	}
	code {
		font-family: var(--font-mono);
	}
</style>

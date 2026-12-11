<script lang="ts">
	// The build this page runs, as one quiet line at the foot of the page where a guest types a name
	// (Trevor, 2026-12-11: "Also on the guest name page"). The same values, words and look as the
	// line on the room-code page (relay/src/page.ts) and the rows of Settings > About (AboutPanel).
	import { BUILD } from '#lib/client/build-info.ts';
	import { builtDate, commitLink, shortCommit } from '#lib/core/updates/build.ts';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { m } from '#lib/paraglide/messages.js';

	const built = builtDate(BUILD);
	const builtText = built ? new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(built) : '';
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
	.build {
		margin: 0;
		padding: 0 18px max(28px, env(safe-area-inset-bottom));
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		align-items: center;
		gap: 0 18px;
		min-height: var(--tap);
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
		display: inline-flex;
		align-items: center;
		min-height: var(--tap);
		color: inherit;
	}
	code {
		font-family: var(--font-mono);
	}
</style>

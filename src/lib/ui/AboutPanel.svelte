<script lang="ts">
	// Settings > About: the build this page runs (Trevor, 2026-12-05: "add an about section that
	// shows the build info, such as when it was built"). Labels on the left, values on the right,
	// like the other Settings sections.
	import { Info } from '#lib/ui/icons.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import { BUILD } from '#lib/client/build-info.ts';
	import { builtDate, commitLink, shortCommit } from '#lib/core/updates/build.ts';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { m } from '#lib/paraglide/messages.js';

	const built = builtDate(BUILD);
	const builtText = built ? new Intl.DateTimeFormat(getLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(built) : '';
	const commit = shortCommit(BUILD.commit);
	const link = commitLink(BUILD.commit);
</script>

<section class="card about" aria-labelledby="about-title">
	<CardTitle id="about-title" icon={Info}>{m.settings_about()}</CardTitle>
	<dl>
		<div>
			<dt>{m.about_version()}</dt>
			<dd>{BUILD.version}</dd>
		</div>
		{#if built}
			<div>
				<dt>{m.about_built()}</dt>
				<dd><time datetime={BUILD.builtAt}>{builtText}</time></dd>
			</div>
		{/if}
		{#if commit && link}
			<div>
				<dt>{m.about_commit()}</dt>
				<dd><a href={link} target="_blank" rel="noreferrer"><code>{commit}</code></a></dd>
			</div>
		{/if}
	</dl>
</section>

<style>
	dl {
		margin: 0;
	}
	dl > div {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		min-height: var(--tap);
		border-top: 1px solid var(--border);
	}
	dl > div:first-child {
		border-top: 0;
	}
	dt {
		color: var(--muted);
	}
	dd {
		margin: 0;
		text-align: end;
	}
	a {
		display: inline-flex;
		align-items: center;
		min-height: var(--tap);
		color: var(--accent);
	}
</style>

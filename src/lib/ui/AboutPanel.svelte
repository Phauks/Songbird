<script lang="ts">
	// Settings > About: the build this page runs (Trevor, 2026-12-05: "add an about section that
	// shows the build info, such as when it was built"). Labels on the left, values on the right,
	// like the other Settings sections.
	import { Info } from '#lib/ui/icons.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import { BUILD } from '#lib/client/build-info.ts';
	import { builtDate, commitLink, shortCommit } from '#lib/core/updates/build.ts';
	import { regionalLanguage } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	const built = builtDate(BUILD);
	const builtText = $derived(built ? new Intl.DateTimeFormat(regionalLanguage(), { dateStyle: 'medium', timeStyle: 'short' }).format(built) : '');
	const commit = shortCommit(BUILD.commit);
	const link = commitLink(BUILD.commit);
</script>

<section class="card about" aria-labelledby="about-title">
	<CardTitle id="about-title" icon={Info}>{m.settings_about()}</CardTitle>
	<SettingGroup>
		<SettingRow title={m.about_version()}><span>{BUILD.version}</span></SettingRow>
		{#if built}
			<SettingRow title={m.about_built()}><time datetime={BUILD.builtAt}>{builtText}</time></SettingRow>
		{/if}
		{#if commit && link}
			<SettingRow title={m.about_commit()}><a href={link} target="_blank" rel="noreferrer"><code>{commit}</code></a></SettingRow>
		{/if}
	</SettingGroup>
</section>

<style>
	a {
		display: inline-flex;
		align-items: center;
		min-height: var(--tap);
		color: var(--accent);
	}
</style>

<script lang="ts">
	// Opens the Soundstage in a new tab or window, from the host side menu. A plain link with a
	// new-window icon (Trevor, 2026-12-05: "remove the open soundstage blah blah screen, just show a
	// new tab/window icon and call it a day"): no panel and no screen picker. The browser decides
	// tab or window, and the person moves it to the screen they want. The named target means a second
	// click goes back to the Soundstage already open instead of opening another one.
	import { ExternalLink } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { stageUrl }: { stageUrl: string } = $props();
</script>

<a class="row" href={stageUrl} target="songbird-stage" title={m.stage_open()}>
	<ExternalLink size={22} aria-hidden="true" />{m.stage_open()}
</a>

<style>
	.row {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		box-sizing: border-box;
		min-height: 48px;
		padding: 0 14px;
		border-radius: var(--radius);
		color: var(--muted);
		text-decoration: none;
	}
	.row:hover {
		background: var(--surface-2);
	}
</style>

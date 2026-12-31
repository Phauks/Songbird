<script lang="ts">
	// Opens the Soundstage in a new tab or window, from the host side menu. A plain link with a
	// new-window icon (Trevor, 2026-12-05: "remove the open soundstage blah blah screen, just show a
	// new tab/window icon and call it a day"): no panel and no screen picker. The browser decides
	// tab or window, and the person moves it to the screen they want. The named target means a second
	// click goes back to the Soundstage already open instead of opening another one.
	import { ExternalLink } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { stageUrl }: { stageUrl: string } = $props();

	const TARGET = 'songbird-stage';
	/**
	 * A tab keeps its name when it moves to another page of the same site. A tab that once was the
	 * Soundstage and is now this host screen (the room closed, then a new one started in it) would
	 * still be named for the Soundstage, and the link would open the Soundstage over the host screen
	 * (Trevor, 2026-12-05: "i oppened soundstaeg and it opened in the same tab"). Clearing the name
	 * here makes the link open a new tab or window.
	 */
	function freeName() {
		if (window.name === TARGET) window.name = '';
	}
	$effect(freeName);
</script>

<a class="row" href={stageUrl} target={TARGET} onclick={freeName}>
	<ExternalLink size={22} aria-hidden="true" /><span class="name">{m.stage_open()}</span>
</a>

<style>
	.row {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		box-sizing: border-box;
		min-height: var(--place-h, 48px);
		padding: 0 14px;
		border-radius: var(--radius);
		color: var(--muted);
		text-decoration: none;
		/* The words are cut off, not wrapped, while the side menu collapses around the link. */
		white-space: nowrap;
		overflow: hidden;
	}
	.row :global(svg) {
		flex: none;
	}
	.row:hover {
		background: var(--surface-2);
	}
</style>

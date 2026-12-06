<script lang="ts">
	// Why a pasted YouTube link gave no song (approved "Add from a YouTube link" mockup, Trevor
	// 2026-12-06: https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-link). Host search and guest
	// devices show the same words.
	import type { LinkAnswer } from '#lib/core/songs/youtube-link.ts';
	import { CircleAlert } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { link }: { link: Exclude<LinkAnswer, 'video'> } = $props();
</script>

<div class="linkproblem" role="status">
	<CircleAlert size={22} color="var(--gold)" aria-hidden="true" />
	<div>
		<strong>{link === 'missing' ? m.search_link_missing() : m.search_link_not_video()}</strong>
		<span>{link === 'missing' ? m.search_link_missing_fix() : m.search_link_not_video_fix()}</span>
	</div>
</div>

<style>
	.linkproblem {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.85rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.linkproblem div {
		display: flex;
		flex-direction: column;
		line-height: 1.35;
	}
	.linkproblem span {
		color: var(--muted);
		font-size: var(--text-small);
	}
</style>

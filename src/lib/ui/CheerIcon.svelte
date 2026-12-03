<script lang="ts">
	import type { Reaction } from '#lib/core/protocol.ts';

	let { reaction, size = 24 }: { reaction: Reaction; size?: number } = $props();
</script>

<!-- Icons drawn for the Phone mockup's cheer bar. -->
{#if reaction === 'applause'}
	<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"
		><path d="M8 13V5a2 2 0 0 1 4 0v6M12 11V4a2 2 0 0 1 4 0v8M16 12V7a2 2 0 0 1 4 0v6a8 8 0 0 1-8 8h-1a7 7 0 0 1-6-3.5L3 13a2 2 0 0 1 3.4-2L8 13"
		></path></svg
	>
{:else if reaction === 'fire'}
	<svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"
		><path d="M12 2c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-5 1-8.5z"></path></svg
	>
{:else if reaction === 'love'}
	<svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"
		><path
			d="M12 21s-7.5-4.6-9.5-9.2C1 8.4 3.2 5 6.6 5c2 0 3.5 1.1 5.4 3.2C13.9 6.1 15.4 5 17.4 5 20.8 5 23 8.4 21.5 11.8 19.5 16.4 12 21 12 21z"
		></path></svg
	>
{:else if reaction === 'tambourine'}
	<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"
		><circle cx="12" cy="12" r="8"></circle><circle cx="12" cy="4" r="1.5"></circle><circle cx="20" cy="12" r="1.5"></circle><circle
			cx="12"
			cy="20"
			r="1.5"
		></circle><circle cx="4" cy="12" r="1.5"></circle></svg
	>
{:else}
	<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"
		><path
			d="M5.8 11.3 2 22l10.7-3.8M4 3h.01M22 8h.01M15 2h.01M22 20h.01M22 2l-2.2.7a2.9 2.9 0 0 0-1.9 3.4c.2.8-.4 1.7-1.3 1.7h-.4c-.9 0-1.7.6-1.9 1.5L14 11M22 13l-.8-.3c-.9-.3-1.9.3-2 1.2-.1.7-.7 1.1-1.4 1.1H17"
		></path><path d="M11 2l.3.8c.3.9-.3 1.9-1.2 2-.7.1-1.1.7-1.1 1.4V7"></path></svg
	>
{/if}

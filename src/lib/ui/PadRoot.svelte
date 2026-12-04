<script lang="ts">
	// Controller support for every screen (docs/controllers.md): starts listening to controllers
	// and shows the hint bar and the controller keyboard. Put once in the page layout.
	import { onDestroy, onMount } from 'svelte';
	import { pad } from '#lib/client/pad-nav.svelte.ts';
	import PadHints from './PadHints.svelte';
	import PadKeyboard from './PadKeyboard.svelte';

	onMount(() => void pad.start());
	onDestroy(() => pad.stop());
</script>

<PadKeyboard />
<PadHints />

<script lang="ts">
	// Cheer icons from Lucide (https://lucide.dev), per Trevor's rule of an icon pack for symbols.
	import Drum from '@lucide/svelte/icons/drum';
	import Flame from '@lucide/svelte/icons/flame';
	import HandMetal from '@lucide/svelte/icons/hand-metal';
	import Heart from '@lucide/svelte/icons/heart';
	import PartyPopper from '@lucide/svelte/icons/party-popper';
	import type { Reaction } from '#lib/core/room/protocol.ts';

	let { reaction, size = 24 }: { reaction: Reaction; size?: number } = $props();

	const ICONS = { applause: HandMetal, fire: Flame, love: Heart, tambourine: Drum, party: PartyPopper } as const;
	const Icon = $derived(ICONS[reaction]);
</script>

<Icon {size} aria-hidden="true" fill={reaction === 'love' || reaction === 'fire' ? 'currentColor' : 'none'} />

<script lang="ts">
	// Settings > Side menu: collapse the host screen's side menu to its icons, and let the collapsed
	// menu open on hover (Trevor, 2026-12-10: "allow option in settings to open on hover as well";
	// approved mockup https://claude.ai/artifact/7Dd6jWZ1HtxryKPpGLfcGp). Both are kept on this device
	// (src/lib/client/side-menu.svelte.ts). The button at the foot of the menu flips the first one too.
	import { PanelLeft } from '#lib/ui/icons.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import { sideMenu } from '#lib/client/side-menu.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	const choice = $derived(sideMenu.choice);
</script>

<section class="card" aria-labelledby="side-menu-title">
	<CardTitle id="side-menu-title" icon={PanelLeft}>{m.settings_side_menu()}</CardTitle>
	<SettingGroup note={m.side_menu_saved()}>
		<SwitchRow title={m.side_menu_icons()} note={m.side_menu_icons_note()} checked={choice.collapsed} onclick={() => sideMenu.set({ collapsed: !choice.collapsed })} />
		<SwitchRow sub dim={!choice.collapsed} title={m.side_menu_hover()} note={m.side_menu_hover_note()} checked={choice.hover} onclick={() => sideMenu.set({ hover: !choice.hover })} />
	</SettingGroup>
</section>

<!--
	A thin line between groups of places in a side menu (SideRail.svelte), so the groups can be told
	apart when the menu is collapsed to icons (Trevor, 2026-12-10: "can we add slight lines or
	delineations in the left sidebar so that the sections make more sense when closed?"). It shows in
	the whole menu too, so no icon moves as the menu opens and closes.
-->
<hr class="rule" />

<style>
	.rule {
		flex: none;
		height: 1px;
		margin: var(--rule-gap, 6px) 8px;
		border: none;
		background: var(--border);
	}
</style>

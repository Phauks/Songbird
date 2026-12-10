/**
 * The host screen's side menu on wide screens can collapse to its icons (Trevor, 2026-12-10: "are
 * you going to make the left sidebar collapsible?", then "yes"), and the collapsed menu can open
 * while the pointer is over it ("allow option in settings to open on hover as well"). Both choices
 * are kept on the device, since they fit its screen and its pointer, not the room. Approved mockup:
 * https://claude.ai/artifact/7Dd6jWZ1HtxryKPpGLfcGp.
 */
export type SideMenuChoice = {
	/** Only the icons show; the page gets the room. */
	collapsed: boolean;
	/** The collapsed menu opens over the page while the pointer is over it. */
	hover: boolean;
};

/** A new device: the whole menu, as before, and no opening on hover. */
export const SIDE_MENU_DEFAULT: SideMenuChoice = { collapsed: false, hover: false };

/** The choice from saved text; anything unreadable is the default. */
export function parseSideMenu(text: string | null | undefined): SideMenuChoice {
	if (!text) return { ...SIDE_MENU_DEFAULT };
	try {
		const saved: unknown = JSON.parse(text);
		if (typeof saved !== 'object' || saved === null) return { ...SIDE_MENU_DEFAULT };
		const { collapsed, hover } = saved as Record<string, unknown>;
		return { collapsed: collapsed === true, hover: hover === true };
	} catch {
		return { ...SIDE_MENU_DEFAULT };
	}
}

/** What the menu looks like now. */
export type SideMenuLook = 'full' | 'icons' | 'over';

/**
 * The menu's look: the whole menu, its icons, or the whole menu over the page. `peek` is true while
 * the pointer (or keyboard focus) is in the collapsed menu; it only opens the menu when the device
 * turned that on.
 */
export function sideMenuLook(choice: SideMenuChoice, peek: boolean): SideMenuLook {
	if (!choice.collapsed) return 'full';
	return choice.hover && peek ? 'over' : 'icons';
}

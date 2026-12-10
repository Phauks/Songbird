// The host side menu's look on this device: collapsed to its icons or not, and whether the
// collapsed menu opens on hover (src/lib/core/host/side-menu.ts). Kept in this browser's storage,
// so the device remembers it for every room.
import { parseSideMenu, SIDE_MENU_DEFAULT, type SideMenuChoice } from '#lib/core/host/side-menu.ts';

const KEY = 'songbird.sideMenu';

class SideMenu {
	choice = $state<SideMenuChoice>({ ...SIDE_MENU_DEFAULT });

	/** Reads the choice saved on this device. */
	load() {
		try {
			this.choice = parseSideMenu(localStorage.getItem(KEY));
		} catch {
			// Storage blocked: the whole menu.
		}
	}

	set(next: Partial<SideMenuChoice>) {
		this.choice = { ...this.choice, ...next };
		try {
			localStorage.setItem(KEY, JSON.stringify(this.choice));
		} catch {
			// Kept for this visit only.
		}
	}
}

export const sideMenu = new SideMenu();

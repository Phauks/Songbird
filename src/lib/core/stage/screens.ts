/**
 * Picking the TV for "Open stage on the TV". The browser lists the screens through the Window
 * Management API (getScreenDetails, Chrome and Edge only; MDN "Window Management API",
 * https://developer.mozilla.org/en-US/docs/Web/API/Window_Management_API). These rules only see
 * plain numbers, so they are tested without a browser.
 */
export interface ScreenInfo {
	label: string;
	left: number;
	top: number;
	width: number;
	height: number;
	isInternal: boolean;
	/** The screen the host page is on. */
	current: boolean;
}

/**
 * The screen to suggest for the stage: the largest one the host page is not on, preferring
 * screens that are not built into the computer. -1 when there is no other screen.
 */
export function suggestTv(screens: readonly ScreenInfo[]): number {
	let best = -1;
	for (const [index, screen] of screens.entries()) {
		if (screen.current) continue;
		if (best < 0) {
			best = index;
			continue;
		}
		const other = screens[best];
		if (screen.isInternal !== other.isInternal) {
			if (!screen.isInternal) best = index;
		} else if (screen.width * screen.height > other.width * other.height) best = index;
	}
	return best;
}

/** window.open features that place a popup over the whole of one screen. */
export function windowOn(screen: Pick<ScreenInfo, 'left' | 'top' | 'width' | 'height'>): string {
	return `popup,left=${screen.left},top=${screen.top},width=${screen.width},height=${screen.height}`;
}

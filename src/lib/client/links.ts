/**
 * Opens a web page in the person's browser. In the desktop app that goes through Tauri's opener
 * plugin (src-tauri/capabilities/links.json allows https only), since the app's own window does
 * not open new browser windows by itself (https://v2.tauri.app/plugin/opener/). In a plain
 * browser (a Songbird Box) it opens a new tab.
 */
type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export async function openLink(url: string): Promise<boolean> {
	if (!url.startsWith('https://')) return false;
	const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__;
	if (internals?.invoke) {
		try {
			await internals.invoke('plugin:opener|open_url', { url });
			return true;
		} catch {
			return false;
		}
	}
	// With noopener, window.open always answers null, so there is nothing to check.
	window.open(url, '_blank', 'noopener,noreferrer');
	return true;
}

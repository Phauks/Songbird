/** Opens an https web page in a new tab. Other addresses are refused. */
export async function openLink(url: string): Promise<boolean> {
	if (!url.startsWith('https://')) return false;
	// With noopener, window.open always answers null, so there is nothing to check.
	window.open(url, '_blank', 'noopener,noreferrer');
	return true;
}

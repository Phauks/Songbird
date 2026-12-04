/**
 * Which browser and system the host's device runs, for a report or a diagnostics file. Songbird
 * runs in the browser (Trevor, 2026-12-04: "Yes, browser only"), so this is read from the
 * browser's User-Agent header on the request that asks for the report: the relay sees it, and the
 * screen sends nothing extra.
 *
 * Browsers now freeze parts of the header (User-Agent reduction): Chrome on Android always says
 * "Android 10" and Windows always says "Windows NT 10.0", also on Windows 11
 * (https://www.chromium.org/updates/ua-reduction/). So the system is a family with a version only
 * where the header still carries a real one. Our own rule set; tested against real headers in
 * device-info.test.ts.
 */

export interface DeviceInfo {
	/** "Chrome 131", "Safari 18.1", "Firefox 133", or "Unknown browser". */
	browser: string;
	/** "Windows", "macOS", "Android", "iOS 18.1", "ChromeOS", "Linux", or "Unknown system". */
	os: string;
}

const UNKNOWN: DeviceInfo = { browser: 'Unknown browser', os: 'Unknown system' };

/** Checked in order: browsers that build on Chrome or Safari name themselves first. */
const BROWSERS: [RegExp, string][] = [
	[/\bEdg(?:A|iOS)?\/(\d+)/, 'Edge'],
	[/\bOPR\/(\d+)/, 'Opera'],
	[/\bSamsungBrowser\/(\d+)/, 'Samsung Internet'],
	[/\b(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'],
	[/\bCriOS\/(\d+)/, 'Chrome'],
	[/\bChrome\/(\d+)/, 'Chrome'],
	[/\bVersion\/(\d+(?:\.\d+)?)[^)]*\bSafari\//, 'Safari']
];

/** The browser and system named in a User-Agent header. Never throws. */
export function describeUserAgent(userAgent: string | null | undefined): DeviceInfo {
	const ua = (userAgent ?? '').slice(0, 500);
	if (!ua) return UNKNOWN;
	let browser = UNKNOWN.browser;
	for (const [pattern, name] of BROWSERS) {
		const version = pattern.exec(ua)?.[1];
		if (version) {
			browser = `${name} ${version}`;
			break;
		}
	}
	return { browser, os: systemOf(ua) };
}

function systemOf(ua: string): string {
	const apple = /\b(iPhone|iPad|iPod)\b.*?\bOS (\d+)[_.](\d+)/.exec(ua);
	if (apple) return `${apple[1] === 'iPad' ? 'iPadOS' : 'iOS'} ${apple[2]}.${apple[3]}`;
	if (/\bAndroid\b/.test(ua)) return 'Android';
	if (/\bCrOS\b/.test(ua)) return 'ChromeOS';
	if (/\bWindows\b/.test(ua)) return 'Windows';
	if (/\bMac OS X\b|\bMacintosh\b/.test(ua)) return 'macOS';
	if (/\bLinux\b/.test(ua)) return 'Linux';
	return UNKNOWN.os;
}

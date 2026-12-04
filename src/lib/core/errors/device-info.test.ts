import { describe, expect, it } from 'vitest';
import { describeUserAgent } from './device-info.ts';

// Real User-Agent headers, as each browser sends them in 2026 (reduced where the browser reduces).
const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const SAFARI_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const CHROME_IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';
const FIREFOX_LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';
const EDGE_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const SAMSUNG = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36';
const CHROMEBOOK = 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

describe('describeUserAgent', () => {
	it('names the browser and its main version', () => {
		expect(describeUserAgent(CHROME_WINDOWS)).toEqual({ browser: 'Chrome 131', os: 'Windows' });
		expect(describeUserAgent(SAFARI_MAC)).toEqual({ browser: 'Safari 18.1', os: 'macOS' });
		expect(describeUserAgent(FIREFOX_LINUX)).toEqual({ browser: 'Firefox 133', os: 'Linux' });
		expect(describeUserAgent(CHROMEBOOK)).toEqual({ browser: 'Chrome 131', os: 'ChromeOS' });
	});

	it('names browsers built on Chrome by their own name', () => {
		expect(describeUserAgent(EDGE_WINDOWS).browser).toBe('Edge 131');
		expect(describeUserAgent(SAMSUNG).browser).toBe('Samsung Internet 26');
		expect(describeUserAgent(CHROME_IPAD).browser).toBe('Chrome 131');
	});

	it('gives the Apple system version, but not the frozen Android one', () => {
		expect(describeUserAgent(SAFARI_IPHONE).os).toBe('iOS 18.1');
		expect(describeUserAgent(CHROME_IPAD).os).toBe('iPadOS 17.6');
		expect(describeUserAgent(CHROME_ANDROID)).toEqual({ browser: 'Chrome 131', os: 'Android' });
	});

	it('says unknown for an empty or strange header', () => {
		expect(describeUserAgent(null)).toEqual({ browser: 'Unknown browser', os: 'Unknown system' });
		expect(describeUserAgent('curl/8.5.0')).toEqual({ browser: 'Unknown browser', os: 'Unknown system' });
	});
});

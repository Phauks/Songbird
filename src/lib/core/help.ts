/**
 * In-app help for the problems hosts run into most (Trevor, 2026-12-03). Each page is short:
 * what is going on, then steps in the order most likely to fix it. Problems link here through
 * `ProblemInfo.help` (problems.ts), so a failed song's "What can I do?" opens the right page.
 *
 * Steps that a button can do for the host carry an `action`; the admin screen turns them into
 * buttons. Everything else is words, because it happens outside Songbird.
 */
import type { HelpTopicId } from './problems.ts';

/** Things Songbird can do for the host from a help page. */
export type HelpAction = 'update-downloader' | 'retry-failed' | 'export-diagnostics' | 'test-mics' | 'restart-tunnel' | 'clear-old-songs';

export interface HelpStep {
	text: string;
	action?: HelpAction;
}

export interface HelpTopic {
	id: HelpTopicId;
	title: string;
	/** One or two sentences on what is going on. */
	summary: string;
	steps: HelpStep[];
	/** Where the facts in this page come from, for the docs; not shown on screen. */
	sources?: string[];
}

export const HELP: Record<HelpTopicId, HelpTopic> = {
	youtube: {
		id: 'youtube',
		title: 'A song will not download',
		summary:
			'Songbird gets each song from its official YouTube upload with a tool called yt-dlp. YouTube changes often, and for a while after a change downloads can fail until yt-dlp is updated.',
		steps: [
			{ text: 'Update the downloader. This fixes most failures and takes a few seconds.', action: 'update-downloader' },
			{ text: 'Try the failed songs again.', action: 'retry-failed' },
			{ text: 'If YouTube asks to confirm you are not a bot, turn off any VPN on this computer and wait a few minutes before trying again.' },
			{ text: 'Still failing? Export diagnostics so the cause can be looked at.', action: 'export-diagnostics' }
		],
		sources: [
			'https://github.com/yt-dlp/yt-dlp#update (the standalone release updates itself with -U)',
			'https://github.com/yt-dlp/yt-dlp/wiki/FAQ (bot check; cookies as a last resort)'
		]
	},
	'slow-prep': {
		id: 'slow-prep',
		title: 'Songs take a long time to get ready',
		summary:
			'Before a song can play, Songbird removes the vocals from it on this computer. Without a graphics card that takes a few minutes per song, so Songbird prepares the next songs in the queue while people sing.',
		steps: [
			{ text: 'Queue a few songs early in the night, so the first ones are ready before anyone sings.' },
			{ text: 'Keep the laptop plugged in. On battery, many laptops slow themselves down.' },
			{ text: 'Close other heavy programs, such as games or video editors.' },
			{ text: 'Songs are only prepared once. Favorites and songs sung before start right away.' }
		],
		sources: ['processor/README.md, "Measured": 7 min 28 s for a 4 min 3 s song on a 4-core cloud CPU without a GPU']
	},
	'mic-not-heard': {
		id: 'mic-not-heard',
		title: 'A microphone is not heard',
		summary: 'Songbird listens to each mic to score it. If a mic shows no level, it is usually switched off, on the wrong input, or blocked by a permission.',
		steps: [
			{ text: 'Check the mic is switched on, charged, and plugged in. Wireless receivers need their own power.' },
			{ text: 'Open Microphones and check each mic is on the right input. Sing into it and watch its level move.', action: 'test-mics' },
			{
				text: 'On a Mac, allow Songbird in System Settings, Privacy and Security, Microphone. On Windows, allow it in Settings, Privacy and security, Microphone.'
			},
			{
				text: 'On a phone, tap Allow when the browser asks for the microphone. Browsers only offer the microphone on a secure (https) page, so phones sing through the join-from-anywhere link.'
			}
		],
		sources: [
			'https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia (secure contexts only)',
			'https://support.apple.com/guide/mac-help/control-access-to-the-microphone-on-mac-mchla1b1e1fe/mac',
			'https://support.microsoft.com/en-us/windows/turn-on-app-permissions-for-your-microphone-in-windows-94991183-f69d-b4cf-4679-c98ca45f577a'
		]
	},
	'guests-cant-join': {
		id: 'guests-cant-join',
		title: 'Guests cannot join',
		summary: 'Phones join by opening the address in the QR code. On the home Wi-Fi that address only works if the phone and this computer are on the same network and nothing blocks it.',
		steps: [
			{ text: 'Check the phone is on the same Wi-Fi as this computer, not on mobile data. Guest Wi-Fi networks often keep devices apart, so use the main network.' },
			{ text: 'If this computer asked whether to allow Songbird on the network, allow it for private networks.' },
			{ text: 'Turn on "Let guests join from anywhere". That link works on mobile data too.', action: 'restart-tunnel' },
			{ text: 'Scan the QR code again: the address can change after Songbird restarts.' }
		],
		sources: [
			'https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/ (Quick Tunnel addresses change each start)',
			'Client isolation on guest Wi-Fi: our own understanding of common routers, not checked per model'
		]
	},
	'fixed-address': {
		id: 'fixed-address',
		title: 'Let phones keep Songbird on their home screen',
		summary:
			"Guests can add Songbird to their phone's home screen only from an https address that stays the same. The Quick Tunnel's address changes every time it starts, so this needs a Cloudflare Tunnel on your own domain.",
		steps: [
			{ text: 'Get a domain and add it to a free Cloudflare account. Cloudflare Registrar sells domains at cost.' },
			{ text: 'In the Cloudflare dashboard, create a tunnel, then give it a public hostname such as sing.yourdomain.com that points to http://localhost:8080.' },
			{ text: 'Copy the tunnel token. In Songbird\'s data folder, make a file named remote-access.json holding the hostname and the token, then restart Songbird.' },
			{ text: 'From then on Songbird opens that address each time it starts, the QR code shows it, and phones that open it are offered the home screen icon.' },
			{ text: 'Keep port 8080 free. If another program has it, Songbird uses another port and the tunnel cannot reach it.' }
		],
		sources: [
			'https://developers.cloudflare.com/tunnel/get-started/ (a named tunnel needs a Cloudflare account and a domain on Cloudflare)',
			'https://www.cloudflare.com/products/registrar/ (domains at cost)',
			'https://web.dev/articles/install-criteria (installing needs https)',
			'box/remote-access.ts tunnelSettings (remote-access.json) and box/server.ts serve (port fallback): our own code'
		]
	},
	'crash-recovery': {
		id: 'crash-recovery',
		title: 'Songbird closed or restarted',
		summary:
			'Songbird saves the room after every change: the queue, who sings, mics and settings. If it closes unexpectedly, it opens where you left off, with the song that was playing paused at its start.',
		steps: [
			{ text: 'Press play on the song when everyone is ready, or skip it.' },
			{ text: 'Phones reconnect by themselves. If one does not, reload its page or scan the QR code again.' },
			{ text: 'If it keeps happening, export diagnostics. It stays on this computer until you choose to share it.', action: 'export-diagnostics' }
		]
	},
	'disk-space': {
		id: 'disk-space',
		title: 'Out of space',
		summary: 'Each prepared song keeps its separated parts, about 340 MB for a four-minute song today. Songs with music videos take more.',
		steps: [
			{ text: 'Clear songs nobody has sung for a while. Favorites are kept.', action: 'clear-old-songs' },
			{ text: 'Free space on the drive, then try the failed songs again.', action: 'retry-failed' }
		],
		sources: [
			'Our own arithmetic: the processor writes four 32-bit float stereo WAV stems at 44.1 kHz (processor/src/audio.rs write_wav), so 240 s x 44100 x 2 channels x 4 bytes x 4 stems = about 340 MB'
		]
	}
};

export function helpTopic(id: HelpTopicId): HelpTopic {
	return HELP[id];
}

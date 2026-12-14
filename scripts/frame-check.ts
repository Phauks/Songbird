/**
 * `bun run frames`: plays the demo song on the Soundstage in headless Chromium with the CPU slowed
 * down, and fails when the page drops more frames than the limits below (docs/motion.md, "Checking
 * frames"). It starts the relay with `wrangler dev` on the built pages, so run `bun run build` first.
 *
 * The CPU is slowed with Chrome's own throttling (`Emulation.setCPUThrottlingRate`,
 * https://chromedevtools.github.io/devtools-protocol/tot/Emulation/#method-setCPUThrottlingRate) and
 * frames are counted from a Chrome trace (scripts/frame-report.ts).
 *
 * Settings, all optional: FRAMES_SLOW (how many times slower, default 4), FRAMES_SECONDS (default 20),
 * FRAMES_BASE (a relay already running, e.g. http://localhost:8787), CHROMIUM_PATH (a Chromium to use),
 * FRAMES_TRACE (a file to keep the trace in).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { GLIDE_MS } from '../src/lib/core/stage/glide';
import { droppedPerSecond, frameReport, type FrameCounts, type TraceEvent } from './frame-report';

/**
 * Most dropped frames a second allowed. Own measurements, headless Chromium drawing in software at
 * 4x slower, 30 seconds, three runs (2026-12-13): 0 during the glide and 0.3 to 0.6 a second
 * otherwise. At 12x slower it read 1.7 and 15.8, and failed. The limits leave room for a slower
 * test machine.
 */
const LIMITS = { glide: 1, other: 4 };

const slow = Number(process.env.FRAMES_SLOW ?? 4);
const seconds = Number(process.env.FRAMES_SECONDS ?? 30);
const port = 8787;

async function waitFor(url: string, ms: number): Promise<void> {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		try {
			if ((await fetch(url)).ok) return;
		} catch {
			// not up yet
		}
		await new Promise((done) => setTimeout(done, 500));
	}
	throw new Error(`The relay did not start at ${url}`);
}

async function startRelay(): Promise<{ base: string; relay?: ChildProcess }> {
	if (process.env.FRAMES_BASE) return { base: process.env.FRAMES_BASE };
	const relay = spawn('bunx', ['wrangler', 'dev', '--port', String(port)], {
		cwd: new URL('../relay/', import.meta.url).pathname,
		stdio: ['ignore', 'ignore', 'inherit'],
		detached: true
	});
	const base = `http://localhost:${port}`;
	const exited = new Promise<never>((_, fail) =>
		relay.once('exit', (code) => fail(new Error(`wrangler dev stopped (exit ${code}); is port ${port} in use?`)))
	);
	await Promise.race([waitFor(base + '/', 90_000), exited]);
	return { base, relay };
}

function row(name: string, counts: FrameCounts): string {
	const per = droppedPerSecond(counts).toFixed(1);
	return `${name.padEnd(8)} ${counts.seconds.toFixed(1).padStart(6)} s  shown ${counts.shown}  late ${counts.late}  dropped ${counts.dropped} (${per} a second)`;
}

async function main(): Promise<number> {
	const { base, relay } = await startRelay();
	const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
	try {
		const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
		const host = await context.newPage();
		await host.goto(base + '/');
		await host.getByRole('button', { name: 'Start a new room' }).click();
		await host.waitForFunction(() => localStorage.getItem('songbird:key'), undefined, { timeout: 30_000 });
		// The room opens its socket after the key is saved.
		await host.waitForTimeout(2500);
		await host.evaluate(async () => {
			const key = localStorage.getItem('songbird:key') ?? '';
			const socket = new WebSocket(`ws://${location.host}/api/socket?v=2&role=admin&key=${encodeURIComponent(key)}`);
			await new Promise((done) => (socket.onopen = done));
			const song = { id: 'demo-01', title: 'Neon Harbor', artist: 'The Midnight Ferries', duration: 214, colors: ['#ff4f9a', '#5b2bff'] };
			socket.send(JSON.stringify({ type: 'enqueue', song, singer: 'Ana' }));
			await new Promise((done) => setTimeout(done, 300));
			socket.send(JSON.stringify({ type: 'next' }));
			await new Promise((done) => setTimeout(done, 300));
		});

		const stage = await context.newPage();
		// Marks each glide of the lyric lines, which start a Web Animation on every `.row`.
		await stage.addInitScript(() => {
			const animate = Element.prototype.animate;
			let last = -Infinity;
			Element.prototype.animate = function (this: Element, ...args: Parameters<Element['animate']>) {
				if (this.classList.contains('row') && performance.now() - last > 50) {
					last = performance.now();
					performance.mark('glide');
				}
				return animate.apply(this, args);
			};
		});
		const cdp = await context.newCDPSession(stage);
		if (slow > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
		await stage.goto(base + '/stage');
		await stage.waitForSelector('.lyrics .row .word', { timeout: 60_000 });
		await stage.waitForTimeout(3000);

		const events: TraceEvent[] = [];
		cdp.on('Tracing.dataCollected', ({ value }) => events.push(...(value as TraceEvent[])));
		const complete = new Promise((done) => cdp.once('Tracing.tracingComplete', done));
		await cdp.send('Tracing.start', {
			categories: 'benchmark,blink.user_timing,cc,viz,disabled-by-default-devtools.timeline.frame',
			transferMode: 'ReportEvents'
		});
		await stage.waitForTimeout(seconds * 1000);
		await cdp.send('Tracing.end');
		await complete;
		if (process.env.FRAMES_TRACE) writeFileSync(process.env.FRAMES_TRACE, JSON.stringify({ traceEvents: events }));

		const report = frameReport(events, GLIDE_MS);
		console.log(`Soundstage frames, CPU ${slow}x slower, ${report.glides} glides`);
		console.log(row('Glide', report.glide));
		console.log(row('Other', report.other));
		const failures = (['glide', 'other'] as const).filter((part) => droppedPerSecond(report[part]) > LIMITS[part]);
		if (report.glides === 0) failures.push('glide');
		for (const part of failures) {
			console.error(
				report.glides === 0 && part === 'glide'
					? 'No glide was seen: the lyric lines never moved up.'
					: `Too many dropped frames (${part}): more than ${LIMITS[part]} a second.`
			);
		}
		return failures.length ? 1 : 0;
	} finally {
		await browser.close();
		if (relay?.pid && relay.exitCode === null) process.kill(-relay.pid);
	}
}

process.exit(await main());

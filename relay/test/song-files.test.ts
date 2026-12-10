import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { byteRange, PART, SongFiles, storedPathFor } from '../src/song-files.ts';
import { MachineLink, WorkerError } from '../src/machine-link.ts';

const SHA = 'a'.repeat(64);

function stream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
	return new ReadableStream({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(chunk);
			controller.close();
		}
	});
}

/** Runs with a fresh room object's SQLite storage. */
async function withFiles<T>(run: (files: SongFiles) => Promise<T>): Promise<T> {
	const stub = env.ROOMS.get(env.ROOMS.newUniqueId());
	return runInDurableObject(stub, (_instance, state) => run(new SongFiles(state.storage.sql)));
}

describe("tonight's song files", () => {
	it('only keeps and serves song file paths', () => {
		expect(storedPathFor(`/api/stems/${SHA}/htdemucs/vocals.opus`)).toBe(`stems/${SHA}/htdemucs/vocals.opus`);
		expect(storedPathFor('/api/downloads/dQw4w9WgXcQ.video.mp4')).toBe('downloads/dQw4w9WgXcQ.video.mp4');
		expect(storedPathFor('/api/downloads/dQw4w9WgXcQ.m4a.loudness.json')).toBe('downloads/dQw4w9WgXcQ.m4a.loudness.json');
		expect(storedPathFor(`/api/stems/${SHA}/htdemucs/../x.opus`)).toBeNull();
		expect(storedPathFor('/api/stems/short/htdemucs/vocals.opus')).toBeNull();
		expect(storedPathFor('/api/downloads/x.exe')).toBeNull();
	});

	it('changes its revision whenever a file is kept or removed, and with a new store', async () => {
		await withFiles(async (files) => {
			const path = `stems/${SHA}/htdemucs/lyrics.json`;
			const start = files.revision;
			await files.save(path, new Response('{}').body!);
			const kept = files.revision;
			expect(kept).toBeGreaterThan(start);
			expect(files.text(path)).toBe('{}');
			expect(files.revision).toBe(kept);
			files.remove(path);
			const removed = files.revision;
			expect(removed).toBeGreaterThan(kept);
			files.removeUnder(`stems/${SHA}/`);
			expect(files.revision).toBeGreaterThan(removed);
		});
		const before = await withFiles(async (files) => files.revision);
		expect(await withFiles(async (files) => files.revision)).toBeGreaterThan(before);
	});

	it('reads byte ranges as RFC 9110 does', () => {
		expect(byteRange(null, 100)).toBe('whole');
		expect(byteRange('bytes=10-', 100)).toEqual({ first: 10, last: 99 });
		expect(byteRange('bytes=10-19', 100)).toEqual({ first: 10, last: 19 });
		expect(byteRange('bytes=-5', 100)).toEqual({ first: 95, last: 99 });
		expect(byteRange('bytes=90-500', 100)).toEqual({ first: 90, last: 99 });
		expect(byteRange('bytes=100-', 100)).toBe('unsatisfiable');
		expect(byteRange('bytes=1-2,4-5', 100)).toBe('whole');
	});

	it('keeps a file across several rows and serves it whole or in part', async () => {
		const size = PART * 2 + 1234;
		const bytes = new Uint8Array(size).map((_, i) => i % 251);
		const path = 'downloads/dQw4w9WgXcQ.video.mp4';
		const [whole, part, tail, missing, text] = await withFiles(async (files) => {
			// Chunks that do not line up with the stored rows.
			await files.save(path, stream([bytes.subarray(0, 700_000), bytes.subarray(700_000, PART + 5), bytes.subarray(PART + 5)]), size);
			const whole = files.serve(path, new Request('https://relay.test/'));
			const part = files.serve(path, new Request('https://relay.test/', { headers: { range: `bytes=${PART - 2}-${PART + 2}` } }));
			const tail = files.serve(path, new Request('https://relay.test/', { headers: { range: 'bytes=-3' } }));
			const missing = files.serve('downloads/AAAAAAAAAAA.m4a', new Request('https://relay.test/'));
			await files.save(`stems/${SHA}/htdemucs/loudness.json`, stream([new TextEncoder().encode('{"lufs": -14}')]));
			const text = files.text(`stems/${SHA}/htdemucs/loudness.json`);
			return [
				{ status: whole.status, type: whole.headers.get('content-type'), body: new Uint8Array(await whole.arrayBuffer()) },
				{ status: part.status, range: part.headers.get('content-range'), body: [...new Uint8Array(await part.arrayBuffer())] },
				{ status: tail.status, body: [...new Uint8Array(await tail.arrayBuffer())] },
				missing.status,
				text
			] as const;
		});
		expect(whole.status).toBe(200);
		expect(whole.type).toBe('video/mp4');
		expect(whole.body.length).toBe(size);
		expect(whole.body.every((b, i) => b === bytes[i])).toBe(true);
		expect(part.status).toBe(206);
		expect(part.range).toBe(`bytes ${PART - 2}-${PART + 2}/${size}`);
		expect(part.body).toEqual([...bytes.subarray(PART - 2, PART + 3)]);
		expect(tail.body).toEqual([...bytes.subarray(size - 3)]);
		expect(missing).toBe(404);
		expect(text).toBe('{"lufs": -14}');
	});

	it('keeps nothing of a file that came short', async () => {
		const path = `stems/${SHA}/htdemucs/vocals.opus`;
		const kept = await withFiles(async (files) => {
			await expect(files.save(path, stream([new Uint8Array(10)]), 20)).rejects.toThrow(/came short/);
			return files.has(path);
		});
		expect(kept).toBe(false);
	});
});

describe("a machine's end of its socket", () => {
	function link() {
		const sent: { id: number; method: string; path: string; body?: string }[] = [];
		let open = true;
		const machine = new MachineLink(() => (open ? { send: (text: string) => void sent.push(JSON.parse(text)) } : null));
		const frame = (id: number, bytes: number[]) => {
			const buffer = new ArrayBuffer(4 + bytes.length);
			new DataView(buffer).setUint32(0, id);
			new Uint8Array(buffer, 4).set(bytes);
			return buffer;
		};
		return { machine, sent, frame, close: () => (open = false) };
	}

	it('sends requests down the socket and reads their answers', async () => {
		const t = link();
		const board = t.machine.jobs(3, 10);
		expect(t.sent[0]).toMatchObject({ method: 'GET', path: '/jobs?after=3&wait=10' });
		const id = t.sent[0].id;
		t.machine.received(JSON.stringify({ id, status: 200, headers: { 'content-type': 'application/json' } }));
		const text = new TextEncoder().encode('{"version":4,"jobs":[]}');
		t.machine.received(t.frame(id, [...text.subarray(0, 5)]));
		t.machine.received(t.frame(id, [...text.subarray(5)]));
		t.machine.received(JSON.stringify({ id, end: true }));
		expect(await board).toEqual({ version: 4, jobs: [] });

		const submitted = t.machine.submit({ id: 'sabc', youtube: 'dQw4w9WgXcQ' });
		expect(JSON.parse(t.sent[1].body!)).toEqual({ id: 'sabc', youtube: 'dQw4w9WgXcQ' });
		t.machine.received(JSON.stringify({ id: t.sent[1].id, status: 409, headers: {} }));
		t.machine.received(t.frame(t.sent[1].id, [...new TextEncoder().encode('{"error":"full"}')]));
		t.machine.received(JSON.stringify({ id: t.sent[1].id, end: true }));
		await expect(submitted).rejects.toMatchObject({ status: 409 });
	});

	it('fails what is open when the machine goes, and refuses while it is gone', async () => {
		const t = link();
		const health = t.machine.health();
		t.machine.closed();
		await expect(health).rejects.toBeInstanceOf(WorkerError);
		t.close();
		expect(t.machine.connected).toBe(false);
		await expect(t.machine.health()).rejects.toMatchObject({ status: null });
	});

	it('fails a file the worker gave up on partway', async () => {
		const t = link();
		const file = t.machine.file('sabc', 'vocals.opus');
		const id = t.sent[0].id;
		t.machine.received(JSON.stringify({ id, status: 200, headers: { 'content-length': '10' } }));
		const answer = await file;
		t.machine.received(t.frame(id, [1, 2, 3]));
		t.machine.received(JSON.stringify({ id, error: 'disk gone' }));
		await expect(new Response(answer.body).arrayBuffer()).rejects.toThrow(/disk gone/);
	});
});

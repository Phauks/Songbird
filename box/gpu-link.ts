/**
 * The locked link to a rented GPU worker, from the room server's side.
 *
 * Each machine gets its own key set: a one-off certificate authority signs the worker's
 * certificate and this computer's, and its private key is thrown away at once, so nothing else
 * can ever be signed for that link. The worker lets in only clients signed by it, and this
 * computer trusts only it (mutual TLS; the worker's side is processor/src/remote.rs). The keys
 * are ECDSA P-256 with SHA-256, made with the built-in WebCrypto API, and the certificates are
 * written here in DER (RFC 5280), so no extra package or program is needed.
 *
 * The worker's whole-song API (processor/src/jobs.rs, docs/rented-gpu.md):
 *   GET /health · GET /jobs?after=V&wait=S · POST /jobs · GET /jobs/{id}/files/{name}
 *   DELETE /jobs/{id} · POST /search
 */
import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { request } from 'node:https';
import type { IncomingMessage } from 'node:http';
import type { JobSpec, WorkerBoard } from '../src/lib/core/prep/gpu-jobs.ts';

/** The name in the worker's certificate (processor/src/remote.rs SERVER_NAME). */
export const SERVER_NAME = 'songbird-gpu';
/** How long a link's certificates are valid; longer than any machine's hard stop. */
const VALID_DAYS = 3;

/** Keys for one machine: `serverCert` and `serverKey` go to the machine, the rest stays here. */
export interface LinkKeys {
	ca: string;
	serverCert: string;
	serverKey: string;
	clientCert: string;
	clientKey: string;
}

// ---------------------------------------------------------------------------------------------
// DER, just the parts a certificate needs.

function length(n: number): number[] {
	if (n < 0x80) return [n];
	const bytes: number[] = [];
	for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
	return [0x80 | bytes.length, ...bytes];
}

function tlv(tag: number, ...parts: (Uint8Array | number[])[]): Uint8Array<ArrayBuffer> {
	const body = concat(...parts);
	return concat([tag], length(body.length), body);
}

function concat(...parts: (Uint8Array | number[])[]): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

const seq = (...parts: Uint8Array[]) => tlv(0x30, ...parts);
const set = (...parts: Uint8Array[]) => tlv(0x31, ...parts);
const octets = (body: Uint8Array) => tlv(0x04, body);
const bits = (body: Uint8Array, unused = 0) => tlv(0x03, [unused], body);
const bool = (v: boolean) => tlv(0x01, [v ? 0xff : 0]);
const utf8 = (s: string) => tlv(0x0c, new TextEncoder().encode(s));

/** A non-negative INTEGER from big-endian bytes. */
function integer(bytes: Uint8Array | number[]): Uint8Array {
	let b = Array.from(bytes);
	while (b.length > 1 && b[0] === 0 && b[1] < 0x80) b = b.slice(1);
	if (b[0] >= 0x80) b = [0, ...b];
	return tlv(0x02, b);
}

function oid(dotted: string): Uint8Array {
	const [a, b, ...rest] = dotted.split('.').map(Number);
	const out = [40 * a + b];
	for (const n of rest) {
		const chunk: number[] = [n & 0x7f];
		for (let v = n >>> 7; v > 0; v >>>= 7) chunk.unshift(0x80 | (v & 0x7f));
		out.push(...chunk);
	}
	return tlv(0x06, out);
}

function utcTime(date: Date): Uint8Array {
	const two = (n: number) => String(n).padStart(2, '0');
	const s = `${two(date.getUTCFullYear() % 100)}${two(date.getUTCMonth() + 1)}${two(date.getUTCDate())}${two(date.getUTCHours())}${two(date.getUTCMinutes())}${two(date.getUTCSeconds())}Z`;
	return tlv(0x17, new TextEncoder().encode(s));
}

const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));
const name = (cn: string) => seq(set(seq(oid('2.5.4.3'), utf8(cn))));
const extension = (id: string, critical: boolean, value: Uint8Array) =>
	critical ? seq(oid(id), bool(true), octets(value)) : seq(oid(id), octets(value));

/** WebCrypto's raw r||s signature as the DER SEQUENCE a certificate holds. */
function derSignature(raw: Uint8Array): Uint8Array {
	const half = raw.length / 2;
	return seq(integer(raw.slice(0, half)), integer(raw.slice(half)));
}

function pem(label: string, der: Uint8Array): string {
	const b64 = Buffer.from(der).toString('base64');
	return `-----BEGIN ${label}-----\n${b64.match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----\n`;
}

const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const;

interface CertSpec {
	subject: string;
	issuer: string;
	publicKey: CryptoKey;
	signer: CryptoKey;
	extensions: Uint8Array[];
	now: Date;
}

async function certificate(spec: CertSpec): Promise<Uint8Array> {
	const serial = crypto.getRandomValues(new Uint8Array(16));
	serial[0] &= 0x7f;
	const spki = new Uint8Array(await crypto.subtle.exportKey('spki', spec.publicKey));
	const tbs = seq(
		tlv(0xa0, integer([2])),
		integer(serial),
		ECDSA_SHA256,
		name(spec.issuer),
		seq(utcTime(new Date(spec.now.getTime() - 3_600_000)), utcTime(new Date(spec.now.getTime() + VALID_DAYS * 86_400_000))),
		name(spec.subject),
		spki,
		tlv(0xa3, seq(...spec.extensions))
	);
	const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, spec.signer, tbs));
	return seq(tbs, ECDSA_SHA256, bits(derSignature(raw)));
}

const generate = () => crypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify']);
const privatePem = async (key: CryptoKey) => pem('PRIVATE KEY', new Uint8Array(await crypto.subtle.exportKey('pkcs8', key)));

/** A fresh key set for one machine. The authority's private key is never stored or returned. */
export async function makeLinkKeys(now = new Date()): Promise<LinkKeys> {
	const ca = await generate();
	const server = await generate();
	const client = await generate();
	const caName = 'Songbird GPU link';
	const caCert = await certificate({
		subject: caName,
		issuer: caName,
		publicKey: ca.publicKey,
		signer: ca.privateKey,
		now,
		extensions: [
			// CA, allowed to sign leaf certificates only (path length 0).
			extension('2.5.29.19', true, seq(bool(true), integer([0]))),
			// keyCertSign (bit 5).
			extension('2.5.29.15', true, bits(new Uint8Array([0x04]), 2))
		]
	});
	const leaf = (usage: string, extra: Uint8Array[]) => [
		extension('2.5.29.19', true, seq()),
		// digitalSignature (bit 0).
		extension('2.5.29.15', true, bits(new Uint8Array([0x80]), 7)),
		extension('2.5.29.37', false, seq(oid(usage))),
		...extra
	];
	const serverCert = await certificate({
		subject: SERVER_NAME,
		issuer: caName,
		publicKey: server.publicKey,
		signer: ca.privateKey,
		now,
		// serverAuth, and the name the room server checks (dNSName, [2] IA5String).
		extensions: leaf('1.3.6.1.5.5.7.3.1', [extension('2.5.29.17', false, seq(tlv(0x82, new TextEncoder().encode(SERVER_NAME))))])
	});
	const clientCert = await certificate({
		subject: 'Songbird',
		issuer: caName,
		publicKey: client.publicKey,
		signer: ca.privateKey,
		now,
		extensions: leaf('1.3.6.1.5.5.7.3.2', [])
	});
	return {
		ca: pem('CERTIFICATE', caCert),
		serverCert: pem('CERTIFICATE', serverCert),
		serverKey: await privatePem(server.privateKey),
		clientCert: pem('CERTIFICATE', clientCert),
		clientKey: await privatePem(client.privateKey)
	};
}

// ---------------------------------------------------------------------------------------------
// Talking to the worker.

/** This computer's end of one link. */
export interface LinkEnd {
	/** host:port of the machine. */
	address: string;
	ca: string;
	clientCert: string;
	clientKey: string;
}

export class WorkerError extends Error {
	constructor(
		message: string,
		readonly status: number | null
	) {
		super(message);
	}
}

/** A worker's whole-song API over the locked link. */
export class WorkerClient {
	constructor(readonly link: LinkEnd) {}

	#open(method: string, path: string, body: string | null, headers: Record<string, string>, timeoutMs: number): Promise<IncomingMessage> {
		const colon = this.link.address.lastIndexOf(':');
		const host = this.link.address.slice(0, colon).replace(/^\[|\]$/g, '');
		const port = Number(this.link.address.slice(colon + 1));
		return new Promise((resolve, reject) => {
			const req = request(
				{
					host,
					port,
					method,
					path,
					ca: this.link.ca,
					cert: this.link.clientCert,
					key: this.link.clientKey,
					servername: SERVER_NAME,
					// Only the link's authority, and the name in the worker's certificate.
					checkServerIdentity: (_host, cert) => (cert.subjectaltname?.includes(`DNS:${SERVER_NAME}`) ? undefined : new Error('not the Songbird worker')),
					headers: { Host: SERVER_NAME, ...headers, ...(body !== null ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) } : {}) },
					timeout: timeoutMs,
					agent: false
				},
				resolve
			);
			req.on('timeout', () => req.destroy(new Error(`the worker did not answer ${method} ${path} in ${Math.round(timeoutMs / 1000)} s`)));
			req.on('error', reject);
			req.end(body ?? undefined);
		});
	}

	async #json<T>(method: string, path: string, body: unknown = null, timeoutMs = 20_000): Promise<T> {
		const res = await this.#open(method, path, body === null ? null : JSON.stringify(body), {}, timeoutMs);
		const chunks: Buffer[] = [];
		for await (const chunk of res) chunks.push(chunk as Buffer);
		const text = Buffer.concat(chunks).toString('utf8');
		let parsed: unknown;
		try {
			parsed = JSON.parse(text);
		} catch {
			throw new WorkerError(`the worker answered ${res.statusCode} with something that is not JSON`, res.statusCode ?? null);
		}
		if (!res.statusCode || res.statusCode >= 300) {
			const why = (parsed as { error?: string })?.error ?? `status ${res.statusCode}`;
			throw new WorkerError(`${method} ${path}: ${why}`, res.statusCode ?? null);
		}
		return parsed as T;
	}

	health(): Promise<unknown> {
		return this.#json('GET', '/health');
	}

	/** Every job; with `after`, waits up to `waitSeconds` for the board to move past that version. */
	jobs(after?: number, waitSeconds = 25): Promise<WorkerBoard> {
		const query = after === undefined ? '' : `?after=${after}&wait=${waitSeconds}`;
		return this.#json('GET', `/jobs${query}`, null, (waitSeconds + 15) * 1000);
	}

	submit(spec: JobSpec): Promise<{ id: string; reordered?: boolean }> {
		return this.#json('POST', '/jobs', spec);
	}

	remove(id: string): Promise<unknown> {
		return this.#json('DELETE', `/jobs/${encodeURIComponent(id)}`);
	}

	search(title: string, artist: string, video = false): Promise<{ found: unknown[] }> {
		return this.#json('POST', '/search', { title, artist, video }, 60_000);
	}

	/** Save one of a job's files to `out` (written beside it first, then renamed). */
	async download(id: string, name: string, out: string, timeoutMs = 120_000): Promise<number> {
		const res = await this.#open('GET', `/jobs/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`, null, {}, timeoutMs);
		if (res.statusCode !== 200) {
			res.resume();
			throw new WorkerError(`file ${name} of ${id}: status ${res.statusCode}`, res.statusCode ?? null);
		}
		const part = `${out}.part`;
		let size = 0;
		try {
			await new Promise<void>((resolve, reject) => {
				const file = createWriteStream(part);
				res.on('data', (chunk: Buffer) => (size += chunk.length));
				res.on('error', reject);
				file.on('error', reject);
				file.on('finish', resolve);
				res.pipe(file);
			});
			const expected = Number(res.headers['content-length']);
			if (Number.isFinite(expected) && expected !== size) throw new Error(`file ${name} of ${id} came short: ${size} of ${expected} bytes`);
			await rename(part, out);
		} catch (error) {
			await rm(part, { force: true });
			throw error;
		}
		return size;
	}
}

/**
 * Sealing a rented GPU API key before it is stored (Trevor, 2026-12-11: "well lets build those!",
 * after the proposal to add our own layer on top of Cloudflare's encryption at rest). Cloudflare
 * already encrypts Durable Object storage at rest with AES-256
 * (https://developers.cloudflare.com/durable-objects/reference/data-security/); this layer means a
 * copy of the stored data alone does not give the key: the relay also needs a Worker secret that
 * lives outside the storage (https://developers.cloudflare.com/workers/configuration/secrets/).
 *
 * AES-256-GCM with a fresh 12-byte IV for every seal (NIST SP 800-38D, section 8.2), the AES key
 * derived from the secret with HKDF-SHA-256 (RFC 5869), both from Web Crypto
 * (https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto). A sealed key is
 * `sealed:v1:<iv>.<ciphertext>`, both base64url.
 */

const PREFIX = 'sealed:v1:';
/** Says what the derived key is for, so the same secret could never open something else. */
const INFO = new TextEncoder().encode('songbird gpu key v1');

export interface KeySeal {
	seal(text: string): Promise<string>;
	/** The key in the clear, or null when it was sealed with another secret or is damaged. */
	open(sealed: string): Promise<string | null>;
}

/** Whether a stored key is sealed, or still in the clear. */
export function isSealed(text: string): boolean {
	return text.startsWith(PREFIX);
}

/**
 * The shortest secret the seal takes: 32 characters, which is 128 bits as hexadecimal. HKDF does
 * not make a short secret stronger, and a short one could be guessed by trying them all
 * (RFC 5869, section 4; our own threshold).
 */
export const MIN_SECRET_LENGTH = 32;

/** A seal from the Worker secret, or null when the secret is not set or too short to use. */
export async function keySeal(secret: string | undefined): Promise<KeySeal | null> {
	if (!secret || secret.trim().length < MIN_SECRET_LENGTH) return null;
	const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'HKDF', false, ['deriveKey']);
	const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: INFO }, base, { name: 'AES-GCM', length: 256 }, false, [
		'encrypt',
		'decrypt'
	]);
	return {
		async seal(text) {
			const iv = crypto.getRandomValues(new Uint8Array(12));
			const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
			return `${PREFIX}${toBase64Url(iv)}.${toBase64Url(sealed)}`;
		},
		async open(text) {
			if (!isSealed(text)) return null;
			const [iv, body] = text.slice(PREFIX.length).split('.');
			try {
				const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64Url(iv ?? '') }, key, fromBase64Url(body ?? ''));
				return new TextDecoder().decode(plain);
			} catch {
				return null;
			}
		}
	};
}

function toBase64Url(bytes: Uint8Array): string {
	let text = '';
	for (const byte of bytes) text += String.fromCharCode(byte);
	return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
	const plain = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
	const bytes = new Uint8Array(plain.length);
	for (let i = 0; i < plain.length; i++) bytes[i] = plain.charCodeAt(i);
	return bytes;
}

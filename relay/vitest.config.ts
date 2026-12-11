import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [
		cloudflareTest({
			wrangler: { configPath: './wrangler.jsonc' },
			miniflare: {
				// Tests never reach the network. Without this, a room in a test asked MusicBrainz,
				// Deezer and Vast.ai for real (song facts, search, the account check), so a run
				// depended on those services and logged an error where there is no network. Each
				// caller treats 503 as the service being down, which the rules already handle.
				outboundService: () => new Response('No network in tests', { status: 503 }),
				// The Worker secret that seals rented GPU keys (src/gpu-key-seal.ts), so the tests keep keys as the live relay does.
				bindings: { GPU_KEY_SECRET: 'test secret of 32 or more characters, used nowhere else' }
			}
		})
	]
});

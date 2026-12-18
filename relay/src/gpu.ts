/**
 * The host's rented GPU account, through the relay (plan step 4,
 * https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r). Vast.ai's API does not answer web pages
 * (it sends no Access-Control-Allow-Origin, measured 2026-12-04), so the host page asks the relay
 * and the relay asks Vast.ai. The key, the settings and the account check live in the host's own
 * object (src/host.ts), so they last from night to night and a room can use the key even when
 * the host page is closed. The key is never sent back to a page, only whether one is kept.
 *
 * The Rented GPU card's routes:
 *
 *   GET    /api/gpu            status: settings, whether a key is kept, the account, the machine
 *   POST   /api/gpu/settings   change settings (parseRentedGpuSettings)
 *   POST   /api/gpu/key        {key}: sign in; kept only if the provider takes it
 *   DELETE /api/gpu/key        sign out; with ?delete=1 also delete the key at the provider
 *   GET    /api/gpu/offers     a few machines for rent now within the limits, best first
 *   GET    /api/gpu/cards      the lowest price an hour of each listed card now, for the card list
 *
 * Renting and stopping machines is the night's room's work (src/machines.ts): it asks for the
 * key and settings with `forRoom`, adds what its machines are doing to the status, and answers
 * `/api/gpu/start`, `/api/gpu/retry`, `/api/gpu/replace` {machine} (one machine let go and
 * replaced) and `/api/gpu/stop` itself. What the room learns about fast and failing
 * machines (gpu-history.ts) is kept here too, so it lasts from night to night.
 */
import type { GpuAccount, GpuOffer, GpuRental } from '../../src/lib/core/ports.ts';
import {
	ACCOUNT_CHECK_MS,
	ACCOUNT_FRESH_MS,
	cardPriceSearches,
	DEFAULT_RENTED_GPU_SETTINGS,
	lowestByCard,
	keyLooksRight,
	offerSearches,
	parseRentedGpuSettings,
	preferences,
	rankOffers,
	signInFailure,
	type GpuProblem,
	type RentedGpuSettings,
	type RentedGpuStatus,
	type SignInResult
} from '../../src/lib/core/prep/rented-gpu.ts';
import { emptyHistory, parseGpuHistory, type GpuHistory } from '../../src/lib/core/prep/gpu-history.ts';
import { gpuProviders, type GpuProvider } from './gpu-providers.ts';
import type { HostGpu } from './machines.ts';

/** What the host's object keeps for the rented GPU. */
export interface GpuStored {
	settings: RentedGpuSettings;
	/** The provider's API key, by provider id. */
	keys: Record<string, string>;
	account?: GpuAccount & { checkedAt: number };
	problem?: { code: GpuProblem; detail?: string; at: number };
}

/** Where the host's object keeps it; tests pass a map. */
export interface GpuStorage {
	get<T>(key: string): Promise<T | undefined>;
	put<T>(key: string, value: T): Promise<void>;
}

const STORE_KEY = 'gpu';
const HISTORY_KEY = 'gpuHistory';
/** How long today's card prices are shown before they are looked up again. */
const CARD_PRICES_KEEP_MS = 15 * 60_000;
/**
 * The last card prices, kept in the Worker's memory: a desk is made per request, and prices are
 * the same for every account (they are the market's), so one copy serves all.
 */
let cardCache: { asked: string; at: number; prices: Record<string, number> } | null = null;

export class GpuAccountDesk {
	constructor(
		private readonly storage: GpuStorage,
		private readonly providers: readonly GpuProvider[] = gpuProviders,
		private readonly now: () => number = Date.now
	) {}

	async handle(request: Request): Promise<Response> {
		const url = new URL(request.url);
		switch (`${request.method} ${url.pathname}`) {
			case 'GET /api/gpu':
				// `?fresh=1`: the host opened the GPU details or came back to the screen, maybe after adding credit.
				return Response.json(await this.status(url.searchParams.get('fresh') === '1' ? 'fresh' : true));
			case 'POST /api/gpu/settings': {
				const status = await this.update(await request.json().catch(() => null));
				return status ? Response.json(status) : new Response('Bad settings', { status: 400 });
			}
			case 'POST /api/gpu/key': {
				const { key } = (await request.json().catch(() => ({}))) as { key?: unknown };
				const { result, detail } = typeof key === 'string' ? await this.signIn(key) : { result: 'format' as const, detail: undefined };
				const status = await this.status(false);
				if (result === 'ok') return Response.json(status);
				if (detail) console.log('[gpu] sign-in failed', result, detail);
				return Response.json({ ...status, reason: result, detail }, { status: result === 'format' || result === 'refused' ? 400 : 502 });
			}
			case 'DELETE /api/gpu/key': {
				const { deleted } = await this.signOut(url.searchParams.get('delete') === '1');
				return Response.json({ ...(await this.status(false)), deleted });
			}
			case 'GET /api/gpu/offers':
				try {
					return Response.json({ offers: await this.preview() });
				} catch (error) {
					return Response.json({ offers: [], error: error instanceof Error ? error.message : String(error) }, { status: 502 });
				}
			case 'GET /api/gpu/cards':
				try {
					return Response.json({ prices: await this.cardPrices() });
				} catch (error) {
					return Response.json({ prices: {}, error: error instanceof Error ? error.message : String(error) }, { status: 502 });
				}
			default:
				return new Response('Not found', { status: 404 });
		}
	}

	private async load(): Promise<GpuStored> {
		const saved = await this.storage.get<GpuStored>(STORE_KEY);
		return { settings: { ...DEFAULT_RENTED_GPU_SETTINGS, ...(saved?.settings ?? {}) }, keys: saved?.keys ?? {}, account: saved?.account, problem: saved?.problem };
	}

	private provider(stored: GpuStored): GpuProvider | undefined {
		return this.providers.find((p) => p.id === stored.settings.provider);
	}

	/** What the night's room needs to rent: the settings and the key, which never leaves the relay. */
	async forRoom(): Promise<HostGpu> {
		const stored = await this.load();
		const provider = this.provider(stored);
		const key = provider ? (stored.keys[provider.id] ?? null) : null;
		return { settings: stored.settings, key, refused: stored.problem?.code === 'key-refused' };
	}

	async history(): Promise<GpuHistory> {
		return parseGpuHistory((await this.storage.get(HISTORY_KEY)) ?? emptyHistory());
	}

	async saveHistory(history: GpuHistory): Promise<void> {
		await this.storage.put(HISTORY_KEY, history);
	}

	/**
	 * The status; with `recheck`, asks the provider again about an account last checked over a
	 * minute ago, and with `fresh`, over 10 seconds ago.
	 */
	async status(recheck: boolean | 'fresh'): Promise<RentedGpuStatus> {
		let stored = await this.load();
		const provider = this.provider(stored);
		const key = provider ? stored.keys[provider.id] : undefined;
		const oldAfter = recheck === 'fresh' ? ACCOUNT_FRESH_MS : ACCOUNT_CHECK_MS;
		if (recheck && provider && key && (!stored.account || this.now() - stored.account.checkedAt > oldAfter)) {
			stored = await this.checkAccount(stored, provider.create(key), provider.id, key);
		}
		const keySaved = !!(provider && stored.keys[provider.id]);
		return {
			settings: stored.settings,
			providers: this.providers.map(({ id, name, keyPage, creditPage }) => ({ id, name, keyPage, creditPage })),
			keySaved,
			account: keySaved ? stored.account : undefined,
			phase: 'none',
			spentTonight: 0,
			problem: stored.problem
		};
	}

	/**
	 * Asks whose account the key opens. Offline or a provider fault keeps what was known. The record
	 * is read again after the answer and only the account is written, so a sign-out or a settings
	 * change made while the provider answered stays (second app review, finding 14).
	 */
	private async checkAccount(stored: GpuStored, rental: GpuRental, provider: string, key: string): Promise<GpuStored> {
		let account: GpuAccount | null;
		try {
			account = await rental.account();
		} catch {
			return stored;
		}
		const now = await this.load();
		// The key was removed or changed meanwhile: this answer is about a key no longer in use.
		if (now.keys[provider] !== key) return now;
		const next: GpuStored = account
			? { ...now, account: { ...account, checkedAt: this.now() }, problem: now.problem?.code === 'key-refused' ? undefined : now.problem }
			: { ...now, account: undefined, problem: { code: 'key-refused', at: this.now() } };
		await this.storage.put(STORE_KEY, next);
		return next;
	}

	async update(input: unknown): Promise<RentedGpuStatus | null> {
		const change = parseRentedGpuSettings(input);
		if (!change) return null;
		if (change.provider && !this.providers.some((p) => p.id === change.provider)) return null;
		const stored = await this.load();
		const providerChanged = change.provider !== undefined && change.provider !== stored.settings.provider;
		await this.storage.put(STORE_KEY, { ...stored, settings: { ...stored.settings, ...change }, ...(providerChanged ? { account: undefined, problem: undefined } : {}) });
		return this.status(providerChanged);
	}

	/** Checks a key with the provider and keeps it. `detail` says what went wrong, for the host. */
	async signIn(key: string): Promise<{ result: SignInResult; detail?: string }> {
		const stored = await this.load();
		const provider = this.provider(stored);
		if (!provider || !keyLooksRight(key)) return { result: 'format' };
		let account: GpuAccount | null;
		try {
			account = await provider.create(key.trim()).account();
		} catch (error) {
			return { result: signInFailure(error), detail: (error instanceof Error ? error.message : String(error)).slice(0, 300) };
		}
		if (!account) return { result: 'refused' };
		await this.storage.put(STORE_KEY, {
			...stored,
			keys: { ...stored.keys, [provider.id]: key.trim() },
			account: { ...account, checkedAt: this.now() },
			problem: undefined
		});
		return { result: 'ok' };
	}

	/** Forgets the key, and with `deleteKey` first deletes it at the provider so no copy works again. */
	async signOut(deleteKey: boolean): Promise<{ deleted: boolean }> {
		const stored = await this.load();
		const provider = this.provider(stored);
		const key = provider ? stored.keys[provider.id] : undefined;
		let deleted = false;
		if (deleteKey && provider && key) {
			try {
				await provider.create(key).deleteKey();
				deleted = true;
			} catch {
				// Forgotten here all the same.
			}
		}
		const keys = { ...stored.keys };
		if (provider) delete keys[provider.id];
		await this.storage.put(STORE_KEY, { ...stored, keys, account: undefined, problem: undefined });
		return { deleted };
	}

	/** A few machines for rent now that fit the host's limits, best first. */
	/** What each listed card costs an hour now, at its cheapest fitting offer; cards with none are left out. */
	async cardPrices(): Promise<Record<string, number>> {
		const stored = await this.load();
		const provider = this.provider(stored);
		const key = provider ? stored.keys[provider.id] : undefined;
		if (!provider || !key) return {};
		// Each look is four offer searches, and the provider counts the rows an account searches in a
		// day (Vast.ai's "Daily search row quota", hit on 2026-12-04), so prices are kept a while.
		const asked = `${provider.id} ${stored.settings.countries.join()}`;
		const cached = cardCache;
		if (cached && cached.asked === asked && this.now() - cached.at < CARD_PRICES_KEEP_MS) return cached.prices;
		const rental = provider.create(key);
		const found = await Promise.allSettled(cardPriceSearches(stored.settings).map((filter) => rental.offers(filter)));
		if (found.every((result) => result.status === 'rejected')) throw (found[0] as PromiseRejectedResult).reason;
		const prices = lowestByCard(found.flatMap((result) => (result.status === 'fulfilled' ? result.value : [])));
		cardCache = { asked, at: this.now(), prices };
		return prices;
	}

	async preview(): Promise<GpuOffer[]> {
		const stored = await this.load();
		const provider = this.provider(stored);
		const key = provider ? stored.keys[provider.id] : undefined;
		if (!provider || !key) return [];
		const rental = provider.create(key);
		// This list is the plain search: what the host's rentals learned (gpu-history.ts) is not applied.
		const prefs = preferences(stored.settings, [], []);
		const [general, ...preferred] = await Promise.allSettled(offerSearches(stored.settings, prefs).map((filter) => rental.offers(filter)));
		if (general.status === 'rejected') throw general.reason;
		const found = [...general.value, ...preferred.flatMap((result) => (result.status === 'fulfilled' ? result.value : []))];
		return rankOffers(found, stored.settings, prefs).slice(0, 5);
	}
}

import type { AccountAnswer, AccountView } from '#lib/core/accounts/accounts.ts';
import type { NightView } from '#lib/core/songs/library.ts';

/**
 * Who is signed in on this device (relay/src/sign-in.ts; approved accounts mockup, Trevor
 * 2026-12-11: https://claude.ai/artifact/8BcGeQmH2R9U92epbQXPHZ). Signing in happens on the relay's
 * own pages at /signin, so this only reads the account and changes it from Settings > Account.
 */
class Account {
	/** Null until the relay answers, or when it cannot be reached. */
	answer = $state<AccountAnswer | null>(null);
	#loading: Promise<AccountAnswer | null> | null = null;
	#listeners = new Set<(view: AccountView | null) => void>();

	/** The account's own sung songs from every room (ownSung), once asked for; null until then. */
	sung = $state<NightView[] | null>(null);

	get view(): AccountView | null {
		return this.answer?.signedIn ? this.answer : null;
	}

	/** Reads the account once per page; later calls wait for the same answer. */
	load(): Promise<AccountAnswer | null> {
		this.#loading ??= this.#ask('GET', '/api/account');
		return this.#loading;
	}

	/** Runs `listener` with the account now and each time it changes. */
	follow(listener: (view: AccountView | null) => void): () => void {
		this.#listeners.add(listener);
		void this.load().then(() => listener(this.view));
		return () => this.#listeners.delete(listener);
	}

	/** Reads the account's own sung songs again, for a guest's Sung list. */
	async loadSung(): Promise<void> {
		try {
			const response = await fetch('/api/account/sung');
			if (response.ok) this.sung = ((await response.json()) as { nights: NightView[] }).nights;
		} catch {
			// The relay cannot be reached: keep what is shown.
		}
	}

	/** The sign-in page, coming back to this page after. */
	signInHref(back: '/' | '/admin' | '/stage'): string {
		return `/signin?back=${encodeURIComponent(back)}`;
	}

	rename(name: string): Promise<AccountAnswer | null> {
		return this.#ask('POST', '/api/account/name', { name });
	}

	signOut(): Promise<AccountAnswer | null> {
		return this.#ask('POST', '/api/account/signout');
	}

	signOutDevice(id: string): Promise<AccountAnswer | null> {
		return this.#ask('DELETE', `/api/account/devices/${id}`);
	}

	delete(): Promise<AccountAnswer | null> {
		return this.#ask('DELETE', '/api/account');
	}

	async #ask(method: string, path: string, body?: unknown): Promise<AccountAnswer | null> {
		try {
			const response = await fetch(path, {
				method,
				headers: body === undefined ? {} : { 'content-type': 'application/json' },
				body: body === undefined ? undefined : JSON.stringify(body)
			});
			if (response.status === 401) return this.#set({ signedIn: false });
			if (!response.ok) return this.answer;
			return this.#set((await response.json()) as AccountAnswer);
		} catch {
			// The relay cannot be reached: keep what is shown.
			return this.answer;
		}
	}

	#set(answer: AccountAnswer): AccountAnswer {
		const changed = (this.answer?.signedIn ?? null) !== answer.signedIn || (this.answer?.signedIn && answer.signedIn && this.answer.email !== answer.email);
		this.answer = answer;
		if (changed) for (const listener of this.#listeners) listener(this.view);
		return answer;
	}
}

export const account = new Account();

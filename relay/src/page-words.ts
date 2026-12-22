/**
 * The language and words of the pages the relay makes itself (the room-code page, the sign-in
 * pages) and of the sign-in email. The app's own pages pick their language in the browser
 * (src/lib/client/language.svelte.ts). A new language needs its file added here too;
 * relay/test/page-words.test.ts fails when one is missing.
 */
import en from '../../messages/en.json';
import es from '../../messages/es.json';
import { readCookie } from '../../src/lib/core/joining/relay.ts';
import { LANGUAGE_COOKIE, requestLanguage } from '../../src/lib/core/languages/languages.ts';

/** Messages with one text. Plural messages hold a list, and no page here needs one. */
type Messages = { readonly [K in keyof typeof en as (typeof en)[K] extends string ? K : never]: string };

export const MESSAGES: Record<string, Messages> = { en, es };

export interface PageWords {
	/** The page's language, for `<html lang>` and dates. */
	lang: string;
	messages: Messages;
}

export function wordsIn(lang: string): PageWords {
	return { lang, messages: MESSAGES[lang] ?? en };
}

/** The words for a request: the language picked on its device, else the device's own, else English. */
export function wordsFor(request: Request): PageWords {
	return wordsIn(requestLanguage(readCookie(request.headers.get('cookie'), LANGUAGE_COOKIE), request.headers.get('accept-language'), Object.keys(MESSAGES)));
}

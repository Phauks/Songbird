/**
 * Typing that works with every keyboard and input method (docs/languages.md).
 *
 * Japanese, Chinese and Korean are typed through an input method editor (IME): people type
 * sounds, then press Enter or Space to pick the characters. That Enter only confirms the
 * characters; it must not submit a form or start a search. Browsers mark it with
 * `isComposing`, but Safari (and so the macOS app, which runs in Apple's WebKit view) sends it
 * after `compositionend` with `isComposing` false and keyCode 229, so both are checked
 * (https://developer.chrome.com/docs/modern-web-guidance/guides/forms/ime-safe-enter-submit,
 * https://bugs.webkit.org/show_bug.cgi?id=165004, https://v2.tauri.app/reference/webview-versions/).
 */
import type { Attachment } from 'svelte/attachments';
import { clipGraphemes } from '#lib/core/languages/text.ts';

type KeyLike = Pick<KeyboardEvent, 'key' | 'isComposing' | 'keyCode'>;

/** True while a key press belongs to an input method choosing characters. */
export function isComposingKey(event: KeyLike): boolean {
	return event.isComposing || event.keyCode === 229;
}

/** A real Enter: not one that confirms IME characters. */
export function isEnter(event: KeyLike): boolean {
	return event.key === 'Enter' && !isComposingKey(event);
}

export interface TypingOptions {
	/** Called with the text once it is settled: after each key outside an IME, after IME choices. */
	onsettle?: (text: string) => void;
	/** Called on a real Enter (never on the Enter that picks IME characters). */
	onenter?: (text: string) => void;
	/** Most characters a person sees (emoji and accented letters count once). */
	maxGraphemes?: number;
}

type TextBox = HTMLInputElement | HTMLTextAreaElement;

/**
 * Put on any name or search box: `<input bind:value={name} {@attach typing({ onenter: save, maxGraphemes: 24 })} />`.
 * - Never changes the box's text while an IME is composing (that breaks the IME).
 * - Trims to `maxGraphemes` by visible characters instead of `maxlength`, which counts UTF-16
 *   units and can cut an emoji or a rare Chinese character in half.
 * - Sets `dir="auto"` unless the box has a `dir`, so Arabic or Hebrew text lines up right.
 */
export function typing(options: TypingOptions = {}): Attachment<TextBox> {
	return (node) => {
		let composing = false;
		if (!node.hasAttribute('dir')) node.setAttribute('dir', 'auto');

		const settle = () => {
			const max = options.maxGraphemes;
			if (max !== undefined) {
				const clipped = clipGraphemes(node.value, max);
				if (clipped !== node.value) {
					node.value = clipped;
					// Let bind:value see the trimmed text.
					node.dispatchEvent(new Event('input', { bubbles: true }));
					return;
				}
			}
			options.onsettle?.(node.value);
		};

		const onStart = () => (composing = true);
		const onEnd = () => {
			composing = false;
			settle();
		};
		// Chrome fires `input` before `compositionend`, Firefox after it
		// (https://bugzilla.mozilla.org/show_bug.cgi?id=1910865); the flag covers both.
		const onInput = (event: Event) => {
			if (composing || (event as InputEvent).isComposing) return;
			settle();
		};
		const onKey = (event: Event) => {
			const key = event as KeyboardEvent;
			if (composing) return;
			// Safari's late Enter after the IME has finished: the characters are already in the
			// box, so stop it from also submitting the form the box sits in.
			if (key.key === 'Enter' && isComposingKey(key)) return key.preventDefault();
			if (!isEnter(key)) return;
			if (options.onenter) {
				key.preventDefault();
				options.onenter(node.value);
			}
		};

		node.addEventListener('compositionstart', onStart);
		node.addEventListener('compositionend', onEnd);
		node.addEventListener('input', onInput);
		node.addEventListener('keydown', onKey);
		return () => {
			node.removeEventListener('compositionstart', onStart);
			node.removeEventListener('compositionend', onEnd);
			node.removeEventListener('input', onInput);
			node.removeEventListener('keydown', onKey);
		};
	};
}

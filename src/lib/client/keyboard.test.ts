import { describe, expect, it, vi } from 'vitest';
import { isComposingKey, isEnter, typing } from './keyboard.ts';

/** Just enough of an <input> for the attachment, without a browser. */
class FakeBox extends EventTarget {
	value = '';
	attrs = new Map<string, string>();
	hasAttribute(name: string) {
		return this.attrs.has(name);
	}
	setAttribute(name: string, value: string) {
		this.attrs.set(name, value);
	}
}

function event(type: string, props: Record<string, unknown> = {}): Event {
	const e = new Event(type, { cancelable: true });
	Object.assign(e, props);
	return e;
}

function key(props: { key: string; isComposing?: boolean; keyCode?: number }) {
	return event('keydown', { isComposing: false, keyCode: 13, ...props });
}

function attach(options: Parameters<typeof typing>[0]) {
	const box = new FakeBox();
	const detach = typing(options)(box as unknown as HTMLInputElement);
	const type = (value: string, props: Record<string, unknown> = {}) => {
		box.value = value;
		box.dispatchEvent(event('input', props));
	};
	return { box, detach, type };
}

describe('isComposingKey and isEnter', () => {
	it('ignores the Enter that picks IME characters', () => {
		expect(isEnter({ key: 'Enter', isComposing: true, keyCode: 229 })).toBe(false);
		// Safari: after compositionend, isComposing is false but keyCode is still 229.
		expect(isEnter({ key: 'Enter', isComposing: false, keyCode: 229 })).toBe(false);
		expect(isComposingKey({ key: 'Enter', isComposing: false, keyCode: 229 })).toBe(true);
	});

	it('accepts a plain Enter', () => {
		expect(isEnter({ key: 'Enter', isComposing: false, keyCode: 13 })).toBe(true);
		expect(isEnter({ key: 'a', isComposing: false, keyCode: 65 })).toBe(false);
	});
});

describe('typing', () => {
	it('sets dir="auto" unless the box has a direction', () => {
		expect(attach({}).box.attrs.get('dir')).toBe('auto');
		const box = new FakeBox();
		box.setAttribute('dir', 'ltr');
		typing({})(box as unknown as HTMLInputElement);
		expect(box.attrs.get('dir')).toBe('ltr');
	});

	it('settles after each key outside an IME', () => {
		const onsettle = vi.fn();
		const { type } = attach({ onsettle });
		type('a');
		type('ab');
		expect(onsettle.mock.calls).toEqual([['a'], ['ab']]);
	});

	it('waits for the IME to finish before settling', () => {
		const onsettle = vi.fn();
		const { box, type } = attach({ onsettle });
		box.dispatchEvent(event('compositionstart'));
		type('k', { isComposing: true });
		type('か', { isComposing: true });
		type('学校', { isComposing: true });
		expect(onsettle).not.toHaveBeenCalled();
		box.dispatchEvent(event('compositionend'));
		expect(onsettle.mock.calls).toEqual([['学校']]);
	});

	it('handles Firefox sending input after compositionend', () => {
		const onsettle = vi.fn();
		const { box, type } = attach({ onsettle });
		box.dispatchEvent(event('compositionstart'));
		box.value = '学校';
		box.dispatchEvent(event('compositionend'));
		type('学校', { isComposing: false });
		expect(onsettle).toHaveBeenLastCalledWith('学校');
	});

	it('runs onenter only for a real Enter', () => {
		const onenter = vi.fn();
		const { box } = attach({ onenter });
		box.value = 'がっこう';
		box.dispatchEvent(event('compositionstart'));
		box.dispatchEvent(key({ key: 'Enter', isComposing: true, keyCode: 229 }));
		box.dispatchEvent(event('compositionend'));
		const late = key({ key: 'Enter', keyCode: 229 });
		box.dispatchEvent(late);
		expect(onenter).not.toHaveBeenCalled();
		// Kept from submitting the form around the box.
		expect(late.defaultPrevented).toBe(true);
		const enter = key({ key: 'Enter' });
		box.dispatchEvent(enter);
		expect(onenter).toHaveBeenCalledWith('がっこう');
		expect(enter.defaultPrevented).toBe(true);
	});

	it('trims by visible characters, never mid-IME', () => {
		const onsettle = vi.fn();
		const { box, type } = attach({ onsettle, maxGraphemes: 3 });
		box.dispatchEvent(event('compositionstart'));
		type('ありがとう', { isComposing: true });
		expect(box.value).toBe('ありがとう');
		box.dispatchEvent(event('compositionend'));
		expect(box.value).toBe('ありが');
		expect(onsettle).toHaveBeenLastCalledWith('ありが');
		type('ab👩‍🎤c');
		expect(box.value).toBe('ab👩‍🎤');
	});

	it('stops listening when detached', () => {
		const onsettle = vi.fn();
		const { detach, type } = attach({ onsettle });
		(detach as () => void)();
		type('a');
		expect(onsettle).not.toHaveBeenCalled();
	});
});

<script lang="ts">
	// The on/off switch used across the host screen's settings. Name it with `labelledby` (the id
	// of the setting's title) or `label`. Colors and sizes come from tokens.css.
	let {
		checked,
		onclick,
		disabled = false,
		labelledby,
		label
	}: {
		checked: boolean;
		onclick: () => void;
		disabled?: boolean;
		labelledby?: string;
		label?: string;
	} = $props();
</script>

<button class="switch" role="switch" aria-checked={checked} aria-labelledby={labelledby} aria-label={label} {disabled} {onclick}>
	<span></span>
</button>

<style>
	.switch {
		flex: none;
		position: relative;
		width: var(--switch-width);
		height: 32px;
		min-height: var(--tap);
		border: none;
		background: transparent;
		padding: 0;
	}
	.switch::before {
		content: '';
		position: absolute;
		inset: 6px 0;
		border-radius: 16px;
		background: var(--surface-3);
		border: 1px solid var(--border-strong);
	}
	.switch span {
		position: absolute;
		top: 50%;
		inset-inline-start: 4px;
		width: var(--switch-knob);
		height: var(--switch-knob);
		margin-top: calc(var(--switch-knob) / -2);
		border-radius: 50%;
		background: var(--faint);
		transition: inset-inline-start 0.15s;
	}
	.switch[aria-checked='true']::before {
		background: var(--accent);
		border-color: var(--accent);
	}
	.switch[aria-checked='true'] span {
		inset-inline-start: calc(var(--switch-width) - var(--switch-knob) - 4px);
		background: var(--accent-ink);
	}
	.switch:disabled {
		opacity: 0.45;
	}
</style>

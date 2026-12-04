<script lang="ts">
	// A slider in one row: its name, the slider, and the value as words at the end
	// (for example "Vocals ····o···· 80%"). `oninput` fires while dragging; `onchange` when let go.
	// The slider's color is the accent, set for every input in classes.css.
	let {
		label,
		value,
		shown,
		min = 0,
		max = 100,
		step = 1,
		oninput,
		onchange
	}: {
		label: string;
		value: number;
		/** The value as people read it, shown at the end of the row. */
		shown: string;
		min?: number;
		max?: number;
		step?: number;
		oninput?: (value: number) => void;
		onchange?: (value: number) => void;
	} = $props();
</script>

<label class="slider">
	<span>{label}</span>
	<input
		type="range"
		{min}
		{max}
		{step}
		{value}
		oninput={oninput && ((event) => oninput(Number(event.currentTarget.value)))}
		onchange={onchange && ((event) => onchange(Number(event.currentTarget.value)))}
	/>
	<span class="value">{shown}</span>
</label>

<style>
	.slider {
		display: grid;
		grid-template-columns: 7rem minmax(0, 1fr) 3rem;
		align-items: center;
		gap: 0.7rem;
		min-height: var(--tap);
	}
	input {
		width: 100%;
	}
	.value {
		text-align: end;
		font-variant-numeric: tabular-nums;
		color: var(--text-soft);
	}
</style>

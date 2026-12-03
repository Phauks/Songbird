<script lang="ts">
	import { MAX_NAME_LENGTH, MAX_PARTNERS, type QueueEntry } from '#lib/core/queue.ts';

	let {
		entry,
		onsave,
		oncancel
	}: { entry: QueueEntry; onsave: (singer: string, partners: string[]) => void; oncancel: () => void } = $props();

	// The form starts from the entry as it was when opened.
	// svelte-ignore state_referenced_locally
	let singer = $state(entry.singer);
	// svelte-ignore state_referenced_locally
	let partners = $state((entry.partners ?? []).join(', '));

	/** "Sam, Lee and Ana" or "Sam & Lee" become separate names. */
	function split(text: string): string[] {
		return text
			.split(/,|&|\band\b/i)
			.map((name) => name.trim())
			.filter(Boolean)
			.slice(0, MAX_PARTNERS);
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (singer.trim()) onsave(singer.trim(), split(partners));
	}
</script>

<form class="editor" onsubmit={submit} aria-label="Who sings {entry.song.title}">
	<label>
		<span>Main singer</span>
		<input bind:value={singer} maxlength={MAX_NAME_LENGTH} required />
	</label>
	<label>
		<span>Singing with (optional)</span>
		<input bind:value={partners} placeholder="For a duet: Sam" />
	</label>
	<div class="buttons">
		<button class="btn primary" type="submit" disabled={!singer.trim()}>Save</button>
		<button class="btn ghost" type="button" onclick={oncancel}>Cancel</button>
	</div>
</form>

<style>
	.editor {
		flex-basis: 100%;
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.75rem;
		padding: 0.75rem;
		border-radius: var(--radius);
		background: var(--surface);
		border: 1px solid var(--border-strong);
	}
	label {
		flex: 1 1 12rem;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	label span {
		color: var(--muted);
		font-size: 0.9rem;
	}
	input {
		min-height: var(--tap);
		padding: 0 0.75rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--surface-2);
	}
	.buttons {
		display: flex;
		gap: 0.5rem;
	}
</style>

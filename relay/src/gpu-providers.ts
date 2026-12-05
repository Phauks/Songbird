/**
 * The GPU providers Songbird can rent from (the `GpuRental` port, src/lib/core/ports.ts). Each is
 * one adapter file and one line here; deleting both removes it without touching anything else
 * (Trevor, 2026-12-04: "design port and seams so it can easily be removed if deemed ineffective").
 */
import type { GpuRental } from '../../src/lib/core/ports.ts';
import { VastRental } from './vast.ts';

export interface GpuProvider {
	id: string;
	name: string;
	/** Where the host makes an API key for Songbird. */
	keyPage: string;
	/** Where the host adds credit, for the low-credit notice. */
	creditPage: string;
	create(apiKey: string): GpuRental;
}

export const gpuProviders: GpuProvider[] = [
	{
		id: 'vast',
		name: 'Vast.ai',
		keyPage: 'https://cloud.vast.ai/manage-keys/',
		// Vast.ai's billing page has the Add credit button (https://docs.vast.ai/documentation/reference/billing).
		creditPage: 'https://cloud.vast.ai/billing/',
		create: (key) => new VastRental(key)
	}
];

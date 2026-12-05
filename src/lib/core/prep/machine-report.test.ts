import { describe, expect, it } from 'vitest';
import { downloadShare, helloProblem, missedHello, parseMachineReport, type MachineReport } from './machine-report.ts';

const hello = (text: string) => parseMachineReport(`hello\n${text}`) as Extract<MachineReport, { kind: 'hello' }>;

describe('machine reports', () => {
	it('reads a hello with the GPUs nvidia-smi lists', () => {
		expect(parseMachineReport('hello\nNVIDIA GeForce RTX 4090, 24564, 1, 0\n')).toEqual({
			kind: 'hello',
			gpus: [{ name: 'NVIDIA GeForce RTX 4090', totalGb: 24564 / 1024, usedGb: 1 / 1024, busyPercent: 0 }]
		});
	});

	it('keeps what nvidia-smi said when it found no GPU', () => {
		expect(parseMachineReport('hello\nNVIDIA-SMI has failed because it could not communicate with the NVIDIA driver.')).toEqual({
			kind: 'hello',
			gpus: [],
			error: 'NVIDIA-SMI has failed because it could not communicate with the NVIDIA driver.'
		});
		expect(parseMachineReport('hello')).toEqual({ kind: 'hello', gpus: [] });
	});

	it('reads the machine as it sees itself, skipping empty lines', () => {
		const text = [
			'hello',
			'NVIDIA GeForce RTX 5090, 32607, 1, 0',
			'sys cpu  AMD EPYC 9755 128-Core Processor',
			'sys cores 48',
			'sys ram 115975304',
			'sys driver 580.119.02',
			'sys cuda 13.0',
			'sys disk 52428800',
			'sys kernel 6.8.0-49-generic',
			'sys os Ubuntu 22.04.5 LTS',
			'sys gpu-clock ',
			'sys cores lots'
		].join('\n');
		expect(parseMachineReport(text)).toEqual({
			kind: 'hello',
			gpus: [{ name: 'NVIDIA GeForce RTX 5090', totalGb: 32607 / 1024, usedGb: 1 / 1024, busyPercent: 0 }],
			system: { cpu: 'AMD EPYC 9755 128-Core Processor', cores: 48, ramGb: 110.6, driver: '580.119.02', cuda: '13.0', diskFreeGb: 50, kernel: '6.8.0-49-generic', os: 'Ubuntu 22.04.5 LTS' }
		});
	});

	it('reads start-up steps, with the download size when given', () => {
		expect(parseMachineReport('step tools')).toEqual({ kind: 'step', step: 'tools' });
		expect(parseMachineReport('step bundle 54000000 88000000')).toEqual({ kind: 'step', step: 'bundle', bytes: 54000000, total: 88000000 });
		expect(parseMachineReport('step bundle 1000 0')).toEqual({ kind: 'step', step: 'bundle', bytes: 1000 });
	});

	it('refuses anything else', () => {
		expect(parseMachineReport('step dance')).toBeNull();
		expect(parseMachineReport('hello there')).toBeNull();
		expect(parseMachineReport('step bundle -5')).toEqual({ kind: 'step', step: 'bundle' });
		expect(parseMachineReport(`hello\n${'x'.repeat(5000)}`)).toBeNull();
		expect(parseMachineReport('')).toBeNull();
	});
});

describe('hello check', () => {
	it('passes the GPU that was rented, idle and big enough', () => {
		expect(helloProblem(hello('NVIDIA GeForce RTX 4090, 24564, 1, 0'), 'RTX 4090', 16)).toBeNull();
		expect(helloProblem(hello('Quadro RTX 8000, 49152, 0, 0'), 'Q RTX 8000', 16)).toBeNull();
		expect(helloProblem(hello('NVIDIA GeForce RTX 3060, 12288, 300, 0\nNVIDIA GeForce RTX 3060, 12288, 0, 0'), 'RTX 3060', 8)).toBeNull();
	});

	it('drops a machine with no GPU, the wrong GPU, a small one or one in use', () => {
		expect(helloProblem(hello('NVIDIA-SMI has failed'), 'RTX 4090', 16)).toBe('no-gpu');
		expect(helloProblem(hello('NVIDIA GeForce RTX 3060, 12288, 1, 0'), 'RTX 4090', 8)).toBe('wrong-gpu');
		expect(helloProblem(hello('NVIDIA GeForce RTX 4090, 8192, 1, 0'), 'RTX 4090', 16)).toBe('small-gpu');
		expect(helloProblem(hello('NVIDIA GeForce RTX 4090, 24564, 9000, 0'), 'RTX 4090', 16)).toBe('gpu-busy');
		expect(helloProblem(hello('NVIDIA GeForce RTX 4090, 24564, 10, 95'), 'RTX 4090', 16)).toBe('gpu-busy');
	});

	it('waits its time for a hello', () => {
		expect(missedHello({ startedAt: 0 }, 89_000, 90)).toBe(false);
		expect(missedHello({ startedAt: 0 }, 91_000, 90)).toBe(true);
		expect(missedHello({ startedAt: 0, helloAt: 20_000 }, 500_000, 90)).toBe(false);
	});

	it('works out the download share', () => {
		expect(downloadShare({ bytes: 44, total: 88 })).toBe(0.5);
		expect(downloadShare({ bytes: 90, total: 88 })).toBe(1);
		expect(downloadShare({ bytes: 44 })).toBeNull();
	});
});

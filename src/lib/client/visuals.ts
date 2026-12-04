/**
 * Drawing for the stage looks (approved mockups 2026-12-03). Every visualizer and shader here is
 * our own: no MilkDrop presets (their licences are unclear) and nothing from GPL projects.
 *
 * Visualizers use Canvas 2D so they run without a graphics chip; shader scenes use WebGL 2 and
 * are only chosen when it is there (chooseRenderer in src/lib/core/stage/look.ts). Both draw at a
 * reduced size and are stretched to the stage, which keeps a modest laptop comfortable.
 */
import type { Shader, StemLevels, Visualizer } from '#lib/core/stage/look.ts';

export interface Frame {
	/** Song time in seconds. */
	t: number;
	/** Seconds since the last frame. */
	dt: number;
	levels: StemLevels;
	/** Overall brightness after the flash guard, 0 to 1. */
	brightness: number;
	/** The song's two art colours. */
	colors: readonly [string, string];
}

/** The size the looks draw at; the stage is 1600 by 900, so this is half in each direction. */
export const DRAW_WIDTH = 800;
export const DRAW_HEIGHT = 450;

export function hexToRgb(hex: string): [number, number, number] {
	const n = parseInt(hex.slice(1), 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, alpha: number): string {
	const [r, g, b] = hexToRgb(hex);
	return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

/** A Canvas 2D visualizer: keeps its own small state between frames. */
export interface CanvasVisualizer {
	draw(ctx: CanvasRenderingContext2D, frame: Frame): void;
}

export function makeVisualizer(kind: Visualizer): CanvasVisualizer {
	switch (kind) {
		case 'bars':
			return bars();
		case 'ribbon':
			return ribbon();
		case 'starfield':
			return starfield();
		default:
			return pulse();
	}
}

function clear(ctx: CanvasRenderingContext2D) {
	ctx.globalAlpha = 1;
	ctx.fillStyle = '#0b0716';
	ctx.fillRect(0, 0, DRAW_WIDTH, DRAW_HEIGHT);
}

/** Rings that swell with the bass, a wave sent out on each drum hit, a glow for the voice. */
function pulse(): CanvasVisualizer {
	const waves: { r: number; life: number }[] = [];
	let lastDrums = 0;
	let bass = 0;
	return {
		draw(ctx, { dt, levels, brightness, colors }) {
			clear(ctx);
			const cx = DRAW_WIDTH / 2;
			const cy = DRAW_HEIGHT * 0.42;
			bass += (levels.bass - bass) * Math.min(1, dt * 12);
			if (levels.drums - lastDrums > 0.25 && waves.length < 8) waves.push({ r: 60, life: 1 });
			lastDrums = levels.drums;
			const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, 160 + 60 * levels.vocals);
			glow.addColorStop(0, rgba(colors[0], 0.55 * brightness));
			glow.addColorStop(1, rgba(colors[1], 0));
			ctx.fillStyle = glow;
			ctx.fillRect(0, 0, DRAW_WIDTH, DRAW_HEIGHT);
			ctx.lineWidth = 3;
			for (let i = 0; i < 3; i++) {
				ctx.strokeStyle = rgba(i % 2 ? colors[1] : colors[0], (0.6 - i * 0.15) * brightness);
				ctx.beginPath();
				ctx.arc(cx, cy, 110 + i * 80 + bass * (50 - i * 10), 0, Math.PI * 2);
				ctx.stroke();
			}
			for (const wave of waves) {
				wave.r += dt * 260;
				wave.life -= dt * 0.9;
				ctx.strokeStyle = rgba(colors[0], wave.life * 0.5 * brightness);
				ctx.lineWidth = 2;
				ctx.beginPath();
				ctx.arc(cx, cy, wave.r, 0, Math.PI * 2);
				ctx.stroke();
			}
			while (waves.length && waves[0].life <= 0) waves.shift();
		}
	};
}

/** Bars grouped by stem, low to high: bass, drums, the rest of the band, then the voice. */
function bars(): CanvasVisualizer {
	const count = 48;
	const heights = new Array<number>(count).fill(0);
	return {
		draw(ctx, { t, dt, levels, brightness, colors }) {
			clear(ctx);
			const stems = [levels.bass, levels.drums, levels.other, levels.vocals];
			const width = DRAW_WIDTH / count;
			const gradient = ctx.createLinearGradient(0, DRAW_HEIGHT, 0, DRAW_HEIGHT * 0.45);
			gradient.addColorStop(0, rgba(colors[1], 0.9 * brightness));
			gradient.addColorStop(1, rgba(colors[0], 0.9 * brightness));
			ctx.fillStyle = gradient;
			for (let i = 0; i < count; i++) {
				const level = stems[Math.floor((i / count) * 4)];
				const wobble = 0.65 + 0.35 * Math.sin(t * (2 + (i % 5)) + i * 1.7);
				const target = level * wobble * DRAW_HEIGHT * 0.5;
				// Rise fast, fall slowly, like a level meter.
				heights[i] += (target - heights[i]) * Math.min(1, dt * (target > heights[i] ? 18 : 4));
				ctx.fillRect(i * width + 1, DRAW_HEIGHT - heights[i], width - 2, heights[i]);
			}
		}
	};
}

/** A ribbon of the voice's loudness scrolling right to left, with the bass as its swell. */
function ribbon(): CanvasVisualizer {
	const points = 160;
	const history = new Array<number>(points).fill(0);
	let carry = 0;
	return {
		draw(ctx, { t, dt, levels, brightness, colors }) {
			clear(ctx);
			carry += dt * 40;
			while (carry >= 1) {
				history.shift();
				history.push(levels.vocals);
				carry -= 1;
			}
			const mid = DRAW_HEIGHT * 0.45;
			for (let layer = 0; layer < 3; layer++) {
				ctx.beginPath();
				for (let i = 0; i < points; i++) {
					const x = (i / (points - 1)) * DRAW_WIDTH;
					const amp = 20 + history[i] * 120 + levels.bass * 30;
					const y = mid + Math.sin(i * 0.12 + t * (1.2 + layer * 0.4) + layer) * amp * (1 - layer * 0.25);
					if (i === 0) ctx.moveTo(x, y);
					else ctx.lineTo(x, y);
				}
				ctx.strokeStyle = rgba(layer === 1 ? colors[1] : colors[0], (0.7 - layer * 0.2) * brightness);
				ctx.lineWidth = 4 - layer;
				ctx.stroke();
			}
		}
	};
}

/** Stars flying out from the middle, faster when the drums hit. */
function starfield(): CanvasVisualizer {
	const stars = Array.from({ length: 220 }, () => ({ x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: Math.random() }));
	return {
		draw(ctx, { dt, levels, brightness, colors }) {
			clear(ctx);
			const speed = 0.12 + levels.drums * 0.6 + levels.bass * 0.2;
			const cx = DRAW_WIDTH / 2;
			const cy = DRAW_HEIGHT / 2;
			for (const [i, star] of stars.entries()) {
				star.z -= dt * speed;
				if (star.z <= 0.02) {
					star.x = Math.random() * 2 - 1;
					star.y = Math.random() * 2 - 1;
					star.z = 1;
				}
				const x = cx + (star.x / star.z) * cx;
				const y = cy + (star.y / star.z) * cy;
				const size = (1 - star.z) * 4 + 1;
				ctx.fillStyle = rgba(i % 3 ? '#f6f0ff' : colors[i % 2], Math.min(1, 0.25 + (1 - star.z) * 1.2) * brightness);
				ctx.fillRect(x, y, size, size);
			}
		}
	};
}

const VERTEX = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const COMMON = `#version 300 es
precision mediump float;
uniform vec2 res;
uniform float time, bass, drums, vocals, bright;
uniform vec3 colA, colB;
out vec4 color;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
	float v = 0.0, a = 0.5;
	for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.0; a *= 0.5; }
	return v;
}
`;

/** Our own shader scenes, tinted by the song's art colours and moved by the stems. */
const SCENES: Record<Shader, string> = {
	aurora: `${COMMON}
void main() {
	vec2 uv = gl_FragCoord.xy / res;
	float t = time * 0.15;
	float v = 0.0;
	for (float i = 0.0; i < 3.0; i++) {
		float y = 0.55 + 0.12 * i + 0.08 * sin(uv.x * (3.0 + i) + t * (1.0 + i * 0.5)) + 0.06 * fbm(vec2(uv.x * 3.0 + t, i));
		v += smoothstep(0.18 + 0.1 * vocals, 0.0, abs(uv.y - y)) * (0.5 + 0.5 * bass);
	}
	vec3 c = mix(colB, colA, uv.y) * v + vec3(0.04, 0.02, 0.08);
	color = vec4(c * bright, 1.0);
}`,
	nebula: `${COMMON}
void main() {
	vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
	float t = time * 0.05;
	float n = fbm(uv * 2.5 + vec2(t, -t) + fbm(uv * 1.5 - t) * (1.0 + bass));
	vec3 c = mix(vec3(0.03, 0.02, 0.08), mix(colB, colA, n), smoothstep(0.35, 0.85, n));
	c += vec3(1.0) * smoothstep(0.985 - drums * 0.01, 1.0, hash(floor(gl_FragCoord.xy / 2.0))) * 0.6;
	color = vec4(c * bright, 1.0);
}`,
	liquid: `${COMMON}
void main() {
	vec2 uv = gl_FragCoord.xy / res * 3.0;
	float t = time * 0.3;
	for (float i = 1.0; i < 5.0; i++) {
		uv.x += 0.6 / i * sin(i * uv.y + t + bass) + 0.2;
		uv.y += 0.6 / i * cos(i * uv.x + t * 0.8 + vocals);
	}
	float v = 0.5 + 0.5 * sin(uv.x + uv.y);
	vec3 c = mix(colB, colA, v) * (0.35 + 0.4 * v);
	color = vec4(c * bright, 1.0);
}`
};

export interface ShaderScene {
	draw(frame: Frame): void;
	dispose(): void;
}

/** Sets up a shader scene on a canvas, or returns null when WebGL 2 is missing or fails. */
export function makeShaderScene(canvas: HTMLCanvasElement, scene: Shader): ShaderScene | null {
	const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' });
	if (!gl) return null;
	const compile = (type: number, source: string) => {
		const shader = gl.createShader(type)!;
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
	};
	const vs = compile(gl.VERTEX_SHADER, VERTEX);
	const fs = compile(gl.FRAGMENT_SHADER, SCENES[scene]);
	if (!vs || !fs) return null;
	const program = gl.createProgram()!;
	gl.attachShader(program, vs);
	gl.attachShader(program, fs);
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
	const buffer = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	const at = gl.getAttribLocation(program, 'p');
	gl.enableVertexAttribArray(at);
	gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
	gl.useProgram(program);
	const u = (name: string) => gl.getUniformLocation(program, name);
	const uniforms = {
		res: u('res'),
		time: u('time'),
		bass: u('bass'),
		drums: u('drums'),
		vocals: u('vocals'),
		bright: u('bright'),
		colA: u('colA'),
		colB: u('colB')
	};
	return {
		draw({ t, levels, brightness, colors }) {
			gl.viewport(0, 0, canvas.width, canvas.height);
			gl.uniform2f(uniforms.res, canvas.width, canvas.height);
			gl.uniform1f(uniforms.time, t);
			gl.uniform1f(uniforms.bass, levels.bass);
			gl.uniform1f(uniforms.drums, levels.drums);
			gl.uniform1f(uniforms.vocals, levels.vocals);
			gl.uniform1f(uniforms.bright, 0.35 + 0.65 * brightness);
			gl.uniform3f(uniforms.colA, ...(hexToRgb(colors[0]).map((c) => c / 255) as [number, number, number]));
			gl.uniform3f(uniforms.colB, ...(hexToRgb(colors[1]).map((c) => c / 255) as [number, number, number]));
			gl.drawArrays(gl.TRIANGLES, 0, 3);
		},
		dispose() {
			gl.deleteProgram(program);
			gl.deleteShader(vs);
			gl.deleteShader(fs);
			gl.deleteBuffer(buffer);
		}
	};
}

/** Whether this window can draw WebGL 2 at all (it may still be slow; the governor watches). */
export function hasWebGL2(): boolean {
	try {
		return !!document.createElement('canvas').getContext('webgl2');
	} catch {
		return false;
	}
}

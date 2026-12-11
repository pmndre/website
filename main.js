// PMNDRE — WebGL ASCII 2.5D area-light & shadow shader with integrated ASCII P mark.

const canvas = document.getElementById("light");
const mark = document.getElementById("mark");
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

const RAMP = " ░▒▓█";
const CELL_W = 9;
const CELL_H = 15;

const VERT = `
attribute vec2 a_pos;
void main() {
	gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG = `
precision highp float;

uniform vec2 u_res;
uniform float u_dpr;
uniform vec2 u_cellPx;
uniform float u_glyphCount;
uniform sampler2D u_atlas;
uniform vec4 u_pRect;    // (left, top, width, height) in CSS px, snapped to ASCII cells
uniform vec4 u_clear0;   // corner clear rects (left, top, right, bottom) in CSS px
uniform vec4 u_clear1;
uniform vec4 u_clear2;
uniform vec2 u_light;    // light position in CSS px
uniform float u_intensity;

bool inRect(vec2 p, vec4 r) {
	return p.x >= r.x && p.x <= r.z && p.y >= r.y && p.y <= r.w;
}

// 4x4 Bayer ordered dithering matrix in [0, 1).
float bayer4(vec2 cell) {
	vec2 p = mod(floor(cell), 4.0);
	float x = p.x;
	float y = p.y;
	float v = 0.0;
	if (y < 0.5) {
		v = x < 0.5 ? 0.0 : (x < 1.5 ? 8.0 : (x < 2.5 ? 2.0 : 10.0));
	} else if (y < 1.5) {
		v = x < 0.5 ? 12.0 : (x < 1.5 ? 4.0 : (x < 2.5 ? 14.0 : 6.0));
	} else if (y < 2.5) {
		v = x < 0.5 ? 3.0 : (x < 1.5 ? 11.0 : (x < 2.5 ? 1.0 : 9.0));
	} else {
		v = x < 0.5 ? 15.0 : (x < 1.5 ? 7.0 : (x < 2.5 ? 13.0 : 5.0));
	}
	return (v + 0.5) / 16.0;
}

// 2D signed distance to an axis-aligned box [bmin, bmax].
float sdBox(vec2 p, vec2 bmin, vec2 bmax) {
	vec2 c = 0.5 * (bmin + bmax);
	vec2 h = 0.5 * (bmax - bmin);
	vec2 d = abs(p - c) - h;
	return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

// Signed distance to the 4 solid blocks of the PMNDRE P in normalized [0, 1]^2 space.
float sdMark(vec2 p) {
	float sdD = min(
		sdBox(p, vec2(0.35, 0.00), vec2(1.00, 0.30)),
		sdBox(p, vec2(0.70, 0.30), vec2(1.00, 0.65))
	);
	float sdC = sdBox(p, vec2(0.00, 0.35), vec2(0.30, 0.65));
	float sdB = sdBox(p, vec2(0.35, 0.35), vec2(0.65, 0.65));
	float sdA = sdBox(p, vec2(0.35, 0.70), vec2(0.65, 1.00));
	return min(min(sdD, sdC), min(sdB, sdA));
}

// Ray-AABB slab intersection: returns (tEnter, tExit).
vec2 hitBox(vec2 ro, vec2 invRd, vec2 bmin, vec2 bmax) {
	vec2 t0 = (bmin - ro) * invRd;
	vec2 t1 = (bmax - ro) * invRd;
	vec2 tmin = min(t0, t1);
	vec2 tmax = max(t0, t1);
	return vec2(max(tmin.x, tmin.y), min(tmax.x, tmax.y));
}

bool hits(vec2 h, float tTop) {
	return h.x < h.y && h.y > 0.0005 && h.x < tTop;
}

// Visibility of a single 2.5D ray from floor point ro to light sample.
float traceRay(vec2 ro, vec2 invRd) {
	const float T_H = 0.86;
	if (!hits(hitBox(ro, invRd, vec2(-0.002), vec2(1.002)), T_H)) return 1.0;

	// Top-right L block
	if (hits(hitBox(ro, invRd, vec2(0.35, 0.00), vec2(1.00, 0.30)), T_H)) return 0.0;
	if (hits(hitBox(ro, invRd, vec2(0.70, 0.30), vec2(1.00, 0.65)), T_H)) return 0.0;

	// Left block
	if (hits(hitBox(ro, invRd, vec2(0.00, 0.35), vec2(0.30, 0.65)), T_H)) return 0.0;

	// Center block
	if (hits(hitBox(ro, invRd, vec2(0.35, 0.35), vec2(0.65, 0.65)), T_H)) return 0.0;

	// Bottom block
	if (hits(hitBox(ro, invRd, vec2(0.35, 0.70), vec2(0.65, 1.00)), T_H)) return 0.0;

	return 1.0;
}

void main() {
	// Device pixels from top-left.
	vec2 fragPx = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);
	vec2 cellIdx = floor(fragPx / u_cellPx);
	vec2 localUv = (fragPx - cellIdx * u_cellPx) / u_cellPx;

	vec3 paper = vec3(0.9569, 0.9569, 0.9490); // #f4f4f2
	vec3 ink   = vec3(0.0784, 0.0784, 0.0784); // #141414

	// Evaluate the field once per ASCII cell at the cell's center.
	vec2 cellCenterCss = (cellIdx + 0.5) * u_cellPx / u_dpr;
	if (inRect(cellCenterCss, u_clear0) || inRect(cellCenterCss, u_clear1) || inRect(cellCenterCss, u_clear2)) {
		gl_FragColor = vec4(paper, 1.0);
		return;
	}

	vec2 pOrigin = u_pRect.xy;
	vec2 pDim = max(u_pRect.zw, vec2(1.0));
	float pSize = 0.5 * (pDim.x + pDim.y);

	vec2 ro = (cellCenterCss - pOrigin) / pDim;
	float sd = sdMark(ro);

	// The PMNDRE P itself, rendered natively as solid jet-black full-block ('█') cells.
	if (sd <= 0.0) {
		float glyphIdx = u_glyphCount - 1.0; // '█'
		vec2 atlasUv = vec2((glyphIdx + localUv.x) / u_glyphCount, localUv.y);
		float glyph = texture2D(u_atlas, atlasUv).a;
		vec3 col = mix(paper, ink, glyph);
		gl_FragColor = vec4(col, 1.0);
		return;
	}

	vec2 L = (u_light - pOrigin) / pDim;
	vec2 toL = L - ro;
	float distP = length(toL);
	vec2 dir = distP > 1e-4 ? toL / distP : vec2(1.0, 0.0);
	vec2 perp = vec2(-dir.y, dir.x);

	// Area-light integration across a circular disk emitter.
	const int SAMPLES = 28;
	const float R_LIGHT = 0.115;
	float jitter = (bayer4(cellIdx) - 0.5) * 0.65;

	float visSum = 0.0;
	float wSum = 0.0;

	for (int i = 0; i < SAMPLES; i++) {
		float fi = (float(i) + 0.5 + jitter) / float(SAMPLES);
		float u = clamp(fi * 2.0 - 1.0, -0.999, 0.999);
		float w = sqrt(max(0.0, 1.0 - u * u));
		vec2 sampleL = L + perp * (u * R_LIGHT);
		vec2 rd = sampleL - ro;
		vec2 safeRd = vec2(
			abs(rd.x) < 1e-6 ? (rd.x < 0.0 ? -1e-6 : 1e-6) : rd.x,
			abs(rd.y) < 1e-6 ? (rd.y < 0.0 ? -1e-6 : 1e-6) : rd.y
		);
		visSum += traceRay(ro, 1.0 / safeRd) * w;
		wSum += w;
	}

	float vis = visSum / max(wSum, 1e-4);

	// Distance from P center (ambient bounce lifts far shadows back toward white).
	float distFromP = length(ro - vec2(0.5));
	float farBounce = smoothstep(0.35, 3.2, distFromP);

	// 2.5D irradiance falloff from the hovering light.
	float zH = pSize * 1.05;
	vec2 dCss = cellCenterCss - u_light;
	float d2 = dot(dCss, dCss);
	float att = (zH * zH) / (d2 + zH * zH);
	float irradiance = pow(att, 0.58);

	// Contact occlusion right beside the four blocks on their shaded side.
	float contactAO = mix(0.65, 1.0, smoothstep(0.0, 14.0, sd * pSize));

	// Keep lit areas clean white; only cast shadows & penumbra render ASCII glyphs.
	float shadowPeak = mix(0.94, 0.24, farBounce);
	float shadowMix = (1.0 - vis) * mix(0.76, 1.0, smoothstep(0.04, 0.62, irradiance));

	float density = shadowPeak * shadowMix;
	density += (1.0 - contactAO) * (1.0 - vis) * 0.24;
	density = clamp(density * u_intensity, 0.0, 1.0);

	// Ordered Bayer dithering smoothly bridges the 4 block-shade tiers ( , ░, ▒, ▓)
	// while keeping lit paper pure white.
	float dither = (bayer4(cellIdx) - 0.5) * 0.22;
	float level = density < 0.055 ? 0.0 : clamp(density + dither, 0.0, 1.0);
	// Reserve full block ('█') exclusively for the P; shadow uses " ░▒▓".
	float maxShadowIdx = u_glyphCount - 2.0;
	float glyphIdx = floor(level * maxShadowIdx + 0.5);

	vec2 atlasUv = vec2((glyphIdx + localUv.x) / u_glyphCount, localUv.y);
	float glyph = texture2D(u_atlas, atlasUv).a;

	float inkWeight = mix(0.28, 0.72, smoothstep(0.06, 0.88, density));
	vec3 col = mix(paper, ink, glyph * inkWeight);
	gl_FragColor = vec4(col, 1.0);
}
`;

// ---------------------------------------------------------------- glyph atlas

function makeAtlasCanvas(cellPxW, cellPxH, scale) {
	const c = document.createElement("canvas");
	c.width = cellPxW * RAMP.length;
	c.height = cellPxH;
	const ctx = c.getContext("2d");
	ctx.clearRect(0, 0, c.width, c.height);
	ctx.fillStyle = "#ffffff";
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.font = `500 ${Math.round(CELL_H * scale)}px "JetBrains Mono", ui-monospace, monospace`;
	ctx.textBaseline = "alphabetic";
	const metrics = ctx.measureText("█");
	const cy = cellPxH * 0.5 + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) * 0.5;
	for (let i = 0; i < RAMP.length; i++) {
		const ch = RAMP[i];
		if (ch === " ") continue;
		ctx.fillText(ch, i * cellPxW + cellPxW * 0.5, cy);
	}
	return c;
}

// ---------------------------------------------------------------- WebGL setup

function compile(gl, type, src) {
	const s = gl.createShader(type);
	gl.shaderSource(s, src);
	gl.compileShader(s);
	if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
		console.error(gl.getShaderInfoLog(s));
		gl.deleteShader(s);
		return null;
	}
	return s;
}

function initWebGL() {
	const gl = canvas.getContext("webgl", {
		alpha: false,
		antialias: false,
		depth: false,
		stencil: false,
		powerPreference: "high-performance",
	});
	if (!gl) return null;

	const vs = compile(gl, gl.VERTEX_SHADER, VERT);
	const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
	if (!vs || !fs) return null;

	const prog = gl.createProgram();
	gl.attachShader(prog, vs);
	gl.attachShader(prog, fs);
	gl.linkProgram(prog);
	if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
		console.error(gl.getProgramInfoLog(prog));
		return null;
	}

	const buf = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, buf);
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	const loc = gl.getAttribLocation(prog, "a_pos");
	gl.enableVertexAttribArray(loc);
	gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
	gl.useProgram(prog);

	const tex = gl.createTexture();
	gl.activeTexture(gl.TEXTURE0);
	gl.bindTexture(gl.TEXTURE_2D, tex);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
	gl.uniform1i(gl.getUniformLocation(prog, "u_atlas"), 0);

	return {
		gl,
		tex,
		uRes: gl.getUniformLocation(prog, "u_res"),
		uDpr: gl.getUniformLocation(prog, "u_dpr"),
		uCellPx: gl.getUniformLocation(prog, "u_cellPx"),
		uGlyphCount: gl.getUniformLocation(prog, "u_glyphCount"),
		uPRect: gl.getUniformLocation(prog, "u_pRect"),
		uClear0: gl.getUniformLocation(prog, "u_clear0"),
		uClear1: gl.getUniformLocation(prog, "u_clear1"),
		uClear2: gl.getUniformLocation(prog, "u_clear2"),
		uLight: gl.getUniformLocation(prog, "u_light"),
		uIntensity: gl.getUniformLocation(prog, "u_intensity"),
	};
}

// ---------------------------------------------------------------- Canvas 2D ASCII fallback

const P_BLOCKS = [
	[0.35, 0.0, 1.0, 0.3],
	[0.7, 0.3, 1.0, 0.65],
	[0.0, 0.35, 0.3, 0.65],
	[0.35, 0.35, 0.65, 0.65],
	[0.35, 0.7, 0.65, 1.0],
];

function inMark2D(rx, ry) {
	for (const [x0, y0, x1, y1] of P_BLOCKS) {
		if (rx >= x0 && rx <= x1 && ry >= y0 && ry <= y1) return true;
	}
	return false;
}

function hitBlock2D(rx, ry, dx, dy) {
	const invX = 1 / (Math.abs(dx) < 1e-6 ? (dx < 0 ? -1e-6 : 1e-6) : dx);
	const invY = 1 / (Math.abs(dy) < 1e-6 ? (dy < 0 ? -1e-6 : 1e-6) : dy);
	for (const [x0, y0, x1, y1] of P_BLOCKS) {
		const tx0 = (x0 - rx) * invX;
		const tx1 = (x1 - rx) * invX;
		const ty0 = (y0 - ry) * invY;
		const ty1 = (y1 - ry) * invY;
		const tmin = Math.max(Math.min(tx0, tx1), Math.min(ty0, ty1));
		const tmax = Math.min(Math.max(tx0, tx1), Math.max(ty0, ty1));
		if (tmin < tmax && tmax > 0.0005 && tmin < 0.86) return true;
	}
	return false;
}

function drawFallback(ctx, w, h, dpr, rect, clears, lx, ly, intensity) {
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.fillStyle = "#f4f4f2";
	ctx.fillRect(0, 0, w, h);
	ctx.font = `500 ${CELL_H}px "JetBrains Mono", ui-monospace, monospace`;
	ctx.textAlign = "center";
	ctx.textBaseline = "alphabetic";
	const m = ctx.measureText("█");
	const yOff = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) * 0.5;
	const [px, py, pw, ph] = rect;
	const Lx = (lx - px) / pw;
	const Ly = (ly - py) / ph;
	const cols = Math.ceil(w / CELL_W);
	const rows = Math.ceil(h / CELL_H);
	const maxShadow = RAMP.length - 2;
	for (let r = 0; r < rows; r++) {
		const cy = (r + 0.5) * CELL_H;
		const roy = (cy - py) / ph;
		for (let c = 0; c < cols; c++) {
			const cx = (c + 0.5) * CELL_W;
			if (clears.some(([x0, y0, x1, y1]) => cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1)) continue;
			const rox = (cx - px) / pw;
			if (inMark2D(rox, roy)) {
				ctx.fillStyle = "#141414";
				ctx.fillText(RAMP[RAMP.length - 1], cx, cy + yOff);
				continue;
			}
			if (!hitBlock2D(rox, roy, Lx - rox, Ly - roy)) continue;
			const distP = Math.hypot(rox - 0.5, roy - 0.5);
			const far = Math.min(1, Math.max(0, (distP - 0.35) / 2.85));
			const density = (0.94 - far * 0.70) * intensity;
			if (density < 0.055) continue;
			const idx = Math.min(maxShadow, Math.round(density * maxShadow));
			const ch = RAMP[idx];
			if (ch === " ") continue;
			ctx.fillStyle = `rgba(20, 20, 20, ${(0.28 + density * 0.44).toFixed(2)})`;
			ctx.fillText(ch, cx, cy + yOff);
		}
	}
}

// ---------------------------------------------------------------- state & animation loop

const corners = [...document.querySelectorAll(".corner")];
const gpu = initWebGL();
const ctx2d = gpu ? null : canvas.getContext("2d");

let W = innerWidth;
let H = innerHeight;
let dpr = Math.min(2, devicePixelRatio || 1);
let cellPxW = Math.round(CELL_W * dpr);
let cellPxH = Math.round(CELL_H * dpr);
let pRect = [0, 0, 240, 240];
let clearRects = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
let atlasDpr = 0;

function measureLayout() {
	// Snap the PMNDRE P to exact (3k + 2) ASCII cells in both axes so every block
	// has uniform integer cell dimensions and every gap is a crisp 1-cell channel.
	const target = mark.getBoundingClientRect().width || Math.min(280, Math.max(168, Math.min(W, H) * 0.28));
	const cellCssW = cellPxW / dpr;
	const cellCssH = cellPxH / dpr;
	const kRows = Math.max(3, Math.round((target / cellCssH - 2) / 3));
	const pRows = 3 * kRows + 2;
	const pH = pRows * cellCssH;
	const kCols = Math.max(3, Math.round((pH / cellCssW - 2) / 3));
	const pCols = 3 * kCols + 2;
	const pW = pCols * cellCssW;
	const col0 = Math.round((W / cellCssW - pCols) * 0.5);
	const row0 = Math.round((H / cellCssH - pRows) * 0.5);
	pRect = [col0 * cellCssW, row0 * cellCssH, pW, pH];

	const padX = 12;
	const padY = 8;
	clearRects = [0, 1, 2].map((i) => {
		const el = corners[i];
		if (!el) return [0, 0, 0, 0];
		const r = el.getBoundingClientRect();
		return [r.left - padX, r.top - padY, r.right + padX, r.bottom + padY];
	});
}

function uploadAtlas(force = false) {
	if (!gpu) return;
	if (!force && atlasDpr === dpr) return;
	atlasDpr = dpr;
	const atlas = makeAtlasCanvas(cellPxW, cellPxH, dpr);
	const { gl, tex } = gpu;
	gl.activeTexture(gl.TEXTURE0);
	gl.bindTexture(gl.TEXTURE_2D, tex);
	gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
}

// Autonomous light orbit until pointer takes over; gently resumes if pointer leaves window.
let mode = "auto";
let target = { x: W * 0.76, y: H * 0.22 };
let light = { x: target.x, y: target.y };
let startTime = performance.now();
let lastTime = startTime;
let orbitPhase = -0.68;

function resize() {
	W = innerWidth;
	H = innerHeight;
	dpr = Math.min(2, devicePixelRatio || 1);
	cellPxW = Math.max(6, Math.round(CELL_W * dpr));
	cellPxH = Math.max(10, Math.round(CELL_H * dpr));
	const cw = Math.round(W * dpr);
	const ch = Math.round(H * dpr);
	if (canvas.width !== cw || canvas.height !== ch) {
		canvas.width = cw;
		canvas.height = ch;
	}
	if (gpu) {
		gpu.gl.viewport(0, 0, cw, ch);
		uploadAtlas();
	}
	measureLayout();
}

resize();
addEventListener("resize", resize);
if (document.fonts && document.fonts.ready) {
	document.fonts.ready.then(() => {
		measureLayout();
		uploadAtlas(true);
	});
}

function setPointer(e) {
	mode = "pointer";
	target.x = e.clientX;
	target.y = e.clientY;
}

addEventListener("pointermove", setPointer, { passive: true });
addEventListener("pointerdown", setPointer, { passive: true });
document.addEventListener("pointerleave", () => {
	if (!reduce) mode = "auto";
});

function smoothstep(t) {
	const c = Math.max(0, Math.min(1, t));
	return c * c * (3 - 2 * c);
}

function frame(now) {
	const dt = Math.min(0.05, (now - lastTime) / 1000);
	lastTime = now;

	if (mode === "auto") {
		if (!reduce) orbitPhase += dt * 0.24;
		const rx = Math.min(W * 0.34, Math.max(pRect[2] * 1.45, 220));
		const ry = Math.min(H * 0.32, Math.max(pRect[3] * 1.35, 190));
		target.x = W * 0.5 + Math.cos(orbitPhase) * rx;
		target.y = H * 0.5 + Math.sin(orbitPhase) * ry;
	}

	const follow = reduce ? 1 : 1 - Math.exp(-dt * (mode === "pointer" ? 11.0 : 3.5));
	light.x += (target.x - light.x) * follow;
	light.y += (target.y - light.y) * follow;

	const intensity = reduce ? 1 : smoothstep((now - startTime) / 1100);

	if (gpu) {
		const { gl } = gpu;
		gl.uniform2f(gpu.uRes, canvas.width, canvas.height);
		gl.uniform1f(gpu.uDpr, dpr);
		gl.uniform2f(gpu.uCellPx, cellPxW, cellPxH);
		gl.uniform1f(gpu.uGlyphCount, RAMP.length);
		gl.uniform4fv(gpu.uPRect, pRect);
		gl.uniform4fv(gpu.uClear0, clearRects[0]);
		gl.uniform4fv(gpu.uClear1, clearRects[1]);
		gl.uniform4fv(gpu.uClear2, clearRects[2]);
		gl.uniform2f(gpu.uLight, light.x, light.y);
		gl.uniform1f(gpu.uIntensity, intensity);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	} else if (ctx2d) {
		drawFallback(ctx2d, W, H, dpr, pRect, clearRects, light.x, light.y, intensity);
	}

	requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

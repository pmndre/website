// PMNDRE — physical 2.5D WebGL area-light & soft-shadow simulation around the multi-faceted P.

const canvas = document.getElementById("light");
const mark = document.getElementById("mark");
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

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
uniform vec4 u_pRect;    // (left, top, size, 0) in CSS px
uniform vec2 u_light;    // light position in CSS px
uniform float u_intensity;

// Interleaved gradient noise for banding-free dithering & sub-bin jitter.
float ign(vec2 p) {
	return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

// 2D signed distance to an axis-aligned box [bmin, bmax].
float sdBox(vec2 p, vec2 bmin, vec2 bmax) {
	vec2 c = 0.5 * (bmin + bmax);
	vec2 h = 0.5 * (bmax - bmin);
	vec2 d = abs(p - c) - h;
	return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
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

// Visibility of a single 2.5D ray from floor point ro to light sample (ro + rd, z = z_L).
// Every piece of the P is treated as a solid opaque block of uniform height.
float traceRay(vec2 ro, vec2 invRd) {
	const float T_H = 0.86;
	// Early out against P's outer bounding box.
	if (!hits(hitBox(ro, invRd, vec2(-0.002), vec2(1.002)), T_H)) return 1.0;

	// Piece d: top-right L block (two rectangles)
	if (hits(hitBox(ro, invRd, vec2(0.35, 0.00), vec2(1.00, 0.30)), T_H)) return 0.0;
	if (hits(hitBox(ro, invRd, vec2(0.70, 0.30), vec2(1.00, 0.65)), T_H)) return 0.0;

	// Piece c: left block
	if (hits(hitBox(ro, invRd, vec2(0.00, 0.35), vec2(0.30, 0.65)), T_H)) return 0.0;

	// Piece b: center block
	if (hits(hitBox(ro, invRd, vec2(0.35, 0.35), vec2(0.65, 0.65)), T_H)) return 0.0;

	// Piece a: bottom block
	if (hits(hitBox(ro, invRd, vec2(0.35, 0.70), vec2(0.65, 1.00)), T_H)) return 0.0;

	return 1.0;
}

void main() {
	// Fragment coordinate in CSS pixels (origin top-left).
	vec2 fragCss = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y) / u_dpr;
	vec2 pOrigin = u_pRect.xy;
	float pSize = max(u_pRect.z, 1.0);

	// Normalized P-space coordinates.
	vec2 ro = (fragCss - pOrigin) / pSize;
	vec2 L = (u_light - pOrigin) / pSize;

	vec2 toL = L - ro;
	float distP = length(toL);
	vec2 dir = distP > 1e-4 ? toL / distP : vec2(1.0, 0.0);
	vec2 perp = vec2(-dir.y, dir.x);

	// Area-light integration across a physical circular disk light of radius R_LIGHT.
	const int SAMPLES = 40;
	const float R_LIGHT = 0.115;
	float jitter = (ign(gl_FragCoord.xy) - 0.5) * 0.75;

	float visSum = 0.0;
	float wSum = 0.0;

	for (int i = 0; i < SAMPLES; i++) {
		float fi = (float(i) + 0.5 + jitter) / float(SAMPLES);
		float u = clamp(fi * 2.0 - 1.0, -0.999, 0.999);
		// Exact 1D chord weight of a uniform 2D circular emitter.
		float w = sqrt(max(0.0, 1.0 - u * u));
		vec2 sampleL = L + perp * (u * R_LIGHT);
		vec2 rd = sampleL - ro;
		vec2 safeRd = vec2(
			abs(rd.x) < 1e-6 ? (rd.x < 0.0 ? -1e-6 : 1e-6) : rd.x,
			abs(rd.y) < 1e-6 ? (rd.y < 0.0 ? -1e-6 : 1e-6) : rd.y
		);
		float tr = traceRay(ro, 1.0 / safeRd);
		visSum += tr * w;
		wSum += w;
	}

	float vis = visSum / max(wSum, 1e-4);

	// Distance from P center (for subtle ambient room bounce in far shadows).
	float distFromP = length(ro - vec2(0.5));
	float farBounce = smoothstep(0.55, 3.6, distFromP);

	// Physical 2.5D irradiance falloff from hovering area light.
	float zH = pSize * 1.15;
	vec2 dCss = fragCss - u_light;
	float d2 = dot(dCss, dCss);
	float att = (zH * zH) / (d2 + zH * zH);
	float irradiance = pow(att, 0.52);

	// Subtle radiant bloom around the light source itself.
	float halo = exp(-sqrt(d2) / (pSize * 1.35)) * 0.065;
	float core = exp(-sqrt(d2) / (pSize * 0.28)) * 0.045;

	// Micro contact ambient occlusion where every block meets the paper.
	float sdD = min(
		sdBox(ro, vec2(0.35, 0.00), vec2(1.00, 0.30)),
		sdBox(ro, vec2(0.70, 0.30), vec2(1.00, 0.65))
	);
	float sdC = sdBox(ro, vec2(0.00, 0.35), vec2(0.30, 0.65));
	float sdB = sdBox(ro, vec2(0.35, 0.35), vec2(0.65, 0.65));
	float sdA = sdBox(ro, vec2(0.35, 0.70), vec2(0.65, 1.00));
	float sdAll = min(min(sdD, sdC), min(sdB, sdA)) * pSize;
	float contactAO = mix(0.945, 1.0, smoothstep(0.0, 12.0, max(sdAll, 0.0)));

	// Compose museum-grade off-white daylight & soft architectural shadows.
	vec3 paperBase   = vec3(0.953, 0.953, 0.945); // #f3f3f1 off-white
	vec3 shadowNear  = vec3(0.812, 0.814, 0.812); // crisp neutral-cool stone umbra
	vec3 shadowFar   = vec3(0.888, 0.889, 0.885); // ambient-filled distant shadow
	vec3 shadowCol   = mix(shadowNear, shadowFar, farBounce);

	// Direct light slightly warms & lifts the lit surface; shadow deepens near light where contrast peaks.
	float shadowStrength = mix(0.68, 1.0, smoothstep(0.04, 0.65, irradiance));
	float effectiveVis = mix(1.0, vis, shadowStrength * u_intensity);

	vec3 litSurface = paperBase + vec3(0.038, 0.037, 0.033) * irradiance * u_intensity;
	vec3 col = mix(shadowCol, litSurface, effectiveVis);

	// Apply airy volumetric halo & subtle light shaft boost in directly lit regions.
	float shaftBoost = vis * (halo + core) * u_intensity;
	col += vec3(1.0, 0.998, 0.990) * shaftBoost;
	col += vec3(0.99, 0.99, 0.985) * (halo * 0.35 * u_intensity);

	// Contact occlusion grounds the P on the paper.
	col *= mix(1.0, contactAO, u_intensity);

	// Subtle 1-LSB IGN dithering prevents 8-bit banding across soft off-white gradients.
	col += (ign(gl_FragCoord.xy + 17.0) - 0.5) / 255.0;

	gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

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

	return {
		gl,
		uRes: gl.getUniformLocation(prog, "u_res"),
		uDpr: gl.getUniformLocation(prog, "u_dpr"),
		uPRect: gl.getUniformLocation(prog, "u_pRect"),
		uLight: gl.getUniformLocation(prog, "u_light"),
		uIntensity: gl.getUniformLocation(prog, "u_intensity"),
	};
}

// ---------------------------------------------------------------- Canvas 2D fallback (if WebGL unavailable)

const P_BLOCKS = [
	[0.35, 0.0, 0.65, 0.3],
	[0.7, 0.3, 0.3, 0.35],
	[0.0, 0.35, 0.3, 0.3],
	[0.35, 0.35, 0.3, 0.3],
	[0.35, 0.7, 0.3, 0.3],
];

function drawFallback(ctx, w, h, dpr, rect, lx, ly, intensity) {
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.fillStyle = "#f4f4f2";
	ctx.fillRect(0, 0, w, h);
	ctx.save();
	ctx.globalAlpha = 0.24 * intensity;
	ctx.fillStyle = "#8a8a86";
	const far = Math.hypot(w, h) * 2.5;
	for (const [bx, by, bw, bh] of P_BLOCKS) {
		const x0 = rect.left + bx * rect.width;
		const y0 = rect.top + by * rect.height;
		const x1 = x0 + bw * rect.width;
		const y1 = y0 + bh * rect.height;
		const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
		for (let i = 0; i < 4; i++) {
			const [ax, ay] = pts[i];
			const [cx, cy] = pts[(i + 1) % 4];
			const fa = Math.hypot(ax - lx, ay - ly) || 1;
			const fb = Math.hypot(cx - lx, cy - ly) || 1;
			ctx.beginPath();
			ctx.moveTo(ax, ay);
			ctx.lineTo(cx, cy);
			ctx.lineTo(cx + ((cx - lx) / fb) * far, cy + ((cy - ly) / fb) * far);
			ctx.lineTo(ax + ((ax - lx) / fa) * far, ay + ((ay - ly) / fa) * far);
			ctx.closePath();
			ctx.fill();
		}
	}
	ctx.restore();
}

// ---------------------------------------------------------------- state & animation loop

const gpu = initWebGL();
const ctx2d = gpu ? null : canvas.getContext("2d");

let W = innerWidth;
let H = innerHeight;
let dpr = Math.min(2, devicePixelRatio || 1);
let pRect = mark.getBoundingClientRect();

// Autonomous light orbit until pointer takes over; gently resumes if pointer leaves window.
let mode = "auto";
let target = { x: W * 0.76, y: H * 0.22 };
let light = { x: target.x, y: target.y };
let startTime = performance.now();
let lastTime = startTime;
let orbitPhase = -0.68; // Starts upper-right, sweeping gracefully around the P

function resize() {
	W = innerWidth;
	H = innerHeight;
	dpr = Math.min(2, devicePixelRatio || 1);
	const cw = Math.round(W * dpr);
	const ch = Math.round(H * dpr);
	if (canvas.width !== cw || canvas.height !== ch) {
		canvas.width = cw;
		canvas.height = ch;
	}
	if (gpu) gpu.gl.viewport(0, 0, cw, ch);
	pRect = mark.getBoundingClientRect();
}

resize();
addEventListener("resize", resize);
if (document.fonts && document.fonts.ready) {
	document.fonts.ready.then(() => {
		pRect = mark.getBoundingClientRect();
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
		const rx = Math.min(W * 0.34, Math.max(pRect.width * 1.45, 220));
		const ry = Math.min(H * 0.32, Math.max(pRect.height * 1.35, 190));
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
		gl.uniform4f(gpu.uPRect, pRect.left, pRect.top, pRect.width, 0);
		gl.uniform2f(gpu.uLight, light.x, light.y);
		gl.uniform1f(gpu.uIntensity, intensity);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	} else if (ctx2d) {
		drawFallback(ctx2d, W, H, dpr, pRect, light.x, light.y, intensity);
	}

	requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

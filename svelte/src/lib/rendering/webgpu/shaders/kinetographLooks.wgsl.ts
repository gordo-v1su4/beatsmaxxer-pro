/** Adapted from Kinetograph examples/launch/looks.ts, revision
 * 86f44c84d3ce7ab460953dbf97c2d29fb0c7ca2f.
 * Copyright 2026 Sanat Gupta. SPDX-License-Identifier: Apache-2.0
 * Changes: sampleSource bindings, normalized full-frame geometry, musical
 * trigger envelope, restrained rack controls and deterministic transport time.
 * License and original NOTICE: static/licenses/kinetograph/.
 * No engine, textures or runtime resources are imported by these looks.
 */
export const WGSL_KINETOGRAPH_LOOKS = /* wgsl */ `
fn kinetographHash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453);
}

// Reference-pixel space keeps the look stable across preview/output sizes.
fn kinetographSample(px: vec2f) -> vec3f {
  return sampleSource(clamp(px / vec2f(1280.0, 720.0), vec2f(0.0), vec2f(1.0)));
}

fn effectKinetographCrt(uv: vec2f) -> vec3f {
  let size = vec2f(1280.0, 720.0);
  let px = uv * size;
  let f = u.positionSeconds;
  let hit = u.p3 * beatPulse(6.0);
  var q = uv * 2.0 - vec2f(1.0);
  q *= 1.0 + (u.p0 * 0.1 + hit * 0.015) * dot(q, q);
  let rr = 0.08;
  let d = length(max(abs(q) - vec2f(1.0 - rr), vec2f(0.0))) - rr;
  let face = 1.0 - smoothstep(-0.006, 0.0, d);
  let src = (q * 0.5 + vec2f(0.5)) * size;
  let cv = vec2f(u.p1 * 2.666667 * (1.0 + 2.0 * abs(q.x)), 0.0);
  var col = vec3f(kinetographSample(src + cv).r, kinetographSample(src).g, kinetographSample(src - cv).b);
  let soft = (kinetographSample(src + vec2f(0.0, 2.5)) + kinetographSample(src - vec2f(0.0, 2.5))) * 0.5;
  col = mix(col, max(col, soft), 0.35);
  let w = sin(3.14159265 * fract(src.y / 3.0));
  let lum = dot(col, vec3f(0.2126, 0.7152, 0.0722));
  let beam = mix(0.15 + 1.7 * w * w, 1.0, clamp(lum * 0.6, 0.0, 0.5));
  col *= mix(1.0, beam, u.p2 * 0.7);
  let k = u32(floor(px.x)) % 3u;
  var grille = vec3f(0.72);
  if (k == 0u) { grille.x = 1.45; } else if (k == 1u) { grille.y = 1.45; } else { grille.z = 1.45; }
  col *= mix(vec3f(1.0), grille, u.p2 * 0.3);
  col *= 1.0 + 0.03 * sin(f * 2.3) + 0.02 * sin(f * 0.71 + 1.0) + hit * 0.04;
  let barAt = fract(src.y / size.y - f * 0.011);
  let bar = smoothstep(0.0, 0.18, barAt) * (1.0 - smoothstep(0.18, 0.3, barAt));
  col *= 1.0 + 0.07 * bar;
  col += vec3f((kinetographHash(floor(px / 2.0) + vec2f(f * 7.13, f * 3.71)) - 0.5) * u.p2 * 0.016);
  col *= 1.0 - 0.45 * pow(dot(q, q) * 0.5, 1.6);
  let reflection = 1.0 - smoothstep(0.0, 0.7, length(q - vec2f(-0.55, -0.6)));
  let glass = vec3f(0.004, 0.005, 0.0045) + vec3f(0.012) * reflection;
  return (max(col, vec3f(0.0)) + glass * 0.5) * face;
}

fn effectKinetographTape(uv: vec2f) -> vec3f {
  let size = vec2f(1280.0, 720.0);
  let px = uv * size;
  let f = u.positionSeconds;
  let row = floor(px.y / 2.0);
  let hit = u.p3 * beatPulse(6.0);
  let tracking = u.p0 + hit * 0.3;
  var dx = (kinetographHash(vec2f(row, f)) - 0.5) * tracking * 2.0
    + sin(px.y * 0.013 + f * 0.6) * tracking * 2.285714;
  let band = fract(0.8 + f * 0.018) * (size.y + 200.0) - 100.0;
  let inband = 1.0 - smoothstep(0.0, 30.0, abs(px.y - band));
  let track = tracking * 0.171429;
  dx += inband * (kinetographHash(vec2f(row * 0.37, floor(f / 2.0))) - 0.25) * 70.0 * track;
  let hs = smoothstep(size.y - 26.0, size.y - 6.0, px.y);
  dx += hs * (14.0 + 28.0 * kinetographHash(vec2f(row, f * 0.5))) * min(tracking / 0.35, 1.0);
  let p = px + vec2f(dx, 0.0);
  let sharp = (kinetographSample(p) * 2.0 + kinetographSample(p + vec2f(1.6, 0.0)) + kinetographSample(p - vec2f(1.6, 0.0))) * 0.25;
  var ch = vec3f(0.0);
  for (var i = 0; i < 8; i = i + 1) {
    ch += kinetographSample(p + vec2f(u.p1 * (5.0 + 20.0 * (f32(i) / 7.0 - 0.5)), 0.0));
  }
  ch /= 8.0;
  let y = dot(sharp, vec3f(0.299, 0.587, 0.114));
  let saturation = 1.0 - u.p1 * 0.125;
  let ci = dot(ch, vec3f(0.596, -0.274, -0.322)) * saturation;
  let cq = dot(ch, vec3f(0.211, -0.523, 0.312)) * saturation;
  var col = vec3f(y + 0.956 * ci + 0.621 * cq, y - 0.272 * ci - 0.647 * cq, y - 1.106 * ci + 1.703 * cq);
  col += vec3f((kinetographHash(px + vec2f(f * 3.1, f * 1.7)) - 0.5) * u.p2 * 0.06);
  col += vec3f(inband * kinetographHash(vec2f(px.x * 0.05, row + f)) * 0.25 * track);
  let drop = step(1.0 - u.p2 * 0.002, kinetographHash(vec2f(row, floor(f))))
    * step(kinetographHash(vec2f(row + 1.0, f)) * size.x, px.x)
    * step(px.x, kinetographHash(vec2f(row + 2.0, f)) * size.x + 240.0);
  col = mix(col, vec3f(0.9), drop * 0.8);
  return max(col * 0.9 + vec3f(0.018, 0.014, 0.022), vec3f(0.0));
}
`;

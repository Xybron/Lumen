// A total eclipse. The light gathers above and below, away from the words.
// bloom: 0.26
vec3 scene(vec2 uv, vec2 p) {
  float r = length(p), a = atan(p.y, p.x), radius = .435, d = r - radius;
  float top = pow(.5 + .5 * cos(a - 1.98), 5.), base = pow(.5 + .5 * cos(a + 1.22), 4.);
  float lit = .045 + top + .42 * base, outside = max(d, 0.), inside = max(-d, 0.);
  float stream = 1. + .62 * fbm(vec2(cos(a), sin(a)) * 3.1 + vec2(r * .9, 4.), 5) + .30 * noise(vec2(a * 10., r * 1.6));
  vec3 c = mixc(hex(0x060b20), hex(0x010208), smoothstep(.25, 1., r));
  float out1 = smoothstep(-.003, .002, d);
  c += (hex(0x1f50ff) * .55 * exp(-outside / .20) * stream + hex(0x58a6ff) * .62 * exp(-outside / .062) * stream + hex(0xd6e9ff) * .8 * exp(-outside / .012)) * (top + .05) * out1;
  c += (hex(0x6a2cff) * .62 * exp(-outside / .17) * stream + hex(0xc08bff) * .42 * exp(-outside / .035)) * base * out1;
  c += (hex(0x3b7dff) * .34 * exp(-inside / .018) + hex(0x1737a8) * .16 * exp(-inside / .08)) * (top + .3 * base) * step(d, 0.);
  c += hex(0xffffff) * 1.5 * gauss(d, .0030) * lit;
  // One bright bead where the sun is about to return.
  c += hex(0xeaf3ff) * 1.1 * gauss(length(p - radius * vec2(cos(1.98), sin(1.98))), .020);
  return c;
}

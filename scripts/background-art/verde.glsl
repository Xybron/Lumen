// Polished green marble with fine gold veins.
// bloom: 0.05
// A vein is a line whose height wanders, so it never loops back on itself.
float height(float x, float at, float seed, float wander) {
  return at + wander * (.95 * noise(vec2(x * 1.05 + seed, seed)) + .34 * noise(vec2(x * 3.1 + seed, seed + 4.)) + .15 * noise(vec2(x * 7.9 + seed, seed + 8.)) + .06 * noise(vec2(x * 21. + seed, seed + 2.)));
}
float vein(vec2 q, float at, float seed, float wander) {
  float y = height(q.x, at, seed, wander), slope = (height(q.x + .004, at, seed, wander) - y) / .004;
  return abs(q.y - y) / sqrt(1. + slope * slope);
}
vec3 scene(vec2 uv, vec2 p) {
  vec2 q = rot(.66) * p * vec2(.62, 1.32);
  vec2 w = q + .42 * vec2(fbm(q * 1.35 + 7., 6), fbm(q * 1.35 + 17., 6)); float cloud = .47 + 1.05 * fbm(w * 2.3, 8), streaks = .47 + .9 * fbm(w * vec2(1.6, 9.) + 60., 7);
  vec3 c = ramp(.70 * cloud + .30 * streaks, hex(0x010a08), hex(0x05291f), hex(0x0c4c3a), hex(0x2c8468));
  float mist = smoothstep(.10, .75, .5 + fbm(w * 3.1 + 80., 8)); c = mix(c, hex(0x5fae90) * .36, .22 * mist * mist);
  vec2 g = rot(.58) * p;
  // Pale calcite threads, then the gold: two long veins, each with finer company.
  float pale = 0., gold = 0.;
  for (int i = 0; i < 7; i++) { float k = float(i); pale = max(pale, (.30 + .30 * hash(k + 3.)) * smoothstep(.0026, .0, vein(g, -.95 + .31 * k + .1 * hash(k + 9.), 11. + 7.3 * k, .22)) * smoothstep(-.25, .35, noise(vec2(g.x * 1.7 + 5. * k, k * 3.)))); }
  c = mix(c, hex(0xa9d8c0) * .42, pale);
  float at[8] = float[8](-.56, -.50, -.47, .43, .49, .54, .60, -.05); float weight[8] = float[8](1., .45, .30, .85, .5, 1., .3, .22);
  for (int i = 0; i < 8; i++) {
    float k = float(i), swell = smoothstep(-.4, .6, noise(vec2(g.x * 2.6 + 9. * k, 4. + k))), width = (.0007 + .0036 * swell) * weight[i];
    gold = max(gold, smoothstep(width + .0009, width * .35, vein(g, at[i], 20. + (i < 3 ? 0. : 31.) + .55 * k, .26)) * mix(.55, 1., weight[i]) * smoothstep(-.55, -.05, noise(vec2(g.x * 1.3 + 3. * k, 60. + k))));
  }
  float shine = .5 + .5 * sin(q.x * 7. + q.y * 4. + 5. * noise(q * 2.4)), grit = .84 + .26 * noise(p * 190.);
  c = mix(c, mixc(hex(0x8a5a1a), hex(0xffdf9c), shine) * .84 * grit, clamp(gold, 0., 1.));
  c += hex(0xd8fff0) * .022 * smoothstep(.55, .0, abs(p.x * .8 + p.y * .75 + .52)) * smoothstep(-.6, .5, p.y);
  return c * mix(.50, 1., smoothstep(.05, .85, length((p - vec2(.02, .0)) * vec2(.75, 1.15))));
}

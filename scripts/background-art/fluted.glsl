// Sunset colour behind ribbed glass.
// bloom: 0.10
// grain: 3
vec3 field(vec2 p) {
  p += .05 * vec2(noise(p * 1.6 + 4.), noise(p * 1.6 + 15.));
  vec3 c = toLab(hex(0x0b0714)); float total = 1.;
  vec4 blob[6] = vec4[6](vec4(.55, -.30, .34, 3.2), vec4(.86, .22, .36, 2.6), vec4(.30, -.62, .30, 3.), vec4(-.66, -.52, .42, 2.8), vec4(-.90, .30, .36, 2.4), vec4(-.05, .62, .34, 1.6));
  vec3 tint[6] = vec3[6](hex(0xff4d1c), hex(0xd81b72), hex(0xffa04d), hex(0x6a1fc0), hex(0x1d2a9a), hex(0x3a0f5a));
  for (int i = 0; i < 6; i++) { float g = blob[i].w * gauss(length((p - blob[i].xy) * vec2(1., .9)), blob[i].z); c += toLab(tint[i]) * g; total += g; }
  return fromLab(c / total);
}
vec3 scene(vec2 uv, vec2 p) {
  const float ribs = 15.; float x = p.x * ribs, i = floor(x), u = fract(x) - .5;
  // Every rib is a small lens: it squeezes a wide slice of the colour behind it.
  float bend = asin(clamp(u * 1.96, -1., 1.)) / PI;
  vec2 at = vec2((i + .5) / ribs + bend * .34, p.y + .012 * bend);
  vec3 c = field(at) * (1. - .42 * pow(abs(u) * 2., 3.5));
  float rim = smoothstep(.40, .485, u) * smoothstep(.5, .488, u), lip = smoothstep(-.5, -.47, u) * smoothstep(-.42, -.46, u);
  c += c * 1.1 * rim + c * .35 * lip + hex(0xffffff) * .012 * rim;
  return c * mix(.60, 1., smoothstep(.08, .8, length((p - vec2(-.12, .08)) * vec2(.8, 1.05))));
}

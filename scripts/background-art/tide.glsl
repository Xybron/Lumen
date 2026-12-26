// Broad overlapping swells, light resting on every crest.
// bloom: 0.12
float crest(float x, float k) {
  return mix(.36, -.52, k) + (.115 - .03 * k) * sin(x * (1.7 + .35 * k) + 1.1 + k * 7.3) + .05 * sin(x * 3.6 - k * 11.7 + 2.) + .10 * (k - .5) * x;
}
vec3 scene(vec2 uv, vec2 p) {
  vec3 c = mixc(hex(0x031a30), hex(0x01060f), smoothstep(.10, .5, p.y));
  c += hex(0x0f6f9a) * .16 * gauss(length((p - vec2(.55, .42)) * vec2(.7, 1.)), .5);
  const int N = 7;
  for (int i = 0; i < N; i++) {
    float k = float(i) / float(N - 1), y = crest(p.x, k), slope = (crest(p.x + .002, k) - crest(p.x - .002, k)) / .004;
    float d = (y - p.y) / sqrt(1. + slope * slope);
    // Each swell drops a soft shadow on the one behind it.
    c *= 1. - .62 * exp(-max(-d, 0.) / .055) * step(d, 0.);
    float light = .5 + .5 * sin(p.x * 1.5 + k * 5. + 1.2);
    vec3 body = mixc(ramp(k, hex(0x0a5c86), hex(0x0a4a86), hex(0x083a78)), hex(0x020c1c), 1. - exp(-max(d, 0.) / (.17 + .06 * light)));
    body += hex(0x2fd6e0) * .34 * exp(-max(d, 0.) / .032) * light + hex(0xd4fff6) * .30 * exp(-max(d, 0.) / .0045) * light * light;
    c = mix(c, body, smoothstep(-.0011, .0011, d));
  }
  return c * (1. - .28 * smoothstep(.5, 1.05, length(p * vec2(.9, 1.3))));
}

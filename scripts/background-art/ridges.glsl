// Mountains in morning mist.
// bloom: 0.14
float ridge(float x, float seed, float scale, float rough) {
  float s = 0., a = .5, f = scale;
  for (int i = 0; i < 7; i++) { float n = noise(vec2(x * f + seed * 13.7, seed * 5.1 + float(i) * 3.)); s += a * (i < 3 ? 1. - 1.7 * abs(n) : n * 1.1); a *= rough; f *= 2.05; }
  return s;
}
vec3 scene(vec2 uv, vec2 p) {
  vec3 c = ramp(smoothstep(-.12, .52, p.y), hex(0xc0705e), hex(0x4a4a86), hex(0x0c1436)) * mix(.52, .55, uv.y);
  c += hex(0xffb27a) * .30 * gauss(length((p - vec2(.34, -.03)) * vec2(.55, 1.5)), .22);
  const int N = 7;
  for (int i = 0; i < N; i++) {
    float k = float(i) / float(N - 1);
    float y = mix(.055, -.47, pow(k, .92)) + mix(.085, .16, k) * (ridge(p.x + float(i) * 3.3, float(i) + 2., mix(1.5, 1.05, k), .47) - .55);
    float d = y - p.y, haze = exp(-max(d, 0.) / mix(.10, .17, k));
    vec3 near = ramp(k, hex(0x4d4a7c), hex(0x1b2a52), hex(0x030712)), mist = ramp(k, hex(0x8a6a84), hex(0x2f4470), hex(0x0b1730));
    vec3 body = mixc(mist, near, .22 + .78 * haze) * mix(.60, .92, k);
    body += hex(0xffa678) * .055 * (1. - k) * (1. - k) * exp(-max(d, 0.) / .010) * gauss(p.x - .34, .42);
    c = mix(c, body, smoothstep(-.0010, .0010, d));
  }
  return c * mix(.80, 1., smoothstep(.06, .66, length(p * vec2(.62, 1.35))));
}

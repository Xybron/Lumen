// A sheet of light folding over itself; the folds glow where it overlaps.
// bloom: 0.20
vec3 scene(vec2 uv, vec2 p) {
  vec2 q = rot(.20) * p; vec3 c = vec3(0.);
  const int N = 260;
  for (int i = 0; i < N; i++) {
    float s = float(i) / float(N - 1);
    float y = .19 * sin(q.x * 2.1 + s * 2.6 + .4) + .11 * sin(q.x * 3.7 - s * 3.4 + 2.1) + .055 * sin(q.x * 6.1 + s * 5.2 + 4.)
      + (s - .5) * (.34 + .16 * sin(q.x * 1.3 + 1.)) - .10;
    float w = .0034 + .0055 * abs(s - .5);
    c += ramp(s, hex(0x19d3ff), hex(0x3a5bff), hex(0x9a3dff), hex(0xff4fa8)) * exp(-sq((q.y - y) / w));
  }
  c *= .034;
  float ends = smoothstep(1.15, .25, abs(q.x + .05));
  vec3 base = mixc(hex(0x070a22), hex(0x020208), smoothstep(-.4, .5, p.y));
  base += hex(0x2a2cc0) * .12 * gauss(q.y + .10, .34) + hex(0x7a1fa0) * .08 * gauss(length(p - vec2(.6, -.2)), .5);
  return base + c * mix(.35, 1., ends);
}

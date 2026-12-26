// White light breaking into colour where it grazes a dark wall.
// bloom: 0.26
vec3 streak(vec2 p, vec2 centre, float radius, float width, float split, float at, float reach) {
  vec2 v = p - centre; float r = length(v) - radius, a = atan(v.y, v.x); vec3 c = vec3(0.), total = vec3(0.);
  // Each colour lands slightly further out. Where they overlap it stays white.
  const int N = 24;
  for (int i = 0; i < N; i++) { float t = (float(i) + .5) / float(N); vec3 s = spectrum(t); total += s; float d = (r - (t - .5) * split) / width; c += s * exp(-pow(abs(d), 2.6)) * (.62 + .38 * smoothstep(-1., 1., d)); }
  return c / total * gauss(a - at, reach);
}
vec3 scene(vec2 uv, vec2 p) {
  float wall = 1. + .16 * fbm(p * vec2(4., 5.), 5) + .03 * noise(p * 70.);
  vec3 c = mixc(hex(0x171a22), hex(0x050609), smoothstep(-.1, 1.25, length((p - vec2(-.70, .42)) * vec2(.85, 1.)))) * wall;
  vec2 q = p + .012 * vec2(noise(p * 2.2), noise(p * 2.2 + 8.));
  vec3 light = streak(q, vec2(-.56, 1.46), 1.90, .058, .150, -.66, .40) * .56;
  light += streak(q, vec2(-.66, 1.54), 2.10, .022, .070, -.70, .34) * .40;
  light += streak(q, vec2(-.34, 1.28), 1.56, .014, .040, -.56, .36) * .30;
  light += streak(q, vec2(-.89, 1.66), 2.48, .100, .170, -.64, .26) * .14;
  c += light * mix(.8, 1.15, wall - .5) * mix(.62, 1.25, smoothstep(.30, .95, length(p * vec2(.92, 1.25))));
  c += hex(0x5a6cff) * .045 * gauss(length(p - vec2(.62, -.34)), .55) + hex(0xff7a4a) * .018 * gauss(length(p - vec2(.2, .1)), .5);
  return c;
}

// Sunrise along the edge of a planet: deep space above, fire on the rim.
// bloom: 0.20
vec3 scene(vec2 uv, vec2 p) {
  vec2 centre = vec2(.10, -3.62); float radius = 3.25;
  float d = length(p - centre) - radius, a = max(d, 0.);
  float sun = gauss(p.x - .30, .50), wide = gauss(p.x - .22, 1.05);
  vec3 c = mixc(hex(0x0c1338), hex(0x03040d), smoothstep(-.30, .42, p.y));
  c += hex(0x2436e0) * .34 * exp(-a / .24) * (.25 + .75 * wide);
  c += hex(0x8a2fd0) * .34 * exp(-a / .135) * wide;
  c += hex(0xf0386a) * .55 * exp(-a / .070) * (.10 + .9 * sun) * wide;
  c += hex(0xff7a2e) * .95 * exp(-a / .034) * (.06 + sun);
  c += hex(0xffc58a) * 1.1 * exp(-a / .011) * (.10 + sun);
  c += hex(0xfff4e6) * 1.1 * exp(-a / .0035) * (.14 + 1.2 * sun);
  vec3 ground = hex(0x020309) + hex(0xb03a4a) * .16 * exp(d / .020) * sun + hex(0x2a3aa0) * .06 * exp(d / .05);
  return mix(ground, c, smoothstep(-.0012, .0012, d));
}

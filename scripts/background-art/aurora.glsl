// Northern lights standing over a dark horizon.
// bloom: 0.22
vec3 curtain(vec2 p, float seed, float base, float amp, float height, vec3 foot, vec3 mid, vec3 top) {
  float x = p.x + .10 * p.y;
  float y0 = base + amp * (noise(vec2(x * 1.15 + seed, seed * 3.7)) + .38 * noise(vec2(x * 2.9 + seed * 2.3, seed * 1.9)));
  float d = p.y - y0;
  float lean = x + .10 * d + .03 * noise(vec2(x * 4. + seed, d * 2.));
  float rays = .62 + .55 * noise(vec2(lean * 11. + seed * 5., d * .5 + seed));
  rays *= .80 + .34 * noise(vec2(lean * 34. + seed * 9., d * .7));
  float h = height * (.85 + .7 * noise(vec2(x * 1.9 + seed * 4., 7.)));
  float body = exp(-max(d, 0.) / h) * smoothstep(-.055, .02, d);
  float edge = gauss(d - .008, .022);
  vec3 tint = ramp(d / (h * 2.4), foot, mid, top);
  return tint * body * max(rays, 0.) + foot * edge * .24 * max(rays, 0.);
}
vec3 scene(vec2 uv, vec2 p) {
  vec3 c = mixc(hex(0x03222a), hex(0x02060f), smoothstep(-.45, .35, p.y));
  c += hex(0x0a3a4a) * .5 * gauss(p.y + .34, .20);
  c += .30 * curtain(p, 4.2, -.02, .16, .20, hex(0x1fbf9a), hex(0x1c6fae), hex(0x3c2a9a));
  c += .46 * curtain(p, 11.7, -.15, .20, .17, hex(0x4dffc0), hex(0x17a7a0), hex(0x5a35c8));
  c += .33 * curtain(p + vec2(.1, 0.), 23.1, -.27, .13, .12, hex(0x7dffb0), hex(0x14b89a), hex(0x2f4fd0));
  // Hills hold the bottom edge and give the light something to stand on.
  float hill = -.395 + .035 * noise(vec2(p.x * 2.1, 3.)) + .012 * noise(vec2(p.x * 7., 9.));
  c = mix(hex(0x01070a) + c * .05, c, smoothstep(-.004, .004, p.y - hill));
  c *= 1. - .35 * smoothstep(.55, .95, abs(p.x));
  return c * .80;
}

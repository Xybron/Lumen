// A river of stars and dust crossing the frame.
// bloom: 0.24
vec3 scene(vec2 uv, vec2 p) {
  vec2 q = rot(-.46) * (p - vec2(.05, .02)); vec2 w = q + .25 * vec2(fbm(q * 1.5 + 2., 6), fbm(q * 1.5 + 9., 6));
  float band = gauss(w.y, .20), cloud = clamp(.5 + .95 * fbm(w * 2.1 + 5., 8), 0., 1.4);
  float lanes = smoothstep(-.06, .30, fbm(vec2(w.x * 1.7, w.y * 4.2) + 31., 8) + .55 * abs(w.y));
  float core = gauss(length((w - vec2(.50, .0)) * vec2(.62, 1.7)), .40);
  vec3 c = mixc(hex(0x060b24), hex(0x02030b), smoothstep(-.5, .6, p.y + .2 * p.x));
  c += hex(0x2a49e0) * .30 * band * pow(cloud, 1.5) * lanes;
  c += hex(0x8f2fe0) * .40 * gauss(w.y, .15) * pow(cloud, 2.2) * lanes * (.30 + .70 * smoothstep(-.8, .5, w.x));
  c += hex(0xff4a86) * .62 * core * pow(cloud, 2.6) * lanes;
  c += hex(0xffc79a) * .80 * core * core * pow(cloud, 4.) * lanes;
  c += hex(0x12a6c0) * .085 * gauss(length(p - vec2(-.80, -.36)), .42) * cloud;
  for (int layer = 0; layer < 2; layer++) {
    float scale = 21. + 15. * float(layer); vec2 g = p * scale + 100. * float(layer); ivec2 cell = ivec2(floor(g));
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      ivec2 id = cell + ivec2(x, y); float r = hash(id * 3 + 17), chance = .90 - .22 * band; if (r < chance) continue;
      float power = pow((r - chance) / (1. - chance), 4.); vec2 at = vec2(id) + .5 + .8 * (vec2(hash(id + 71), hash(id + 131)) - .5);
      float s = length(g - at) / scale; vec3 tint = mixc(hex(0xffd2a0), hex(0xb8d2ff), hash(id + 211));
      c += tint * (.10 + .90 * power) * gauss(s, mix(.0011, .0021, power)) + tint * .10 * power * power * exp(-s / .009);
    }
  }
  return c;
}

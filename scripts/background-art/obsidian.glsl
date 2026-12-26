// Black satin: long folds with one cool light sliding along them.
// bloom: 0.18
float surface(vec2 p) {
  vec2 q = rot(-.40) * p; q += .17 * vec2(noise(q * 1.05 + 1.4), noise(q * 1.05 + 9.7));
  float f = q.y * 6.2 + 1.55 * noise(q * vec2(.66, 1.05) + 5.) + .50 * sin(q.x * 1.25 + .6);
  return .56 * sin(f) + .20 * sin(f * 2.05 + 1.1 + 1.3 * noise(q * vec2(1., 1.3) + 21.)) + .05 * sin(f * 4.1 + 2. * noise(q * 1.7 + 33.));
}
vec3 scene(vec2 uv, vec2 p) {
  float e = .0018, h = surface(p); vec2 g = vec2(surface(p + vec2(e, 0.)) - h, surface(p + vec2(0., e)) - h) / e;
  vec3 n = normalize(vec3(-g, 5.4)), half1 = normalize(normalize(vec3(-.42, .74, .52)) + vec3(0., 0., 1.)), back = normalize(normalize(vec3(.80, -.42, .42)) + vec3(0., 0., 1.));
  float s = max(dot(n, half1), 0.), b = max(dot(n, back), 0.), deep = smoothstep(-.80, .50, h);
  vec3 c = mixc(hex(0x020304), hex(0x12161d), deep * (.35 + .65 * max(n.y * .5 + .6, 0.)));
  c += hex(0x7f97c0) * .085 * pow(s, 14.) * deep + hex(0xc9dcff) * .26 * pow(s, 70.) * deep + hex(0xffffff) * .16 * pow(s, 260.) * deep;
  c += hex(0x4a5fb8) * .055 * pow(b, 26.);
  return c * mix(.42, 1., smoothstep(.12, .95, length((p - vec2(.04, -.02)) * vec2(.78, 1.25))));
}

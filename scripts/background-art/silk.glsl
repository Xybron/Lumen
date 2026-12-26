// Heavy crimson satin, lit from the upper left.
// bloom: 0.14
float height(vec2 p) {
  vec2 q = rot(-.62) * p; q += .15 * vec2(noise(q * 1.25 + 3.), noise(q * 1.25 + 11.));
  float f = q.y * 6.6 + 1.9 * noise(q * vec2(.75, 1.35) + 5.) + .5 * sin(q.x * 1.6 + 1.);
  float h = .55 * sin(f) + .24 * sin(f * 1.83 + 1.3 + 1.7 * noise(q * 1.3 + 21.)) + .085 * sin(f * 3.9 + .7 + 2.4 * noise(q * 1.9 + 33.));
  return h + .10 * noise(q * vec2(1.4, 5.));
}
vec3 scene(vec2 uv, vec2 p) {
  float e = .0016, h = height(p);
  vec3 n = normalize(vec3(-(height(p + vec2(e, 0.)) - h) / e, -(height(p + vec2(0., e)) - h) / e, 7.5));
  vec3 l = normalize(vec3(-.55, .62, .56)), v = vec3(0., 0., 1.), half1 = normalize(l + v);
  float diff = max(dot(n, l), 0.), s = max(dot(n, half1), 0.);
  float sheen = pow(s, 26.), wide = pow(s, 6.), deep = smoothstep(-.85, .55, h);
  vec3 c = mixc(hex(0x16010a), hex(0x6d0618), diff * 1.15 * deep);
  c += hex(0xc20f2c) * .34 * wide * deep + hex(0xff6a6a) * .20 * sheen + hex(0xffc9b8) * .10 * pow(s, 90.);
  c += hex(0x5a0a4a) * .10 * pow(1. - n.z, 1.5);
  return c * mix(1., .34, smoothstep(.15, 1.05, length((p - vec2(-.62, .34)) * vec2(.62, .9))));
}

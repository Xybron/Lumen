// Morning light falling through a high window into a hazy room.
// bloom: 0.20
vec3 scene(vec2 uv, vec2 p) {
  vec2 s = vec2(-1.02, .78), v = p - s; float dist = length(v), a = atan(v.y, v.x);
  float n = .62 * noise(vec2(a * 6.5, 1.3)) + .32 * noise(vec2(a * 17., 4.7)) + .15 * noise(vec2(a * 43., 9.1));
  float beams = smoothstep(-.42, .58, n), cone = gauss(a + .74, .58), haze = 1. + .50 * fbm(p * vec2(1.4, 2.0) + vec2(3., 8.), 6);
  float light = (beams * .95 + .20) * cone * exp(-dist * 1.18) * haze;
  vec3 c = mixc(hex(0x1c0f09), hex(0x080405), smoothstep(-.8, .8, p.x + p.y * .3));
  c += ramp(light * 1.5, hex(0x3a1809), hex(0xb0521a), hex(0xffb860), hex(0xfff0d2)) * light * 1.75;
  c += hex(0xffb86a) * .20 * exp(-dist * 3.0);
  c += hex(0x7a2f5a) * .035 * gauss(length(p - vec2(.70, -.34)), .55);
  return c * (1. - .34 * gauss(length((p - vec2(.02, -.02)) * vec2(.7, 1.1)), .42));
}

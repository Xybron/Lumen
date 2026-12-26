// Late sun through a chapel window, resting on a plaster wall.
// bloom: 0.16
// grain: 2.8
float plaster(vec2 p) { vec2 q = p + .03 * vec2(noise(p * 6.), noise(p * 6. + 9.)); return .55 * fbm(q * vec2(4.6, 7.), 5) + .13 * noise(q * vec2(58., 40.)) + .07 * noise(q * vec2(121., 96.)); }
float bar(float x, float w, float soft) { return smoothstep(w - soft, w + soft, abs(x)); }
vec3 scene(vec2 uv, vec2 p) {
  float e = .0020, h = plaster(p); vec2 g = vec2(plaster(p + vec2(e, 0.)) - h, plaster(p + vec2(0., e)) - h) / e;
  float relief = 1. + .017 * dot(g, normalize(vec2(-1., .75)));
  vec3 wall = mixc(hex(0x34170f), hex(0x100706), smoothstep(-.30, 1.05, length(p - vec2(.42, .05)))) * relief * (1. + .16 * h);
  // Undo the slant of the light to get the window's own square coordinates.
  vec2 q = p - vec2(.50, .0); q = vec2(q.x + q.y * .42, q.y - q.x * .16); q /= vec2(.330, .455);
  float soft = mix(.020, .080, smoothstep(.9, -1., q.y));
  float pane = (1. - bar(q.x, .92, soft)) * (1. - bar(q.y, .92, soft)), cross1 = bar(q.x, .058, soft * .85) * bar(q.y - .28, .042, soft * .75);
  // Branches outside the window, far out of focus.
  float leaves = smoothstep(-.40, .30, fbm(q * vec2(1.3, 1.) + 40., 3) + .28 * q.x + .16);
  float light = pane * cross1 * mix(.42, 1., leaves) * mix(.55, 1., smoothstep(-1.1, .9, q.y));
  vec3 c = wall + ramp(light, hex(0x3a1408), hex(0xb4531e), hex(0xffa656)) * light * .50 * relief * (1. + .20 * h);
  c += hex(0xff8a3a) * .034 * gauss(length((p - vec2(.50, 0.)) * vec2(.9, .8)), .60);
  return c;
}

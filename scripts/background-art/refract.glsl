// Lumen's own glass: heavy lime panes standing on a dark floor.
// include: glass
// bloom: 0.20
// samples: 4
const float FLOOR = -1.02;
float map(vec3 p) {
  float a = slab(turnY(.62) * (p - vec3(1.36, .10, -.62)), vec2(.70, 1.12), .20, .070, .046);
  float b = slab(turnY(.20) * turnZ(-.05) * (p - vec3(1.92, -.10, .02)), vec2(.62, .92), .20, .070, .046);
  float c = slab(turnY(-.46) * turnZ(-.22) * (p - vec3(2.44, -.40, .56)), vec2(.62, .62), .20, .070, .046);
  return min(a, min(b, c));
}
vec3 room(vec3 d) {
  vec3 c = mix(hex(0x030503), hex(0x0b160c), smoothstep(-.6, .9, d.y));
  c += hex(0xf2ffd0) * 3.4 * panel(d, normalize(vec3(-.25, .92, -.30)), vec3(0., 0., 1.), vec2(1.10, .16), .05);
  c += hex(0xd6ff6a) * 2.6 * panel(d, normalize(vec3(-.92, .22, -.32)), vec3(0., 1., 0.), vec2(.14, .85), .05);
  c += hex(0xb7f03c) * 1.5 * panel(d, normalize(vec3(.80, .10, -.60)), vec3(0., 1., 0.), vec2(.34, .60), .22);
  c += hex(0x8fd43a) * .42 * panel(d, normalize(vec3(.1, -.30, -1.)), vec3(0., 1., 0.), vec2(1.3, .26), .30);
  c += hex(0xeaffb0) * .55 * panel(d, normalize(vec3(-.30, .30, -1.)), vec3(0., 1., 0.), vec2(.16, .62), .30);
  return c;
}
vec3 backdrop(vec2 p) { return mixc(hex(0x0d130b), hex(0x030403), smoothstep(.05, 1.25, length((p - vec2(.52, .10)) * vec2(.8, 1.)))) + hex(0x2f7a18) * .05 * gauss(length(p - vec2(.60, -.10)), .5); }
vec3 scene(vec2 uv, vec2 p) {
  vec3 ro = vec3(0., .12, 5.), rd = normalize(vec3(p * .66 + vec2(-.040, -.028), -1.)), absorb = vec3(1.55, .30, 5.4);
  vec4 glass = traceColour(ro, rd, 1.50, .012, absorb); if (glass.w > .5) return glass.rgb * .60 + backdrop(p) * .2;
  vec3 c = backdrop(p);
  if (rd.y < 0.) {
    float t = (FLOOR - ro.y) / rd.y; vec3 q = ro + rd * t;
    if (t > 0. && t < 16.) {
      float fade = exp(-max(t - 3.6, 0.) * .30), wave = .012 * noise(q.xz * vec2(3., 9.));
      vec4 seen = trace(q + vec3(0., .001, 0.), normalize(vec3(rd.x, -rd.y + wave, rd.z)), 1.50, absorb);
      c = mix(c, hex(0x060806) * 1.3, smoothstep(0., .035, -rd.y) * fade) + seen.rgb * seen.w * .13 * fade;
      // Light gathered by the panes lands in curved streaks.
      vec2 k = q.xz - vec2(1.55, .55);
      for (int i = 0; i < 5; i++) { float s = float(i), y = .26 * s - .50 + .20 * sin(k.x * (1.5 + .3 * s) + s * 2.1) + .05 * k.x; c += hex(0xc4f24a) * (.17 + .10 * sin(s * 3. + k.x * 2.)) * gauss(k.y - y, .035 + .02 * s) * gauss(k.x - .15 * s + .35, 1.05); }
      c += hex(0x86d62a) * .10 * gauss(length(k * vec2(.62, 1.)), .95);
    }
  }
  return c;
}

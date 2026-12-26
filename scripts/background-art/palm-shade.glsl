// Palm leaves between the sun and a green wall.
// bloom: 0.08
// grain: 3
float frond(vec2 p, vec2 base, float angle, float size, float bend, float soft) {
  vec2 q = rot(-angle) * (p - base) / size; float shade = 0.;
  if (q.x < -.3 || q.x > 1.5 || abs(q.y) > 1.1) return 0.;
  float spine = q.y - bend * q.x * q.x; shade = max(shade, smoothstep(.010 + soft, .010 - soft, abs(spine)) * step(0., q.x) * step(q.x, 1.));
  for (int i = 0; i < 25; i++) {
    float t = (float(i) + .6) / 25.; vec2 root = vec2(t, bend * t * t); float reach = .52 * pow(sin(PI * min(t * .86 + .10, 1.)), .7);
    for (int s = -1; s <= 1; s += 2) {
      float lean = float(s) * mix(1.12, .36, t) + atan(2. * bend * t) + .10 * (hash(ivec2(i, s + 40)) - .5);
      vec2 l = rot(-lean) * (q - root); l.y += float(s) * .16 * l.x * l.x / max(reach, .01);
      float u = l.x / reach; if (u < -.02 || u > 1.05) continue;
      float w = .0215 * sin(PI * pow(clamp(u, 0., 1.), .62)); shade = max(shade, smoothstep(w + soft, w - soft * .8, abs(l.y)) * smoothstep(1.03, .93, u));
    }
  }
  return shade;
}
vec3 scene(vec2 uv, vec2 p) {
  float wallTexture = 1. + .10 * fbm(p * 3.1, 5) + .035 * noise(p * vec2(44., 38.));
  float sun = smoothstep(1.35, .05, length((p - vec2(-.52, .40)) * vec2(.78, .95)));
  vec3 lit = mixc(hex(0x0d2018), hex(0x4f7d58), sun * .92) * wallTexture, dark = mixc(hex(0x040c09), hex(0x153327), sun * .8) * wallTexture;
  float s = 0.;
  s = max(s, .60 * frond(p, vec2(1.05, .74), 3.62, 1.18, -.20, .034));
  s = max(s, .78 * frond(p, vec2(1.10, -.10), 2.80, 1.02, .26, .020));
  s = max(s, .95 * frond(p, vec2(.98, -.72), 2.18, 1.06, .20, .0095));
  s = max(s, .66 * frond(p, vec2(-1.08, -.70), .92, .86, -.24, .026));
  vec3 c = mix(lit, dark, s);
  return c * mix(.50, 1., smoothstep(.0, .95, length((p - vec2(-.06, -.04)) * vec2(.85, 1.2))));
}

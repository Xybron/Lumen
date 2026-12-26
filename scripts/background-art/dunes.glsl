// Three great dunes at last light, each crest a clean line.
// bloom: 0.14
// grain: 3
vec4 dune(vec2 p, float crestY, float amp, float freq, float phase, float seed) {
  float x = p.x, y = crestY + amp * sin(x * freq + phase) + amp * .38 * sin(x * freq * 2.1 + phase * 1.7 + 1.) + .012 * noise(vec2(x * 3.2, seed));
  float slope = amp * freq * cos(x * freq + phase) + amp * .8 * freq * cos(x * freq * 2.1 + phase * 1.7 + 1.);
  return vec4((y - p.y) / sqrt(1. + slope * slope), slope, y, 0.);
}
vec3 scene(vec2 uv, vec2 p) {
  vec3 c = ramp(smoothstep(-.10, .52, p.y), hex(0xb0522e), hex(0x4a1c3e), hex(0x0c0718)) * .62;
  c += hex(0xffa860) * .34 * gauss(length((p - vec2(-.50, .055)) * vec2(.62, 1.6)), .23);
  for (int i = 0; i < 4; i++) {
    float k = float(i) / 3.; vec4 d = i == 0 ? dune(p, .035, .022, 2.6, 1.1, 1.) : i == 1 ? dune(p, -.075, .060, 1.9, 3.6, 2.) : i == 2 ? dune(p, -.205, .090, 1.55, .4, 3.) : dune(p, -.42, .115, 1.35, 4.1, 4.);
    float depth = max(d.x, 0.);
    // A second line runs down the face, splitting it into a lit and a shaded side.
    float spine = p.x - (mix(.36, -.10, k) + .62 * (d.z - p.y) * (1.6 - k) + .16 * sin((d.z - p.y) * 7. + float(i) * 2.) + .10 * noise(vec2((d.z - p.y) * 5., float(i))));
    float lit = smoothstep(mix(.004, .010, k), -mix(.010, .05, k), spine), wind = .5 + .5 * sin((p.y * 210. + p.x * 46. + 9. * noise(p * vec2(4., 9.))) * mix(1., .52, k));
    vec3 sun = ramp(clamp(depth / .34, 0., 1.), hex(0xf09a50), hex(0xb0542a), hex(0x4a1c1c)), shade = ramp(clamp(depth / .30, 0., 1.), hex(0x4e2030), hex(0x2a1024), hex(0x10070f));
    vec3 body = mix(shade, sun * (1. + .13 * (wind - .5) * smoothstep(0., .08, depth)), lit) * mix(.60, .66, k);
    body += hex(0xffc890) * .26 * exp(-depth / .0045) * smoothstep(.55, -.35, p.x - .2 + .2 * k);
    body = mix(body, hex(0x8a3f34) * .55, .55 * pow(1. - k, 2.));
    c = mix(c, body, smoothstep(-.0011, .0011, d.x));
  }
  return c * mix(.58, 1., smoothstep(.05, .85, length((p - vec2(.05, .02)) * vec2(.8, 1.15))));
}

// Cut paper, layer under layer, falling away to a dark middle.
// bloom: 0.06
// grain: 3.2
const float LAYERS = 8.;
float depth(vec2 p) {
  vec2 q = p + .10 * vec2(noise(p * 1.35 + 3.), noise(p * 1.35 + 13.));
  float d = length((q + vec2(.0, .01)) * vec2(.60, 1.0)) * 1.42 + .24 * noise(p * 1.55 + 21.) + .08 * noise(p * 3.1 + 31.);
  return clamp((d - .42) / .74, 0., .999);
}
float level(vec2 p) { return floor(depth(p) * LAYERS); }
vec3 scene(vec2 uv, vec2 p) {
  float at = level(p), k = at / (LAYERS - 1.);
  vec3 paper = ramp(k, hex(0x170908), hex(0x54200f + 0x05), hex(0x9a4324), hex(0xc76a38)) * .74;
  paper *= 1. + .05 * noise(p * vec2(90., 70.)) + .05 * noise(p * 23.);
  // Light comes from the upper left; a higher sheet nearer the light shades this one.
  float shade = 0.; const int N = 26;
  for (int i = 1; i <= N; i++) { float t = float(i) / float(N), step1 = level(p + vec2(-.62, .78) * .066 * t) - at; if (step1 > 0.) shade += (1. - t) * (1. + .4 * min(step1 - 1., 2.)); }
  shade = clamp(shade / float(N) * 2.3, 0., 1.);
  float lip = step(level(p + vec2(.62, -.78) * .0022) + .5, at);
  vec3 c = paper * mix(1., .14, shade) * mix(1.12, .70, smoothstep(-.9, .9, p.x - p.y)) + paper * .60 * lip;
  return c;
}

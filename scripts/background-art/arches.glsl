// A quiet colonnade: arch behind arch, light coming in from one side.
// bloom: 0.16
// grain: 3
float arch(vec2 p, float w, float spring) { return p.y > spring ? length(p - vec2(0., spring)) - w : abs(p.x) - w; }
vec3 scene(vec2 uv, vec2 p) {
  vec3 c = mixc(hex(0x36132c), hex(0x200c26), smoothstep(-.9, .9, p.x)); const int N = 6;
  c *= .85 + .5 * gauss(length(p - vec2(-.75, .35)), .6);
  for (int i = 0; i < N; i++) {
    float k = float(i) / float(N - 1), w = mix(.80, .20, pow(k, .82)), spring = mix(.02, .0, k) - .02 * float(i) * .4; vec2 at = vec2(.0 + .020 * float(i), 0.);
    float d = arch(p - at, w, spring), px = .0011;
    // The thickness of the wall: a second opening set back and to the side.
    float thick = mix(.055, .018, k); float back = arch(p - at - vec2(thick * .75, -thick * .30), w - thick * .22, spring);
    float shade = smoothstep(px, -px, d);
    // Shadow the wall in front throws on this one.
    c *= 1. - .0 * shade;
    vec3 face = ramp(k, hex(0x3b1530), hex(0x2a1038), hex(0x0e0a22)); face *= mix(1.25, .72, smoothstep(-w, w, p.x - at.x));
    vec3 reveal = mixc(hex(0xffa070), hex(0xc4466e), k) * mix(.62, .26, k) * smoothstep(-.30, .42, p.y + .28 + .25 * k);
    float inReveal = smoothstep(-px, px, back) * shade;
    float left = smoothstep(.1, -.9, (p.x - at.x) / w);
    vec3 inside = face * (1. - .55 * exp(-max(-back, 0.) / (.10 - .05 * k)) * mix(1., .35, smoothstep(.2, -.9, (p.x - at.x) / w)));
    vec3 lip = reveal * mix(1., .25, left);
    c = mix(c, mix(inside, lip, inReveal), shade);
    c += hex(0xffc9a0) * .20 * gauss(d, .0014) * mix(1., .3, k) * smoothstep(-.4, .5, p.y) * smoothstep(.9, -.3, (p.x - at.x) / w);
  }
  return c;
}

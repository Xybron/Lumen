// A glass sphere at the edge of the frame, bending the colours of the room.
// include: glass
// bloom: 0.18
// samples: 3
const vec3 AT = vec3(1.98, -.20, 0.); const float SIZE = 1.10, FLOOR = -1.305;
float map(vec3 p) { return length(p - AT) - SIZE; }
vec3 room(vec3 d) {
  vec3 c = ramp(.5 + .5 * d.y, hex(0x16061f), hex(0x1b0b3c), hex(0x05081e));
  c += hex(0xff3d7e) * 1.05 * panel(d, normalize(vec3(.95, .05, -.55)), vec3(0., 1., 0.), vec2(.42, 1.1), .40);
  c += hex(0xff8b3a) * 1.05 * panel(d, normalize(vec3(.45, -.46, -1.)), vec3(0., 1., 0.), vec2(.60, .20), .34);
  c += hex(0x3b6dff) * 1.35 * panel(d, normalize(vec3(-.95, .28, -.60)), vec3(0., 1., 0.), vec2(.50, 1.), .40);
  c += hex(0xf1f4ff) * 1.5 * panel(d, normalize(vec3(-.62, .80, .36)), vec3(0., 0., 1.), vec2(.60, .16), .26);
  return c;
}
vec3 scene(vec2 uv, vec2 p) {
  vec3 ro = vec3(0., .95, 9.6), rd = turnX(-.095) * normalize(vec3(p * .335, -1.)), absorb = vec3(.10, .22, .06);
  vec4 glass = traceColour(ro, rd, 1.47, .012, absorb);
  vec3 c = mixc(hex(0x170b36), hex(0x04030d), smoothstep(.0, 1.25, length((p - vec2(.40, .04)) * vec2(.8, 1.))));
  c += hex(0x1f3fd0) * .11 * gauss(length(p - vec2(-.86, .40)), .55);
  float t = (FLOOR - ro.y) / rd.y; vec3 q = ro + rd * t, k = q - AT;
  if (rd.y < 0. && t > 0. && t < 40.) {
    float fade = exp(-max(-q.z - .2, 0.) * .42);
    vec4 seen = trace(q + vec3(0., .001, 0.), vec3(rd.x, -rd.y, rd.z), 1.47, absorb);
    c = mix(c, hex(0x0c0719), .75 * fade) + seen.rgb * seen.w * .17 * fade;
    c *= 1. - .80 * exp(-length(k.xz) / .40);
    // The sphere gathers the light behind it into one bright pool.
    vec2 pool = (k.xz - vec2(-1.32, .62)); pool = rot(.42) * pool; float reach = length(pool * vec2(.62, 1.35));
    c += (hex(0xff7a44) * .50 * gauss(reach, .46) + hex(0xffe0b8) * .62 * gauss(reach, .13) + hex(0xff3f88) * .20 * gauss(reach - .48, .28)) * fade;
  }
  if (glass.w > .5) c = glass.rgb * .54;
  return c;
}

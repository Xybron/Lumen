// Curved ribbed glass over deep water.
// bloom: 0.10
// grain: 3
vec3 field(vec2 p) {
  p += .06 * vec2(noise(p * 1.4 + 24.), noise(p * 1.4 + 35.));
  vec3 c = toLab(hex(0x020b14)); float total = 1.;
  vec4 blob[6] = vec4[6](vec4(-.62, .34, .36, 3.), vec4(-.95, -.12, .32, 2.8), vec4(-.30, .60, .28, 2.2), vec4(.72, -.46, .42, 2.8), vec4(.98, .10, .34, 2.4), vec4(.35, -.66, .28, 1.8));
  vec3 tint[6] = vec3[6](hex(0x0fb5b0), hex(0x0a6fd0), hex(0x7fe0a0), hex(0x0b3fa8), hex(0x0a8a9c), hex(0x123a8a));
  for (int i = 0; i < 6; i++) { float g = blob[i].w * gauss(length(p - blob[i].xy), blob[i].z); c += toLab(tint[i]) * g; total += g; }
  return fromLab(c / total);
}
vec3 scene(vec2 uv, vec2 p) {
  const float ribs = 13.; vec2 centre = vec2(-1.75, -1.35); vec2 v = p - centre; float r = length(v), x = r * ribs, i = floor(x), u = fract(x) - .5;
  float bend = asin(clamp(u * 1.96, -1., 1.)) / PI;
  vec2 at = centre + normalize(v) * ((i + .5) / ribs + bend * .36);
  vec3 c = field(at) * (1. - .42 * pow(abs(u) * 2., 3.5));
  float rim = smoothstep(.40, .485, u) * smoothstep(.5, .488, u), lip = smoothstep(-.5, -.47, u) * smoothstep(-.42, -.46, u);
  c += c * 1.2 * rim + c * .35 * lip + hex(0xffffff) * .010 * rim;
  return c * mix(.58, 1., smoothstep(.08, .8, length((p - vec2(.02, .02)) * vec2(.8, 1.1))));
}

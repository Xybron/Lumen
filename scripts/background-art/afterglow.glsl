// The last colour in the sky, out of focus, with a heavy film grain.
// bloom: 0.10
// grain: 5.2
vec3 scene(vec2 uv, vec2 p) {
  vec2 w = p + .16 * vec2(fbm(p * 1.25 + 3., 3), fbm(p * 1.25 + 13., 3));
  vec3 c = toLab(hex(0x0a0616)); float total = 1.;
  vec4 blob[6] = vec4[6](vec4(.62, -.42, .40, 0.), vec4(.98, -.10, .34, 1.), vec4(.22, -.62, .34, 2.), vec4(-.60, -.60, .44, 3.), vec4(-.95, .20, .42, 4.), vec4(.70, .46, .36, 5.));
  vec3 tint[6] = vec3[6](hex(0xff5a1f), hex(0xe01e63), hex(0xff9a4a), hex(0x7a1fb0), hex(0x231a78), hex(0x3a0f56));
  for (int i = 0; i < 6; i++) { float g = 2.6 * gauss(length((w - blob[i].xy) * vec2(.92, 1.08)), blob[i].z); c += toLab(tint[i]) * g; total += g; }
  vec3 sky = fromLab(c / total);
  return sky * mix(.62, 1., smoothstep(.05, .75, length((p - vec2(-.12, .10)) * vec2(.8, 1.1))));
}

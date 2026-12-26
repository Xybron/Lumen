// A room full of candles, out of focus: near ones large, far ones small.
// bloom: 0.20
vec3 flame(vec2 p, vec2 at, float size, float soft, vec3 tint, float power) {
  float d = length((p - at) * vec2(1., .97)) / size; if (d > 2.) return vec3(0.);
  float disc = smoothstep(1. + soft, 1. - soft, d), rim = smoothstep(.55, .97, d);
  return tint * power * disc * (.50 + .50 * rim + .30 * gauss(d, .45));
}
vec3 scene(vec2 uv, vec2 p) {
  vec3 c = mixc(hex(0x200d06), hex(0x050203), smoothstep(-.50, .30, p.y + .10 * noise(p * 1.4)));
  c += hex(0xc2500f) * .13 * gauss(p.y + .36, .16) + hex(0x6a1f0a) * .16 * gauss(length((p - vec2(0., -.52)) * vec2(.62, 1.2)), .52);
  // The far rows.
  for (int i = 0; i < 74; i++) {
    float k = float(i), depth = hash(k + 7.); vec2 at = vec2((k + hash(k + 211.)) / 74. * 2.0 - 1.0, -.352 - .12 * depth * depth + .030 * (hash(k + 31.) - .5));
    c += flame(p, at, mix(.0105, .026, depth), .16, ramp(hash(k + 55.), hex(0xff6a1a), hex(0xffa040), hex(0xffdfa8)), mix(.50, .30, depth) * (.35 + .9 * hash(k + 402.)));
  }
  // The near ones, crowding the corners.
  for (int i = 0; i < 30; i++) {
    float k = float(i) + 300., side = i % 2 == 0 ? -1. : 1., near = hash(k + 7.);
    vec2 at = vec2(side * mix(.44, .98, pow(hash(k + 91.), .62)), 0.); at.y = mix(-.54, mix(-.12, .30, smoothstep(.55, .98, abs(at.x))), pow(hash(k + 77.), 1.25)); float size = mix(.040, .115, near);
    c += flame(p, at, size, mix(.05, .12, near), ramp(hash(k + 5.), hex(0xd8420c), hex(0xff8426), hex(0xffc070)), mix(.19, .070, near) * smoothstep(.30, .85, length(at * vec2(.9, 1.3))));
  }
  return c;
}

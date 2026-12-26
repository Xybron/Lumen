// Part of a rose window, seen from the dark side of the room.
// bloom: 0.24
vec3 jewel(float t) {
  // Mostly deep blues, as in old cathedral glass, with a few warm pieces.
  return t < .30 ? hex(0x0f3fd0) : t < .52 ? hex(0x0a2a9a) : t < .68 ? hex(0x0e78c4) : t < .76 ? hex(0x2a1c9c) : t < .87 ? hex(0xc8142c) : t < .96 ? hex(0xf0901e) : hex(0x0c8a78);
}
vec3 scene(vec2 uv, vec2 p) {
  vec2 v = p - vec2(.72, .40); float r = length(v), a = atan(v.y, v.x) + PI;
  float ringEdge[8] = float[8](0., .105, .26, .45, .68, .97, 1.32, 1.74); int ring = 0;
  for (int i = 1; i < 8; i++) if (r > ringEdge[i]) ring = i;
  float inner = ringEdge[ring], outer = ring < 7 ? ringEdge[ring + 1] : 2.2, count = ring == 0 ? 1. : ring == 1 ? 8. : ring < 4 ? 16. : 32.;
  float shift = ring == 3 || ring == 5 ? .5 : 0., x = a / (2. * PI) * count + shift, sector = floor(x), u = fract(x), width = 2. * PI * r / count;
  float side = min(u, 1. - u) * width, rim = min(r - inner, outer - r); bool corner = false;
  if (ring == 2 || ring == 4 || ring == 6) { float h = width * .5, dx = abs(u - .5) * width, top = outer - r; if (top < h && h < outer - inner) { float petal = h - length(vec2(dx, h - top)); corner = petal < 0.; rim = min(rim, abs(petal)); if (corner) side = 9.; } }
  float d = ring == 0 ? outer - r : min(side, rim), lead = mix(.0050, .0072, smoothstep(.1, 1.2, r));
  ivec2 key = ivec2(int(mod(sector + (corner ? floor(u + .5) : 0.), count)) + (corner ? 200 : 0), ring * 97);
  float id = hash(key), id2 = hash(key + 57);
  vec3 glass = ring == 0 ? hex(0xf6a83a) : corner ? hex(0x071a6a) : jewel(id);
  // Hand-blown glass: streaks, bubbles and uneven colour.
  vec2 g = rot(id * 6.) * p; float blown = .74 + .42 * noise(g * vec2(5., 15.) + id * 30.) + .18 * noise(g * vec2(17., 44.) + id2 * 9.) + .10 * fbm(p * 26. + id * 5., 3);
  float glow = mix(.035, 1.12, exp(-r * 1.75)) * mix(.45, 1.20, id2);
  vec3 dim = mix(glass, hex(0x0a1c6c), smoothstep(.42, 1.05, r) * .94);
  vec3 c = dim * max(blown, 0.) * glow + dim * .30 * glow * exp(-max(d - lead, 0.) / .012);
  vec3 metal = hex(0x030408) + dim * .035 * glow;
  c = mix(metal, c, smoothstep(lead - .0012, lead + .0012, d));
  c += (hex(0x2a55f0) * .050 + hex(0xe8902a) * .018) * exp(-r * 1.5);
  // Calmer behind the words.
  return c * mix(.70, 1., smoothstep(.10, .62, length((p + vec2(.03, .02)) * vec2(.72, 1.25))));
}

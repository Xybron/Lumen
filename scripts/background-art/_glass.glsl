// Ray-traced glass, for artworks marked "// include: glass". The artwork
// defines map() (distance to the glass) and room() (the light around it).
float map(vec3 p);
vec3 room(vec3 d);
float panel(vec3 d, vec3 n, vec3 up, vec2 size, float soft) {
  float k = dot(d, n); if (k <= .001) return 0.;
  vec3 h = d / k - n, side = normalize(cross(up, n)); vec2 q = abs(vec2(dot(h, side), dot(h, cross(n, side))));
  return smoothstep(size.x + soft, size.x - soft, q.x) * smoothstep(size.y + soft, size.y - soft, q.y);
}
float slab(vec3 p, vec2 size, float corner, float depth, float bevel) {
  vec2 q = abs(p.xy) - size + corner; float flat1 = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - corner;
  vec2 w = vec2(flat1, abs(p.z) - depth) + bevel; return min(max(w.x, w.y), 0.) + length(max(w, 0.)) - bevel;
}
mat3 turnY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0., s, 0., 1., 0., -s, 0., c); }
mat3 turnZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0., -s, c, 0., 0., 0., 1.); }
mat3 turnX(float a) { float c = cos(a), s = sin(a); return mat3(1., 0., 0., 0., c, s, 0., -s, c); }
vec3 normalAt(vec3 p) {
  vec2 e = vec2(.0006, -.0006);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}
/** Light arriving along one ray. The w of the result is 0 where nothing was hit. */
vec4 trace(vec3 ro, vec3 rd, float ior, vec3 absorb) {
  vec3 through = vec3(1.), c = vec3(0.); float side = 1.; bool any = false;
  for (int bounce = 0; bounce < 12; bounce++) {
    float t = 0.; bool hit = false;
    for (int i = 0; i < 110; i++) { float d = side * map(ro + rd * t); if (d < .0003) { hit = true; break; } t += d; if (t > 14.) break; }
    if (!hit) return vec4(c + (any ? through * room(rd) : vec3(0.)), any ? 1. : 0.);
    vec3 p = ro + rd * t, n = side * normalAt(p); any = true;
    if (side < 0.) through *= exp(-absorb * t);
    float cosine = clamp(-dot(rd, n), 0., 1.), f = .04 + .96 * pow(1. - cosine, 5.);
    vec3 bent = refract(rd, n, side > 0. ? 1. / ior : ior);
    if (side > 0.) { c += through * f * room(reflect(rd, n)); through *= 1. - f; }
    if (dot(bent, bent) < .001) { rd = reflect(rd, n); ro = p + n * .0015; }
    else { rd = bent; ro = p - n * .0015; side = -side; }
  }
  return vec4(c + through * room(rd) * .4, 1.);
}
/** Red bends a little less than blue: that is what colours the edges. */
vec4 traceColour(vec3 ro, vec3 rd, float ior, float spread, vec3 absorb) {
  vec4 r = trace(ro, rd, ior - spread, absorb), g = trace(ro, rd, ior, absorb), b = trace(ro, rd, ior + spread, absorb);
  return vec4(r.r, g.g, b.b, g.w);
}

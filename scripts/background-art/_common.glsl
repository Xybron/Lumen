// Shared by every background. Each artwork defines: vec3 scene(vec2 uv, vec2 p)
//   uv  0..1 across the frame, origin top left
//   p   centred, y up, one unit = the frame's height (x runs -0.889..0.889)
// Colours are linear light; hex() converts the sRGB values people read.
precision highp float;
precision highp int;
uniform vec2 uRes;
uniform float uSS;
out vec4 fragColor;
const float PI = 3.14159265359;

uint pcg(uint v) { uint s = v * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; return (w >> 22u) ^ w; }
float hash(ivec2 p) { return float(pcg(uint(p.x) + pcg(uint(p.y)))) / 4294967295.; }
float hash(float n) { return hash(ivec2(int(floor(n)), 7919)); }
vec2 grad2(ivec2 p) { float a = hash(p) * 2. * PI; return vec2(cos(a), sin(a)); }

// Gradient noise, about -1..1.
float noise(vec2 p) {
  ivec2 i = ivec2(floor(p)); vec2 f = fract(p), u = f * f * f * (f * (f * 6. - 15.) + 10.);
  float a = dot(grad2(i), f), b = dot(grad2(i + ivec2(1, 0)), f - vec2(1, 0));
  float c = dot(grad2(i + ivec2(0, 1)), f - vec2(0, 1)), d = dot(grad2(i + ivec2(1, 1)), f - vec2(1, 1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.41;
}
float fbm(vec2 p, int octaves) {
  float s = 0., a = .5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < octaves; i++) { s += a * noise(p); p = m * p + 17.3; a *= .5; }
  return s;
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float sq(float x) { return x * x; }
float gauss(float d, float w) { return exp(-d * d / (w * w)); }

vec3 lin(vec3 s) { return mix(s / 12.92, pow((s + .055) / 1.055, vec3(2.4)), step(.04045, s)); }
vec3 hex(int h) { return lin(vec3((h >> 16) & 255, (h >> 8) & 255, h & 255) / 255.); }
// Blend in OKLab, so colours stay clean in the middle instead of going grey.
vec3 toLab(vec3 c) {
  vec3 l = pow(max(mat3(.4122214708, .2119034982, .0883024619, .5363325363, .6806995451, .2817188376, .0514459929, .1073969566, .6299787005) * c, 0.), vec3(1. / 3.));
  return mat3(.2104542553, 1.9779984951, .0259040371, .7936177850, -2.4285922050, .7827717662, -.0040720468, .4505937099, -.8086757660) * l;
}
vec3 fromLab(vec3 c) {
  vec3 l = mat3(1., 1., 1., .3963377774, -.1055613458, -.0894841775, .2158037573, -.0638541728, -1.2914855480) * c;
  l = l * l * l;
  return max(mat3(4.0767416621, -1.2684380046, -.0041960863, -3.3077115913, 2.6097574011, -.7034186147, .2309699292, -.3413193965, 1.7076147010) * l, 0.);
}
vec3 mixc(vec3 a, vec3 b, float t) { return fromLab(mix(toLab(a), toLab(b), clamp(t, 0., 1.))); }
vec3 ramp(float t, vec3 a, vec3 b, vec3 c) { return t < .5 ? mixc(a, b, t * 2.) : mixc(b, c, t * 2. - 1.); }
vec3 ramp(float t, vec3 a, vec3 b, vec3 c, vec3 d) { t = clamp(t, 0., 1.) * 3.; return t < 1. ? mixc(a, b, t) : t < 2. ? mixc(b, c, t - 1.) : mixc(c, d, t - 2.); }
// Approximate visible spectrum for t = 0 (red) .. 1 (violet).
vec3 spectrum(float t) {
  vec3 c = vec3(gauss(t - .10, .20) + .32 * gauss(t - 1.02, .16), gauss(t - .42, .20), gauss(t - .76, .19));
  return c * smoothstep(-.12, .06, t) * smoothstep(1.16, .92, t);
}

vec3 scene(vec2 uv, vec2 p);
void main() {
  vec2 px = gl_FragCoord.xy / uSS;
  vec3 c = scene(vec2(px.x / uRes.x, 1. - px.y / uRes.y), (px - .5 * uRes) / uRes.y);
  fragColor = vec4(max(c, 0.), 1.);
}

// The calm set: one seamless studio backdrop, relit in five colours.
vec3 backdrop(vec2 p, vec3 deep, vec3 wall, vec3 light, vec3 glint) {
  // A lamp above and to the left, falling across a wall that curves into the floor.
  vec2 lamp = rot(.52) * (p - vec2(-.66, .56)) * vec2(.74, 1.22); float r2 = dot(lamp, lamp);
  float wide = exp(-r2 * 1.05), pool = exp(-r2 * 3.6), beam = gauss(lamp.y, .17) * exp(-sq(max(lamp.x, 0.)) * 1.1) * smoothstep(-.5, .3, lamp.x);
  vec3 lab = toLab(deep) + (toLab(wall) - toLab(deep)) * (.16 + .92 * wide) + (toLab(light) - toLab(wall)) * (.74 * pool + .12 * beam);
  vec3 c = fromLab(lab);
  float turn = smoothstep(-.10, -.44, p.y + .04 * p.x); c *= 1. - .40 * turn;
  c += wall * .20 * gauss(p.y + .47 + .04 * p.x, .16) * gauss(p.x + .10, .80);
  c += glint * .055 * exp(-length((p - vec2(-.70, .60)) * vec2(.8, 1.)) / .22);
  return c * (1. - .38 * smoothstep(.45, 1.25, length((p - vec2(-.22, .12)) * vec2(.85, 1.05))));
}

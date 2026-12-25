// Procedural surface shaders injected into MeshLambertMaterial.
import * as THREE from 'three';

const GLSL = /* glsl */`
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float a = .5, s = 0.; mat2 r = mat2(.8,.6,-.6,.8);
  for(int i = 0; i < 4; i++){ s += a*vn(p); p = r*p*2.03 + vec2(17.3, 9.1); a *= .5; } return s; }`;

const PAT = {
  grass: /* glsl */`vec3 pat(){ vec2 p = vW.xz;
    float a = fbm(p/38.), b = fbm(p/7.+3.), c = vn(p*1.7), d = vn(vec2(p.x*5., p.y*1.1)+9.), e = vn(p*7.);
    float v = 1. + .30*(a-.5) + .20*(b-.5) + .12*(c-.5) + .08*(d-.5) + .06*(e-.5);
    float dry = smoothstep(.5,.78,fbm(p/21.+7.));
    float dark = smoothstep(.55,.8,fbm(p/11.+31.));
    vec3 tint = mix(vec3(.95,1.0,1.0), vec3(1.12,1.04,.78), dry);
    return v*tint*(1.-.14*dark); }`,
  soil: /* glsl */`vec3 pat(){ vec2 p = vW.xz;
    float a = fbm(p/30.), b = fbm(p/6.+5.), c = vn(p*2.3);
    float v = 1. + .30*(a-.5) + .20*(b-.5) + .12*(c-.5);
    return vec3(v); }`,
  plotpad: /* glsl */`vec3 pat(){ vec2 p = vW.xz;
    float v = 1. + .10*(fbm(p/9.)-.5) + .06*(vn(p*3.)-.5);
    return vec3(v); }`,
  road: /* glsl */`vec3 pat(){ vec2 p = vW.xz;
    float a = fbm(p/25.), g = vn(p*5.)*.5 + vn(p*13.)*.5, agg = step(.82, vn(p*38.)), ptch = smoothstep(.62, .7, fbm(p/9.+11.)), crack = 1. - smoothstep(.0, .04, abs(fbm(p/3.4+5.) - .5));
    return vec3((1. + .18*(a-.5) + .16*(g-.5) + .07*agg) * (1. - .09*ptch) * (1. - .16*crack*smoothstep(.45, .7, fbm(p/17.)))); }`,
  paving: /* glsl */`vec3 pat(){ vec2 p = vW.xz; vec2 q = p/vec2(1.2,.6); q.x += floor(q.y)*.5;
    vec2 id = floor(q), f = fract(q);
    float joint = min(min(f.x,1.-f.x)*1.2, min(f.y,1.-f.y)*.6);
    float fw = fwidth(joint); float ln = 1. - smoothstep(.02, .02+fw*1.2, joint);
    float v = .94 + .12*h21(id) + .06*(fbm(p/6.)-.5);
    return vec3(v*(1.-.22*ln)); }`,
  concrete: /* glsl */`vec3 pat(){ vec2 p = vW.xz; return vec3(1. + .10*(fbm(p/8.)-.5) + .06*(vn(p*6.)-.5)); }`,
  gravel: /* glsl */`vec3 pat(){ vec2 p = vW.xz; return vec3(1. + .2*(vn(p*8.)-.5) + .14*(vn(p*21.)-.5) + .16*(fbm(p/12.)-.5)); }`,
  // warning hatch for land that belongs to no plot, road, amenity or green (a defect that must be seen, never hidden): orange / yellow diagonal stripes, 3 m period
  hatch: /* glsl */`vec3 pat(){ vec2 p = vW.xz; float s = step(.5, fract((p.x + p.y) / 3.));
    return mix(vec3(1., .30, .14), vec3(1., .86, .22), s); }`,
  // house walls: plaster grain, dirt at the foot and under the roof edge, plinth, floor grooves every 3.1 m, cornice, and glazed windows (same place as the front glass boxes) on every face.
  // Works on instanced unit boxes: vS = position in metres from the box centre, vSc = box size, vNl = local normal.
  plaster: /* glsl */`vec3 pat(){
    vec3 n = normalize(vNl); vec2 p = vec2(vW.x + vW.z, vW.y);
    float v = 1. + .10*(fbm(p*1.3)-.5) + .06*(vn(p*8.)-.5) + .04*(vn(p*31.)-.5);
    v *= 1. - .10*smoothstep(.55, .85, vn(vec2(p.x*2.1, p.y*.22 + 4.)));  // rain streaks running down the wall
    if (abs(n.y) > .5) return vec3(v);
    float hy = vS.y + vSc.y*.5, td = vSc.y - hy; bool ax = abs(n.x) > .5;
    float u = ax ? vS.z : vS.x, fw = ax ? vSc.z : vSc.x;
    v *= 1. - .16*smoothstep(1.4, 0., hy) - .08*smoothstep(1.2, 0., td)*vn(vec2(u*3., 1.));
    if (vSc.y < 2.6 || fw < 2.8) return vec3(v);
    float aa = 1. - smoothstep(.25, .8, fwidth(hy));
    v *= 1. - .12*(1. - smoothstep(.5, .56, hy));
    float d = abs(hy - 3.1*floor(hy/3.1 + .5)); if (hy > 1.5 && td > .4) v *= 1. - .2*aa*(1. - smoothstep(.03, .07, d));
    if (td < .25) v *= 1.07; v *= 1. - .18*aa*(1. - smoothstep(.02, .05, abs(td - .25)));
    if (td < .8) return vec3(v);
    float f = floor(hy/3.1), fy = hy - f*3.1, ww = min(1.5, .22*fw);
    float inX = ww*.5 - min(abs(u - .27*fw), abs(u + .27*fw)), inY = min(fy - .9, 2.1 - fy), ins = min(inX, inY);
    if (ins > 0.) return vec3(.30, .38, .47) * (.85 + .3*smoothstep(0., 1.2, fy - .9));
    if (ins > -.09) return vec3(1.08);
    if (fy > .72 && fy < .9 && inX > -.14) return vec3(v*.93);
    return vec3(v); }`,
  // house roofs: terrace tiles with a parapet rim on flat roofs, staggered clay tiles with a ridge cap on pitched ones
  rooftile: /* glsl */`vec3 pat(){
    vec3 n = normalize(vNl); vec2 p = vec2(vW.x + vW.z, vW.y*.7 + vW.x*.3);
    float g = 1. + .10*(fbm(p*1.1)-.5) + .05*(vn(p*7.)-.5);
    if (n.y > .985) { vec2 q = vS.xz/.5, id = floor(q), fr = fract(q);
      float j = min(min(fr.x, 1.-fr.x), min(fr.y, 1.-fr.y)), aa = 1. - smoothstep(.15, .5, fwidth(q.x) + fwidth(q.y));
      float ln = (1. - smoothstep(.02, .02 + fwidth(j)*1.5, j))*aa;
      float e = min(vSc.x*.5 - abs(vS.x), vSc.z*.5 - abs(vS.z));
      return vec3(g*(.95 + .1*h21(id))*(1. - .2*ln)*(1. - .12*(1. - smoothstep(.2, .3, e)))); }
    if (n.y > .2) { float L = length(vec2(vSc.z*.5, vSc.y)), t = (vSc.y*.5 - vS.y)/vSc.y*L, row = t/.30, rid = floor(row);
      float col = vS.x/.25 + .5*mod(rid, 2.), fc = fract(col), fr = fract(row), aa = 1. - smoothstep(.2, .5, fwidth(row));
      float tile = (.88 + .14*h21(vec2(floor(col), rid)))*(1. - .22*smoothstep(.65, 1., fr)) * (1. - .10*(1. - smoothstep(0., .08, fc)));
      float v = mix(.9, tile, aa); if (t < .18) v = 1.12; return vec3(g*v); }
    return vec3(g); }`,
  water: /* glsl */`vec3 pat(){ vec2 p = vW.xz; return vec3(1. + .08*(vn(p*1.3)-.5) + .05*(vn(p*4.)-.5)); }`,
};

export function procMaterial(kind, opts = {}) {
  const m = opts.basic ? new THREE.MeshBasicMaterial({ color: '#ffffff' }) : new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: !!opts.vertexColors });
  m.onBeforeCompile = sh => {
    const L = !!opts.local; // building surfaces: also pass the local position (metres from the instance centre), instance size and local normal
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vW;' + (L ? '\nvarying vec3 vS; varying vec3 vSc; varying vec3 vNl;' : ''))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(transformed, 1.)).xyz;' + (L ? '\nvec3 sc_ = vec3(1.);\n#ifdef USE_INSTANCING\nsc_ = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));\n#endif\nvS = position*sc_; vSc = sc_; vNl = normal;' : ''));
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vW;\n' + (L ? 'varying vec3 vS; varying vec3 vSc; varying vec3 vNl;\n' : '') + GLSL + PAT[kind])
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= pat();');
  };
  m.customProgramCacheKey = () => 'cp-' + kind + (opts.vertexColors ? 'v' : '') + (opts.local ? 'L' : '');
  return m;
}

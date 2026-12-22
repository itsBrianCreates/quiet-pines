// Every material in the painting. They share one light, one shadow map and one "paint mask":
// wherever the mask is low, bare paper shows through instead of paint.
import * as THREE from 'three';

export const NG = 20; // branch groups (0 is the trunk, which never moves)

const v3 = (...a) => ({ value: new THREE.Vector3(...a) });
export const U = {
  uTime: { value: 0 },
  uWind: { value: 1 },
  uRes: { value: new THREE.Vector2(1, 1) },
  uSun: { value: new THREE.Vector3(-0.52, 0.80, 0.42).normalize() },
  uShadow: { value: null },
  uShadowMat: { value: new THREE.Matrix4() },
  uNoise: { value: null },
  uBrush: { value: null },
  uReveal: { value: 0 },      // how far the painted world reaches from the tree
  uRagged: { value: 1 },      // how ragged its edge is
  uTreeReveal: { value: 0 },  // how much of the tree is painted in
  uProgress: { value: 0 },    // 0..1 through the pruning; only the tree listens to it, never the landscape
  uGlow: { value: 0 },        // the warm light at the end
  uGlowY: { value: -1 },
  uBlushP: { value: new THREE.Vector3() }, // where the dragonfly sits, and how far the red has run from there
  uBlushR: { value: 0 },
  uLeaf: { value: new THREE.Vector3(1, 1, 1) }, // each tree has its own green
  uMid: { value: new THREE.Vector2(0, 0) }, // the middle of what is painted
  // the mood of the place (see PLACES in places.js)
  uPapA: v3(.806, .776, .694), uPapB: v3(.978, .946, .876),
  uLitM: v3(1.24, 1.13, .92), uLitA: v3(.045, .032, 0), uDkA: v3(.30, .31, .43), uDkB: v3(.47, .53, .68),
  uWatA: v3(.030, .205, .225), uWatB: v3(.085, .375, .350), uWatL: v3(.40, .68, .62),
  uG: { value: Array.from({ length: NG }, () => new THREE.Matrix4()) },
  uGf: { value: Array.from({ length: NG }, () => new THREE.Vector4(0, 0, 0, 0)) }, // dissolve, highlight, wild, blush
};

const COMMON = /* glsl */`
precision highp float; precision highp int;
uniform float uTime, uWind, uReveal, uRagged, uTreeReveal, uProgress, uGlow, uGlowY;
uniform vec2 uRes, uMid; uniform vec3 uSun, uPapA, uPapB, uLitM, uLitA, uDkA, uDkB, uWatA, uWatB, uWatL;
uniform highp sampler2D uShadow; uniform sampler2D uNoise, uBrush; uniform mat4 uShadowMat;

vec3 paperCol(vec2 uv){
  vec3 c = mix(uPapA, uPapB, smoothstep(-.08,.62,uv.y));
  c += .018*(1.-smoothstep(.0,.8,length((uv-vec2(.55,.72))*vec2(1.1,1.))));
  return c;
}
const vec2 PD[6] = vec2[6](vec2(-.33,.75),vec2(.74,.41),vec2(.55,-.68),vec2(-.62,-.52),vec2(-.92,.18),vec2(.08,-.12));
float shadowAt(vec3 wp, float r){
#ifdef SHADOW
  return 1.;
#else
  vec4 c = uShadowMat*vec4(wp,1.); vec3 s = c.xyz*.5+.5;
  if(s.x<0.||s.x>1.||s.y<0.||s.y>1.||s.z>1.) return 1.;
  float k=0.;
  for(int i=0;i<6;i++) k += step(s.z-.0022, texture2D(uShadow, s.xy+PD[i]*r).r);
  return k/6.;
#endif
}
// warm light, blue-violet shade: the whole palette hangs on this one move
vec3 paint(vec3 alb, vec3 N, float sh){
  float nl = dot(N,uSun);
  float lit = smoothstep(-.10,.80,nl)*sh;
  float sky = .5+.5*N.y;
  vec3 dark = alb*mix(uDkA, uDkB, sky);
  vec3 light = alb*uLitM+uLitA;
  vec3 c = mix(dark, light, lit);
  c += vec3(.050,.034,.008)*uGlow*(.3+lit);
  return c;
}
vec3 sway(vec3 p){
  float h = max(p.y-.9,0.);
  float a = sin(uTime*.7+p.x*.6)+.5*sin(uTime*1.63+p.z*.9+1.3);
  return vec3(a,.25*a,a*.5)*h*h*.0030*uWind;
}
// paint lies on the paper in ragged strokes that run around the tree
float maskAt(vec3 p){
  p.xz -= uMid; float r = length(p.xz);
  float a = atan(p.z,p.x);
  float n = texture2D(uNoise, p.xz*.043+.13).r;
  float s = texture2D(uNoise, vec2(a*.955, r*.11)).b;
  float e = uReveal + uRagged*(n-.5)*4.2*smoothstep(0.,3.,uReveal);
  return smoothstep(0.,.42, e - r + mix(.62,1.,uRagged)*(s-.5)*2.6);
}
`;

const GROUPS = /* glsl */`
uniform mat4 uG[${NG}]; uniform vec4 uGf[${NG}]; uniform vec3 uBlushP, uLeaf; uniform float uBlushR;
float blushAt(vec3 local, float s){ return s*smoothstep(uBlushR, uBlushR-.55, distance(local,uBlushP)); }
vec3 vermilion(vec3 c){ float l=dot(c,vec3(.3,.59,.11)); return mix(vec3(.42,.055,.045), mix(vec3(.90,.22,.12), vec3(1.,.66,.42), smoothstep(.45,.85,l)), smoothstep(.05,.50,l)); }
`;

const uniformsFor = extra => ({ ...U, ...(extra || {}) });
const mat = (vs, fs, o = {}) => {
  const { uniforms, defines, ...rest } = o;
  return new THREE.ShaderMaterial({
    uniforms: uniformsFor(uniforms), defines: defines || {},
    vertexShader: COMMON + vs, fragmentShader: COMMON + fs,
    side: THREE.DoubleSide, ...rest,
  });
};

// ------------------------------------------------------------------ rocks
const ROCK_VS = /* glsl */`
attribute vec3 aCol; attribute vec3 aAux; attribute vec3 aCtr; // ground-ness, crack, moss; centre xz, height above ground
varying vec3 vN, vW, vC, vX; varying vec2 vM;
void main(){ vN=normal; vC=aCol; vX=aAux; vW=position;
  float k=smoothstep(.55,.98,maskAt(vec3(aCtr.x,0.,aCtr.y)*1.12)), dn=(1.-k)*1.3; vW.y-=dn; vM=vec2(k,aCtr.z-dn); // stones rise out of the paper
  gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.); }`;
const ROCK_FS = /* glsl */`
varying vec3 vN, vW, vC, vX; varying vec2 vM;
void main(){
  if(vM.x<.01||vM.y<-.09) discard;
#ifdef SHADOW
  gl_FragColor=vec4(1.);
#else
  vec3 N=normalize(vN), b=abs(N); b/=b.x+b.y+b.z;
  vec4 nz = texture2D(uNoise,vW.zy*.34)*b.x+texture2D(uNoise,vW.xz*.34)*b.y+texture2D(uNoise,vW.xy*.34)*b.z;
  vec3 Np = normalize(N + (vec3(nz.r,nz.a,nz.b)-.5)*.55);
  float sh = shadowAt(vW+N*.04+(nz.rab-.5)*.10, .0022);
  vec3 alb = vC*(.86+.34*(nz.b*.6+nz.a*.4));
  float up = smoothstep(.35,.85,N.y+(nz.r-.5)*.7);
  alb = mix(alb, vec3(.46,.50,.22)*(.8+.5*nz.a), vX.z*smoothstep(.45,.62,nz.r)*up);
  float cr = abs(texture2D(uNoise,vW.xz*.075+vW.y*vec2(.13,-.09)).r-.5);
  alb *= 1.-.55*vX.y*smoothstep(.016,.003,cr)*smoothstep(.42,.62,nz.a+.05);
  vec3 c = paint(alb*vec3(.93,.95,1.),Np,sh);
  c = mix(c, vec3(.20,.21,.17), vX.x*.65);
  gl_FragColor=vec4(c,.95);
#endif
}`;
export const rockMat = () => mat(ROCK_VS, ROCK_FS);
export const rockShadowMat = () => mat(ROCK_VS, ROCK_FS, { defines: { SHADOW: 1 } });

// ------------------------------------------------------------------ ground
// the unpainted side of a hill: hides what lies under it and leaves the paper as it was
export const skirtMat = () => mat(`void main(){ vec3 p=position; p.y-=.05+max(0.,length(p.xz-uMid)-uReveal+.5)*1.5; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`, `void main(){ gl_FragColor=vec4(0.); }`, { colorWrite: false });

// a, b, c, d: the four washes of turf; bed, bed2: what lies under the water; sand: how far the bed runs up the shore; steep: bare cliff
export const groundMat = (o = {}) => mat(/* glsl */`
attribute float aWet; varying vec3 vN, vW; varying float vWet;
void main(){ vN=normal; vW=position; vWet=aWet; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`,
/* glsl */`
varying vec3 vN, vW; varying float vWet; uniform vec3 uTA, uTB, uTC, uTD, uBA, uBB, uCl; uniform float uSand, uSteep, uDeep;
void main(){
  if(vWet>uDeep) discard; // far under the sea there is only colour
  vec3 mp = vW + (cameraPosition-vW)*max(vWet,0.)/max(cameraPosition.y-vW.y,.1); // under water, fade with the surface above
  float m = maskAt(mp); m = uDeep<50.&&vWet>0. ? smoothstep(.62,1.,m) : smoothstep(.45,1.,m); if(m<.02) discard;
  vec4 n = texture2D(uNoise,vW.xz*.11), n2 = texture2D(uNoise,vW.xz*vec2(.31,.23)+.4);
  vec3 moss = mix(uTA, uTB, smoothstep(.3,.7,n.r));
  moss = mix(moss, uTC, smoothstep(.66,.84,n2.a)*.5);
  moss = mix(moss, uTD, smoothstep(.56,.78,n2.r)*.55);
  vec3 bed = mix(uBA, uBB, n2.a);
  moss = mix(moss, uCl*(.80+.45*n2.b), uSteep*smoothstep(.86,.66,vN.y+(n.r-.5)*.25));
  vec3 alb = mix(moss, bed, smoothstep(-.10,.05,vWet+uSand+(n2.a-.5)*(.12+uSand*.6)));
  float sh = shadowAt(vW+vec3(n2.r-.5,0.,n2.a-.5)*.22+vec3(0.,.03,0.), .003);
  vec3 c = paint(alb*(.88+.26*n2.b), normalize(vN+(n2.rab-.5)*.35), sh);
  c = mix(paperCol(gl_FragCoord.xy/uRes), c, m);
  gl_FragColor=vec4(c,1.);
}`, { uniforms: { uTA: v3(...(o.a || [.33, .40, .15])), uTB: v3(...(o.b || [.60, .61, .24])), uTC: v3(...(o.c || [.62, .50, .25])), uTD: v3(...(o.d || [.22, .31, .14])), uBA: v3(...(o.bed || [.36, .30, .18])), uBB: v3(...(o.bed2 || [.55, .47, .28])), uCl: v3(...(o.cliff || [.5, .5, .5])), uSand: { value: o.sand || 0 }, uSteep: { value: o.steep || 0 }, uDeep: { value: o.deep || 99 } } });

// ------------------------------------------------------------------ brush strokes laid on surfaces
export const strokeMat = (groups = false) => mat((groups ? GROUPS : '') + /* glsl */`
attribute vec3 iP,iN,iT,iC; attribute vec4 iS, iM; attribute vec2 iR; // iS: w,h,brush,seed  iM: group, billboard, sway, stray
varying vec2 vUv; varying vec3 vC, vW; varying float vFade, vSeed;
void main(){
  vec3 P=iP, N=iN, T=iT; vec2 sz=iS.xy; vC=iC; vFade=0.;
#ifdef TREE
  int g=int(iM.x+.5); vec4 f=uGf[g];
  P=(uG[g]*vec4(P,1.)).xyz; N=mat3(uG[g])*N;
  sz *= 1.-smoothstep(iS.w*.7, iS.w*.7+.3, f.x);
  sz *= 1.-smoothstep(iM.w-.001,iM.w+.1,uProgress)*step(.001,iM.w);
  sz *= smoothstep(iS.w*.3,iS.w*.3+.4, uTreeReveal*1.4-.10*P.y);
  P+=sway(P);
  vC=mix(vC, vC*1.15+vec3(.10,.10,.0), f.y*.6);
#else
  bool part=distance(iR,iP.xz)>.001; float mk=maskAt(vec3(iR.x,0.,iR.y)*(part?1.12:1.));
  float up=smoothstep(.55,.98,mk); if(part) P.y-=(1.-up)*1.3;
  sz*=part?smoothstep(.6,1.,up):smoothstep(.08+.22*iS.w,.30+.45*iS.w,mk);
#endif
  if(iM.z>0.) P += vec3(sin(uTime*1.1+P.x*2.+iS.w*3.),0.,cos(uTime*.9+P.z*2.))*iM.z*uWind;
  if(iM.y>.5){
    vec3 r=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]), u=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
    float a=iS.w*6.283; T=cos(a)*r+sin(a)*u;
    vec3 B=-sin(a)*r+cos(a)*u; vW=P+T*position.x*sz.x+B*position.y*sz.y;
  } else {
    vec3 B=normalize(cross(N,T));
    vec2 q=position.xy*sz; float cv=dot(q,q)*.55/max(sz.x,.05);
    vW=P+T*q.x+B*q.y+N*(.006+iS.w*.022-cv*.35);
  }
  float j=fract(iS.w*17.3);
  vC = paint(vC, normalize(N+(vec3(j,fract(j*7.),fract(j*13.))-.5)*.34), shadowAt(P+N*.05,.0030));
  vSeed=iS.w; vUv=(position.xy+.5)*.5*.985+.0037+vec2(mod(iS.z,2.),floor(iS.z*.5))*.5;
  gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.);
}`, /* glsl */`
varying vec2 vUv; varying vec3 vC, vW; varying float vFade, vSeed;
void main(){
  vec4 b=texture2D(uBrush,vUv);
  float a=(b.r-.5)/max(fwidth(b.r),.001)+.5;
  if(a<.05) discard;
  vec3 c=vC*(.80+.42*b.g)+(b.g-.5)*.05;
  gl_FragColor=vec4(c,clamp(a,0.,1.));
}`, { alphaToCoverage: true, defines: groups ? { TREE: 1 } : {} });

// ------------------------------------------------------------------ grass
export const grassMat = () => mat(/* glsl */`
attribute vec3 iP,iC; attribute vec4 iA; // yaw,height,bend,seed
varying vec3 vC, vW;
void main(){
  float t=position.y, h=iA.y; vec3 d=vec3(cos(iA.x),0.,sin(iA.x));
  float gust=sin(uTime*.9+iP.x*.8+iP.z*.5)+.6*sin(uTime*2.1+iP.x*1.9+iA.w*6.);
  float b=iA.z+gust*.055*uWind;
  h*=smoothstep(.55,.98,maskAt(iP*1.07));
  vec3 p=iP+vec3(0.,h*(t-.42*abs(b)*t*t),0.)+d*h*b*t*t*.95;
  vec3 tg=normalize(vec3(0.,1.-.84*abs(b)*t,0.)+d*b*t*1.9);
  vec3 vd=normalize(cameraPosition-p), sd=normalize(cross(tg,vd));
  p+=sd*position.x*(.011+.010*iA.w)*(1.-pow(t,1.6))*(.55+.45*smoothstep(0.,.25,t))*step(.004,h); // a blade that has not come up yet leaves no speck
  float sh=shadowAt(iP+vec3(0.,h*.6,0.),.003);
  vec3 dark=iC*vec3(.34,.42,.40), mid=iC, tip=mix(iC*1.25,vec3(.90,.86,.47),.45);
  vec3 c=mix(dark,mid,smoothstep(0.,.55,t)); c=mix(c,tip,smoothstep(.45,1.,t)*(.35+.65*sh));
  c*=mix(vec3(.58,.66,.80),vec3(1.07,1.03,.95),sh); c*=.86+.28*fract(iA.w*31.);
  vC=c; vW=p; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`, /* glsl */`
varying vec3 vC, vW; void main(){ gl_FragColor=vec4(vC,.42); }`);

// ------------------------------------------------------------------ bark
const WOOD_VS = GROUPS + /* glsl */`
attribute vec4 aS; attribute vec2 aG; // aS: along, around, radius, dead   aG: group, wild
varying vec3 vN, vW; varying vec4 vS; varying float vWild, vDis, vHi, vBl;
void main(){
  int g=int(aG.x+.5); vBl=blushAt(position,uGf[g].w); vec3 p=(uG[g]*vec4(position,1.)).xyz; vN=mat3(uG[g])*normal; p+=sway(p);
  vW=p; vS=aS; vWild=aG.y; vDis=uGf[g].x; vHi=uGf[g].y;
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
const WOOD_FS = GROUPS + /* glsl */`
varying vec3 vN, vW; varying vec4 vS; varying float vWild, vDis, vHi, vBl;
void main(){
  vec4 k=texture2D(uNoise,vec2(vS.x*.42+vS.y*.25,vS.y)), k2=texture2D(uNoise,vec2(vS.x*.30+vS.y*.2,vS.y*1.+.3));
  if(k2.r<vDis*1.25-.12) discard;
  if(k2.r*.35+vW.y*.10>uTreeReveal*1.4-.05) discard;
#ifdef SHADOW
  gl_FragColor=vec4(1.);
#else
  float f=clamp((k.b*.75+k2.a*.35-.05),0.,1.);
  vec3 bark=mix(vec3(.17,.075,.055), vec3(.47,.225,.115), smoothstep(.22,.52,f));
  bark=mix(bark, vec3(.79,.49,.25), smoothstep(.52,.74,f));
  bark=mix(bark, vec3(.93,.77,.55), smoothstep(.74,.92,f)*.8);
  bark=mix(bark, vec3(.36,.33,.38), smoothstep(.55,.75,k2.r)*.45);
  vec3 dead=mix(vec3(.45,.43,.45), vec3(.80,.76,.70), smoothstep(.28,.55,f));
  dead=mix(dead, vec3(.97,.93,.85), smoothstep(.55,.80,f));
  dead=mix(dead, vec3(.70,.50,.33), smoothstep(.64,.8,k2.r)*.45);
  float dm=smoothstep(.42,.58,vS.w+(k.b-.5)*.35);
  vec3 alb=mix(bark,dead,dm);
  alb*=1.-.55*smoothstep(.13,.0,abs(vS.w+(k.b-.5)*.35-.5))*step(.06,vS.z);
  alb=mix(alb, mix(vec3(.35,.30,.12),vec3(.62,.54,.22),f), vWild*.75);
  vec3 N=normalize(vN);
  float sh=shadowAt(vW+N*.035,.0017);
  vec3 c=paint(alb,normalize(N+(vec3(k.b,k2.r,k2.a)-.5)*.5),sh);
  float rim=1.-abs(dot(N,normalize(cameraPosition-vW)));
  c*=1.-.30*smoothstep(.55,1.,rim);
  c+=vec3(.20,.12,.02)*vHi*.5;
  c=mix(c,vermilion(c*1.25+.04),vBl*.92);
  c+=vec3(.30,.18,.03)*exp(-pow((vW.y-uGlowY)*1.6,2.))*.7;
  gl_FragColor=vec4(c,.55);
#endif
}`;
export const woodMat = () => mat(WOOD_VS, WOOD_FS);
export const woodShadowMat = () => mat(WOOD_VS, WOOD_FS, { defines: { SHADOW: 1 } });

// ------------------------------------------------------------------ needles
const NEEDLE_VS = GROUPS + /* glsl */`
attribute vec3 aDir; attribute vec2 aL; // length, random
attribute vec3 iP,iD,iN; attribute vec4 iA; // scale, seed, group, stray
varying vec3 vC; varying float vH;
void main(){
  int g=int(iA.z+.5); mat4 M=uG[g]; vec4 f=uGf[g]; mat3 R=mat3(M);
  float h=position.y, hue=fract(iA.y*7.13), r2=fract(aL.y*3.7+iA.y);
  vec3 Y=normalize(iD), X=normalize(cross(Y,abs(Y.y)<.92?vec3(0.,1.,0.):vec3(1.,0.,0.))), Z=cross(X,Y);
  float a=iA.y*6.283, ca=cos(a), sa=sin(a); vec3 X2=X*ca+Z*sa, Z2=-X*sa+Z*ca;
  vec3 d=normalize(X2*aDir.x+Y*aDir.y+Z2*aDir.z);
  float sc=iA.x;
  sc*=1.-smoothstep(iA.w-.001,iA.w+.10,uProgress)*step(.001,iA.w);
  sc*=1.-smoothstep(r2*.7,r2*.7+.3,f.x);
  sc*=smoothstep(0.,.35,uTreeReveal*1.4-.10*iP.y-.3*iA.y);
  sc*=1.+.10*uProgress*(1.-f.z)+.10*f.y;
  float L=aL.x*sc*.200;
  vec3 p=iP+d*L*h+vec3(0.,1.,0.)*L*h*h*.16;
  p=(M*vec4(p,1.)).xyz; vec3 base=(M*vec4(iP,1.)).xyz;
  p+=sway(p);
  p+=vec3(sin(uTime*2.3+iA.y*40.+p.x*3.),sin(uTime*1.9+iA.y*21.),cos(uTime*2.1+iA.y*33.))*.006*h*uWind*(1.+f.y*2.);
  vec3 dw=normalize(R*d), vd=normalize(cameraPosition-p), sd=normalize(cross(dw,vd)+1e-5);
  float w=(.0060+.0040*r2)*(sc>.01?1.:0.)*(h<.01?.75:(h<.7?1.15:.05));
  p+=sd*position.x*w;
  vec3 N=normalize(R*iN), Nd=normalize(N+dw*.85);
  float sh=shadowAt(base+N*.06+uSun*.10,.0024);
  float lit=smoothstep(-.10,.92,dot(Nd,uSun)+(hue-.5)*.30)*(.22+.78*sh);
  float lift=smoothstep(-.7,.7,N.y);
  vec3 deep=mix(vec3(.055,.150,.130),vec3(.11,.205,.105),hue);
  vec3 mid=mix(vec3(.12,.30,.17),vec3(.27,.39,.14),hue);
  vec3 tip=mix(vec3(.60,.63,.18),vec3(.90,.78,.30),r2);
  deep=mix(deep,vec3(.19,.32,.10),f.z); mid=mix(mid,vec3(.46,.63,.18),f.z); tip=mix(tip,vec3(.90,.94,.42),f.z);
  if(f.z<.5){ deep*=uLeaf; mid*=uLeaf; tip*=mix(vec3(1.),uLeaf,.7); }
  float t=h*.70+.06+.34*lit-.20*(1.-lift);
  vec3 c=mix(deep,mid,smoothstep(.12,.62,t));
  c=mix(c,tip,smoothstep(.41,.96,t)*(.10+.90*lit)*(.85+.15*uProgress+.15*f.z));
  c*=mix(vec3(.62,.72,.88),vec3(1.08,1.04,.94),lit);
  c*=.82+.36*fract(aL.y*9.1+iA.y*3.);
  c+=vec3(.16,.13,.02)*f.y*(.4+.6*h);
  c+=vec3(.10,.07,.01)*uGlow*h*lit+vec3(.42,.30,.06)*h*exp(-pow((p.y-uGlowY)*1.6,2.));
  c=mix(c,vermilion(c*1.12+.03),blushAt(iP,f.w)*.94);
  vC=c; vH=h;
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
const NEEDLE_FS = /* glsl */`varying vec3 vC; varying float vH; void main(){ gl_FragColor=vec4(vC,.22); }`;
export const needleMat = () => mat(NEEDLE_VS, NEEDLE_FS);
export const needleShadowMat = () => mat(NEEDLE_VS, NEEDLE_FS, { defines: { SHADOW: 1 } });

// ------------------------------------------------------------------ small things: dragonfly, shears, thread, cut faces
export const propMat = (o = {}) => mat(/* glsl */`
attribute vec3 aCol; uniform float uFlap, uFadeP; attribute float aWing;
varying vec3 vN, vC, vW; varying float vWg;
void main(){
  vec3 p=position; vWg=abs(aWing);
  if(vWg>.5){ float a=uFlap*(abs(position.x)); p.y+=a*(aWing>1.5?-.8:1.); }
  vec4 w=modelMatrix*vec4(p,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); vC=aCol;
  gl_Position=projectionMatrix*viewMatrix*w;
}`, /* glsl */`
varying vec3 vN, vC, vW; varying float vWg; uniform float uFadeP;
void main(){
  float n=texture2D(uNoise,gl_FragCoord.xy*.004).a;
  if(n>uFadeP*1.3-.05) discard;
  vec3 N=normalize(vN); if(!gl_FrontFacing) N=-N;
  vec3 c=paint(vC,N,1.);
  c+=vec3(.25)*pow(max(dot(reflect(-normalize(cameraPosition-vW),N),uSun),0.),12.)*(1.-vWg);
  gl_FragColor=vec4(vWg>.5?vC:c, vWg>.5?.72:1.);
}`, { alphaToCoverage: true, uniforms: { uFlap: { value: 0 }, uFadeP: { value: 1 } }, ...o });

// ------------------------------------------------------------------ loose needles drifting down
export const bitMat = () => mat(/* glsl */`
attribute vec3 iP,iD,iC; attribute float iK; varying vec3 vC; varying vec2 vQ; varying float vPet;
void main(){
  float dl=length(iD); vPet=smoothstep(.60,.40,dl); vQ=vec2(position.x,position.y*2.-1.);
  vec3 p=iP+iD*(position.y-.5)*.17*iK; vec3 vd=normalize(cameraPosition-p);
  p+=normalize(cross(iD,vd)+1e-5)*position.x*.011*iK*mix(1.-position.y*.8,1.15,vPet);
  vC=iC; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`, /* glsl */`varying vec3 vC; varying vec2 vQ; varying float vPet; void main(){
  vec3 c=vC; if(vPet>.5){ float w=.55+.45*vQ.y; if(vQ.x*vQ.x/(w*w+.05)+vQ.y*vQ.y>1.) discard; c=mix(c*vec3(.93,.72,.66),c,smoothstep(-.9,.3,vQ.y)); } // petals are rounded, blushed at the base
  gl_FragColor=vec4(c,.2); }`);

// ------------------------------------------------------------------ water
// SEA: aW is (along the shore, offshore, -) and aT points out to sea
const SWELL = /* glsl */`
float swell(float o, float a, float t){ float p=o*2.5+t*1.05+.6*sin(a*.7)+.35*sin(a*1.9+1.3), s=.5+.5*sin(p); return .085*(s*s*1.5-.45)*smoothstep(-.6,1.2,o)+.020*sin(a*1.3-t*.8+o*.9)*smoothstep(0.,2.,o); }
`;
export const waterMat = (extra, sea) => mat(SWELL + /* glsl */`
attribute vec3 aW; attribute vec2 aT; // aW: along, across, foam   aT: flow direction xz
varying vec3 vW, vA; varying vec2 vT;
void main(){ vW=position; vA=aW; vT=aT;
#ifdef SEA
  vA=vec3(aW.y*1.0,aW.x,0.); vW.y=swell(aW.y,aW.x,uTime);
#endif
  gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.); }`,
SWELL + /* glsl */`
uniform sampler2D uScene; uniform highp sampler2D uDepth; uniform vec2 uNF; uniform mat4 uVP; uniform vec4 uRip[16];
varying vec3 vW, vA; varying vec2 vT;
float lin(float d){ float z=d*2.-1.; return 2.*uNF.x*uNF.y/(uNF.y+uNF.x-z*(uNF.y-uNF.x)); }
void main(){
  vec2 uv=gl_FragCoord.xy/uRes;
  float sd=texture2D(uDepth,uv).r; if(sd<gl_FragCoord.z) discard;
  float zw=lin(gl_FragCoord.z), thick=lin(sd)-zw;
  vec3 mp=vW;
#ifdef SEA
  mp-=(cameraPosition-vW)*vW.y/max(cameraPosition.y-vW.y,.1); // the painted edge lies on the still surface, however the swell lifts it
#endif
  float m=smoothstep(.42,.95,maskAt(mp)); if(m<.02) discard;
  float t=uTime, ringLod=log2(max(1.,length(fwidth(vW.xz))*280.));
#ifdef SEA
  // the same strokes, but laid along the shore and carried in with the swell
  float ph=vA.x*2.5+t*1.05+.6*sin(vA.y*.7)+.35*sin(vA.y*1.9+1.3), crest=.5+.5*sin(ph);
  float drift=.5*sin(vW.x*.62+vW.z*.38+t*.05)+.5*sin(vW.z*.83-vW.x*.27+1.7-t*.04), open=smoothstep(.8,3.5,vA.x);
  vec2 q=vec2(vA.y*.105+drift*.05*open, vA.x*.20+t*.018+drift*.085*open); // out at sea the strokes loosen and cross
  float s1=texture2D(uNoise,q+vec2(t*.004,0.)).b;
  float s2=texture2D(uNoise,q*vec2(1.9,1.7)+vec2(.37-t*.010,.21+t*.012)).b;
  float s3=texture2D(uNoise,q*vec2(.8,3.1)+vec2(.11+t*.006,.55)).b;
  float big=texture2D(uNoise,vW.xz*.045+t*.003).r;
  float s4=texture2D(uNoise,q*vec2(1.3,2.6)+vec2(.63+t*.012,.17+t*.02)).b, rush=texture2D(uNoise,vW.xz*.42+vec2(0.,t*.02)).a;
#else
  vec2 q=vec2(vA.x*.105, vA.y*.20);
  float s1=texture2D(uNoise,q-vec2(t*.040,0.)).b;
  float s2=texture2D(uNoise,q*vec2(1.9,1.7)+vec2(.37-t*.098,.21)).b;
  float s3=texture2D(uNoise,q*vec2(.8,3.1)+vec2(.11-t*.060,.55)).b;
  float big=texture2D(uNoise,vA.xy*.055-vec2(t*.014,0.)).r;
  float s4=texture2D(uNoise,q*vec2(1.3,2.6)+vec2(.63-t*.115,.17)).b, rush=texture2D(uNoise,q*vec2(1.5,2.2)+vec2(.2-t*.260,.8)).b;
#endif
  float foam=vA.z;
  vec3 N=vec3((s1-.5)*.34+(s2-.5)*.2,1.,(s2-.5)*.34);
#ifdef SEA
  float dh=(swell(vA.x+.05,vA.y,t)-swell(vA.x-.05,vA.y,t))*10.; N.xz-=vT*dh*1.3;
#endif
  // rings: brush strokes laid round the place that was touched, carried outward as they spread, breaking up as the brush runs dry
  float ringL=0., ringD=0., ringG=0., ringB=0.;
  for(int i=0;i<16;i++){ vec4 r=uRip[i]; float age=t-r.z; if(r.w<=0.||age>4.) continue;
    vec2 dv=vW.xz-r.xy; float d=length(dv), x=d-age*.75, w=exp(-x*x*70.)*exp(-age*1.15)*r.w;
    float w2=exp(-pow(d-age*.75+.22,2.)*90.)*exp(-age*1.3)*r.w*.6;
    N.xz+=dv/max(d,.01)*(w-w2)*1.3*sin(x*30.);
    if(x>.30||x<-.62) continue;
    float a=atan(dv.y,dv.x)/6.28318, sd=fract(r.z*.731+r.x*.37), wet=exp(-age*RING_DRY)*min(r.w,1.);
    x+=(textureLod(uNoise,vec2(a*2.+sd,sd*3.7),1.).b-.5)*.07*smoothstep(.10,.70,d); // no circle drawn by hand is quite round
    float later=smoothstep(.18,.60,age), crest=exp(-x*x*mix(300.,420.,later))+later*(.60*exp(-pow(x+.19,2.)*420.)+.30*exp(-pow(x+.36,2.)*420.));
    float hair=textureLod(uNoise,vec2(a*2.+sd*5.1,x*.60+sd),ringLod).b, load=textureLod(uNoise,vec2(a*3.+sd*2.3,sd*7.9+x*.2),1.).b; // the hairs of the brush, and how much paint it holds along the way
    float on=smoothstep(.42,.66,crest*(.30+.62*sqrt(wet))+((hair-.5)*.75+(load-.5)*.55)*smoothstep(.02,.30,crest)*smoothstep(.02,.40,d));
    on*=mix(.42,.88,sqrt(wet))*mix(.62,1.,smoothstep(.34,.62,load))*smoothstep(.03,.22,wet); if(on>ringL){ ringL=on; ringB=hair; }
    ringD=max(ringD,exp(-pow(x+.09,2.)*260.)*wet*later); ringG+=w; }
  N=normalize(N);
  vec2 off=N.xz*.030*clamp(thick*1.5,0.,1.);
  if(texture2D(uDepth,uv+off).r<gl_FragCoord.z) off=vec2(0.);
  vec3 under=texture2D(uScene,uv+off).rgb;
  float dens=1.-exp(-thick*1.05);
  vec3 deep=mix(uWatA,uWatB,smoothstep(.25,.75,big*.6+s1*.4));
  vec3 c=mix(under*vec3(.86,.97,.88), deep, dens);
  float sh=shadowAt(vW+vec3((s1-.5)*.25,.0,(s2-.5)*.25),.003);
  c*=mix(vec3(.62,.72,.80),vec3(1.05,1.05,1.),sh);
  // reflections, found by walking the painted picture itself
  vec3 V=normalize(cameraPosition-vW), Rf=reflect(-V,normalize(vec3(N.x*.35,1.,N.z*.35)));
  float fr=pow(1.-max(dot(V,N),0.),3.2);
  vec3 refl=paperCol(vec2(uv.x,.55))*vec3(.80,.93,.90); float hit=0.;
  for(int i=1;i<=16;i++){ float l=.10+float(i*i)*.017; vec4 pc=uVP*vec4(vW+Rf*l,1.); vec3 pn=pc.xyz/pc.w*.5+.5;
    if(pn.x<0.||pn.x>1.||pn.y<0.||pn.y>1.) break;
    float ds=lin(texture2D(uDepth,pn.xy).r), dz=lin(pn.z)-ds;
    if(dz>0.&&dz<.55+l*.25){ refl=texture2D(uScene,pn.xy).rgb*.80; hit=1.; break; } }
  c=mix(c,refl,clamp(fr*.62+hit*.17,0.,.75)*smoothstep(0.,.25,thick));
  // brush lines carried by the current
  float lineK=1.;
#ifdef SEA
  lineK=mix(1.,smoothstep(.40,.60,texture2D(uNoise,vW.xz*.060+vec2(.3,t*.003)).a),open*.85);
#endif
  float ln=smoothstep(.60,.74,s1*.55+s3*.45); c=mix(c,uWatL*mix(.75,1.,sh),ln*.42*smoothstep(.05,.4,thick)*lineK);
  float dk=smoothstep(.42,.30,s2*.5+s3*.5); c=mix(c,c*vec3(.55,.72,.78),dk*.55);
  float fine=smoothstep(.70,.80,s2*.6+s1*.4+foam*.10); c=mix(c,vec3(.86,.94,.88),fine*(.45+.4*sh));
  float gl=smoothstep(.66,.76,s4*.7+s1*.3)*smoothstep(.12,.45,thick); c=mix(c,vec3(.62,.84,.76)*mix(.75,1.,sh),gl*.55); // long glints sliding downstream
  float fo=smoothstep(.62-.45*foam,.80-.40*foam,rush*.62+s3*.38)*smoothstep(.02,.25,foam); c=mix(c,vec3(.94,.965,.93)*mix(.82,1.,sh),fo*.92);
#ifdef SEA
  c=mix(c,uWatL*vec3(1.05,1.06,1.02),smoothstep(.45,1.,crest)*smoothstep(3.6,.6,vA.x)*.38); // light comes through a wave as it stands up
  float surf=smoothstep(2.3,.5,vA.x)*smoothstep(-.7,.1,vA.x), lace=texture2D(uNoise,vW.xz*.23+vec2(t*.006,0.)).a, back=fract(ph/6.2832-.25); // back: how long since the crest went by
  float brk=smoothstep(.80,.97,crest+(s4-.5)*.45)*surf+smoothstep(.55,.0,back)*smoothstep(.50,.62,lace+.10*surf)*surf*.85;
  float wash=smoothstep(.16,.03,thick+(lace-.5)*.16)*smoothstep(1.6,.2,vA.x+(rush-.5)*.5); // the lip of the wash, and foam round the stones
  float cap=smoothstep(.72,.80,s4*.5+s1*.5+(crest-.5)*.10)*smoothstep(1.6,2.6,vA.x)*.55;
  c=mix(c,vec3(.965,.965,.925)*mix(.80,1.,sh),clamp(max(max(brk,wash),cap),0.,.94));
#endif
#ifdef SEA
  ringL=min(1.,ringL*1.15); ringD*=1.3; // a tap has to show among the waves
#endif
  c*=1.-vec3(.34,.22,.17)*ringD; c=mix(c,vec3(.93,.97,.93),min(ringG,1.)*.14); // a little light and shade under the strokes
  c=mix(c,mix(uWatL*1.12,vec3(.95,.975,.94),smoothstep(.36,.62,ringB))*mix(.84,1.,sh),ringL);
  c=mix(c,vec3(.80,.87,.78),smoothstep(.10,.0,thick)*smoothstep(.35,.6,s2)*.55);
  c+=vec3(.05,.035,0.)*uGlow;
  c=mix(paperCol(uv),c,m);
  gl_FragColor=vec4(c,.75-.30*ringL);
}`, { uniforms: extra, defines: sea ? { SEA: 1, RING_DRY: '.9' } : { RING_DRY: '1.1' } });

// ------------------------------------------------------------------ dragonfly and shears
// Laid into the picture after the water and before the brushwork, so the same brush paints them.
// uBrushA is the paint mask they leave behind: lower means a finer brush there.
export const C = { uCres: { value: new THREE.Vector2(1, 1) }, uDepthC: { value: null }, uNFc: { value: new THREE.Vector2(1, 40) }, uDprC: { value: 1 } };
const FINE_VS = /* glsl */`
attribute vec3 aCol; attribute vec2 aUv; attribute float aWing, aK; uniform float uFlap;
varying vec3 vN, vC, vW, vP; varying vec2 vU; varying float vK;
void main(){
  vec3 p=position; vP=position; vU=aUv; vC=aCol; vK=aK;
  if(aWing>.5) p.y+=uFlap*abs(position.x)*(aWing>1.5?-.8:1.);
  vec4 w=modelMatrix*vec4(p,1.); vW=w.xyz; vN=mat3(modelMatrix)*normal;
  gl_Position=projectionMatrix*viewMatrix*w;
}`;
const FINE_FS = /* glsl */`
uniform float uFadeP, uTop, uDprC, uBiasC; uniform vec2 uCres, uNFc; uniform highp sampler2D uDepthC;
varying vec3 vN, vC, vW, vP; varying vec2 vU; varying float vK;
float linC(float d){ float z=d*2.-1.; return 2.*uNFc.x*uNFc.y/(uNFc.y+uNFc.x-z*(uNFc.y-uNFc.x)); }
float band(float x, float w){ float e=fwidth(x)*1.4; return 1.-smoothstep(w,w+e,abs(x)); }
vec3 wash3(vec3 lo, vec3 mid, vec3 hi, float d){ return mix(mix(lo,mid,smoothstep(.34,.50,d)),hi,smoothstep(.64,.80,d)); } // three washes, laid one over the other
void main(){
  vec2 uv=gl_FragCoord.xy/uCres; float vis=1.;
  if(uTop<.5){ // soft-edged where needles or stones pass in front
    float z=linC(gl_FragCoord.z)-uBiasC; vis=0.; vec2 px=1.6*uDprC/uCres;
    for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++) vis+=step(z,linC(texture2D(uDepthC,uv+vec2(float(i),float(j))*px).r)); vis=smoothstep(.2,.8,vis/9.);
  }
  float dis=texture2D(uNoise,gl_FragCoord.xy/uDprC/300.).a, show=smoothstep(dis-.16,dis+.16,uFadeP*1.4-.2)*vis; if(show<.01) discard;
  vec3 V=normalize(cameraPosition-vW), N=normalize(vN); if(dot(N,V)<0.) N=-N;
  vec3 K=normalize(vec3(-.55,.75,.55)*mat3(viewMatrix)), H=normalize(K+V); // a studio light that follows you
  vec3 ab=abs(N); ab/=ab.x+ab.y+ab.z;
  vec4 b1=texture2D(uNoise,vP.zy*2.2)*ab.x+texture2D(uNoise,vP.xz*2.2)*ab.y+texture2D(uNoise,vP.yx*vec2(1.2,3.0))*ab.z;
  float d=.55*(dot(N,K)*.5+.5)+.45*(dot(N,uSun)*.5+.5)+(b1.b-.5)*.34+(b1.a-.5)*.14, a=1.; vec3 c; // the light breaks up along brush marks
  if(vK>.5&&vK<1.5){ // wings: a thin wash, a few drawn veins
    float u=vU.x, v=vU.y, vein=0.;
    float wv=(b1.r-.5)*.22; // drawn by hand: they wander, and the brush runs dry in places
    vein=max(vein,smoothstep(.17,.03,abs(v-.70+.10*u+wv*.4))*step(u,.93)*.85); vein=max(vein,smoothstep(.13,.02,abs(v-.16*cos(u*1.5)+wv))*.60); vein*=smoothstep(.98,.55,u)*(.45+1.1*b1.a);
    float rim=smoothstep(.66,1.,abs(v))*(.18+.45*b1.a)+smoothstep(.90,1.,u)*.25, spot=smoothstep(.55,.75,v)*smoothstep(.765,.80,u)*smoothstep(.90,.87,u);
    vec3 film=mix(vec3(.80,.74,.62),vec3(.90,.58,.27),smoothstep(.34,.02,u)); film=mix(film,vec3(.97,.94,.86),smoothstep(.45,.75,d));
    c=mix(film,vec3(.42,.25,.17),max(vein*.75,rim)); c=mix(c,vec3(.60,.17,.11),spot*.85);
    a=mix(.52+.5*(b1.r-.5)+.24*smoothstep(.34,.02,u),.86,max(vein*.8,max(rim,spot)));
  } else if(vK<.5||vK>4.5){ // body and eyes
    c=wash3(vC*vec3(.44,.28,.38),vC,mix(vC*1.18,vec3(1.,.70,.42),.34),d); if(vK>4.5) c=mix(c,vec3(1.,.84,.70),smoothstep(.93,.98,dot(N,H))*.8);
  } else if(vK<2.5){ // steel: cool blue shadow, pale honed edge
    float st=texture2D(uNoise,vP.xy*vec2(1.5,.42)+.2).b; // long strokes pulled down the blade
    c=wash3(vec3(.30,.35,.45),vec3(.64,.68,.73),vec3(.93,.915,.86),d*.62+.14+.10*smoothstep(.35,.7,vU.y)+(st-.5)*.62); c=mix(c,vec3(.72,.58,.42),.30*smoothstep(.55,.72,b1.r));
  } else { // iron: ink-blue washes with a little rust
    c=wash3(vec3(.105,.110,.155),vec3(.215,.230,.290),vec3(.43,.455,.52),d); c=mix(c,vec3(.36,.23,.16),.34*smoothstep(.54,.74,b1.r));
  }
  gl_FragColor=vec4(clamp(c+vec3(.05,.034,.008)*uGlow,0.,1.),a*show);
}`;
export const fineMat = (top, bias) => mat(FINE_VS, FINE_FS, { transparent: true, depthTest: true, depthWrite: true,
  blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ConstantAlphaFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor, blendAlpha: .62,
  uniforms: { ...C, uFlap: { value: 0 }, uFadeP: { value: 1 }, uTop: { value: top }, uBiasC: { value: bias } } });

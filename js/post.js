// Turns the rendered garden into a painting:
//   scene -> water -> structure tensor -> anisotropic Kuwahara (wet brushwork) -> pigment and paper
// The dragonfly and shears join after the water, so they get the same brushwork as everything else.
import * as THREE from 'three';
import { U, C, waterMat } from './shaders.js';

const QUAD_VS = `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`;
const quadGeo = new THREE.PlaneGeometry(2, 2);
const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

class Pass {
  constructor(fs, uniforms) {
    this.m = new THREE.ShaderMaterial({ vertexShader: QUAD_VS, fragmentShader: 'precision highp float; varying vec2 vUv;\n' + fs, uniforms, depthTest: false, depthWrite: false });
    this.mesh = new THREE.Mesh(quadGeo, this.m); this.mesh.frustumCulled = false; this.s = new THREE.Scene(); this.s.add(this.mesh); this.u = uniforms;
  }
  go(r, target) { r.setRenderTarget(target); r.render(this.s, quadCam); }
}

export class Painter {
  constructor(renderer) {
    this.r = renderer;
    const v2 = () => ({ value: new THREE.Vector2() });
    this.paper = new Pass(/* glsl */`uniform sampler2D t; void main(){ gl_FragColor=texture2D(t,vUv); }`, { t: { value: null } });
    this.wu = { uScene: { value: null }, uDepth: { value: null }, uNF: v2(), uVP: { value: new THREE.Matrix4() }, uRip: { value: Array.from({ length: 16 }, () => new THREE.Vector4(0, 0, -99, 0)) } };
    this.waterScene = new THREE.Scene(); this.none = new THREE.Scene();
    this.water = [waterMat(this.wu), waterMat(this.wu, true)].map(m => { const w = new THREE.Mesh(new THREE.BufferGeometry(), m); w.frustumCulled = false; w.visible = false; this.waterScene.add(w); return w; }); // running water, and the sea

    this.tensor = new Pass(/* glsl */`uniform sampler2D t; uniform vec2 px;
      vec3 s(float x,float y){ return texture2D(t,vUv+px*vec2(x,y)).rgb; }
      void main(){
        vec3 a=s(-1.,-1.),b=s(0.,-1.),c=s(1.,-1.),d=s(-1.,0.),e=s(1.,0.),f=s(-1.,1.),g=s(0.,1.),h=s(1.,1.);
        vec3 gx=(c+2.*e+h-a-2.*d-f)*.25, gy=(f+2.*g+h-a-2.*b-c)*.25;
        gl_FragColor=vec4(dot(gx,gx),dot(gy,gy),dot(gx,gy),1.);
      }`, { t: { value: null }, px: v2() });
    this.blur = new Pass(/* glsl */`uniform sampler2D t; uniform vec2 px;
      void main(){ vec4 c=vec4(0.); float w=0.; for(int i=-4;i<=4;i++){ float k=exp(-float(i*i)/9.); c+=texture2D(t,vUv+px*float(i))*k; w+=k; } gl_FragColor=c/w; }`, { t: { value: null }, px: v2() });

    this.kuwa = new Pass(/* glsl */`uniform sampler2D t, ten; uniform vec2 px; uniform float uR;
      void main(){
        vec4 src=texture2D(t,vUv); vec3 g=texture2D(ten,vUv).xyz;
        if(g.x+g.y<.00002){ gl_FragColor=src; return; }
        float q=sqrt(max(0.,(g.x-g.y)*(g.x-g.y)+4.*g.z*g.z)), l1=.5*(g.x+g.y+q), l2=.5*(g.x+g.y-q);
        vec2 v=vec2(l1-g.x,-g.z); vec2 d=length(v)>0.?normalize(v):vec2(0.,1.);
        float phi=-atan(d.y,d.x), A=(l1+l2>0.)?(l1-l2)/(l1+l2):0.;
        float R=uR*mix(.42,1.,clamp(src.a,0.,1.)); if(R<1.){ R=1.; }
        float a=R*clamp((1.+A),.1,2.), b=R*clamp(1./(1.+A),.1,2.);
        float cp=cos(phi), sp=sin(phi); mat2 SR=mat2(.5/a,0.,0.,.5/b)*mat2(cp,-sp,sp,cp);
        int mx=int(sqrt(a*a*cp*cp+b*b*sp*sp)), my=int(sqrt(a*a*sp*sp+b*b*cp*cp));
        const float ze=.34; float zc=.58, eta=(ze+cos(zc))/(sin(zc)*sin(zc));
        // eight overlapping sectors, two vec4 at a time; one bilinear read covers a pair of neighbours
        vec4 rA=vec4(0.),gA=vec4(0.),bA=vec4(0.),wA=vec4(0.),qA=vec4(0.),rB=vec4(0.),gB=vec4(0.),bB=vec4(0.),wB=vec4(0.),qB=vec4(0.);
        for(int y=-my;y<=my;y++) for(int x=-mx-((mx+y)&1);x<=mx;x+=2){
          vec2 o=vec2(float(x)+.5,float(y)), w=SR*o; float r2=dot(w,w); if(r2>.25) continue;
          vec3 c=texture2D(t,vUv+o*px).rgb; vec2 e=ze-eta*w*w;
          vec4 a4=max(vec4(0.),vec4(w.y,-w.x,-w.y,w.x)+e.xyxy); a4*=a4;
          w=.70710678*vec2(w.x-w.y,w.x+w.y); e=ze-eta*w*w;
          vec4 b4=max(vec4(0.),vec4(w.y,-w.x,-w.y,w.x)+e.xyxy); b4*=b4;
          float gs=exp(-3.125*r2)/max(dot(a4+b4,vec4(1.)),1e-5), cc=dot(c,c); a4*=gs; b4*=gs;
          rA+=c.r*a4; gA+=c.g*a4; bA+=c.b*a4; wA+=a4; qA+=cc*a4; rB+=c.r*b4; gB+=c.g*b4; bB+=c.b*b4; wB+=b4; qB+=cc*b4;
        }
        vec4 iA=1./max(wA,1e-6), iB=1./max(wB,1e-6); rA*=iA; gA*=iA; bA*=iA; rB*=iB; gB*=iB; bB*=iB;
        vec4 vA=420.*max(qA*iA-rA*rA-gA*gA-bA*bA,0.), vB=420.*max(qB*iB-rB*rB-gB*gB-bB*bB,0.); vA*=vA; vB*=vB;
        vA=step(1e-6,wA)/(1.+vA*vA); vB=step(1e-6,wB)/(1.+vB*vB);
        vec4 o=vec4(dot(rA,vA)+dot(rB,vB),dot(gA,vA)+dot(gB,vB),dot(bA,vA)+dot(bB,vB),dot(vA+vB,vec4(1.)));
        vec3 k=o.w>0.?o.rgb/o.w:src.rgb; gl_FragColor=vec4(mix(k,src.rgb,mix(.36,.10,clamp(src.a,0.,1.))),src.a);
      }`, { t: { value: null }, ten: { value: null }, px: v2(), uR: { value: 4 } });

    this.final = new Pass(/* glsl */`uniform sampler2D t, raw, uNoise; uniform vec2 px, res; uniform float uTime, uGlow, uDpr;
      float L(vec3 c){ return dot(c,vec3(.3,.59,.11)); }
      void main(){
        vec2 sp=gl_FragCoord.xy/uDpr;                       // css pixels: the paper keeps its scale and never moves
        vec4 cl=texture2D(uNoise,sp/760.), gr=texture2D(uNoise,sp/300.), g2=texture2D(uNoise,sp/170.+.31);
        vec2 wob=(vec2(gr.a,g2.a)-.5)*px*2.6;               // a hand is never quite steady
        vec3 c=texture2D(t,vUv+wob).rgb;
        vec3 soft=vec3(0.); float w=0.; for(int i=0;i<5;i++){ float a=float(i)*1.25664+.3; soft+=texture2D(t,vUv+wob+vec2(cos(a),sin(a))*px*4.5).rgb; w+=1.; } soft/=w;
        float edge=clamp((L(soft)-L(c))*2.4,-.35,.55);      // pigment gathers where a wash dries
        c+=(c-soft)*.38;
        float paint=smoothstep(.02,.16,distance(c,vec3(.93,.89,.80))+.12*(1.-L(c)));
        float dens=1.+edge*.55*paint+((cl.r-.5)*.55+(gr.r-.5)*.30)*paint+(g2.g-.5)*.42*mix(.35,1.,paint);
        c=c-(c-c*c)*(dens-1.);
        c+=(g2.g-.5)*.030+(gr.b-.5)*.003;                   // tooth of the paper
        c=mix(vec3(L(c)),c,1.09);
        c=mix(c,c*vec3(1.045,1.012,.94)+vec3(.012,.006,0.),uGlow);
        vec2 q=vUv-.5; c*=1.-.08*smoothstep(.35,1.,dot(q,q)*1.9);
        gl_FragColor=vec4(c,1.);
      }`, { t: { value: null }, raw: { value: null }, uNoise: U.uNoise, px: v2(), res: v2(), uTime: U.uTime, uGlow: U.uGlow, uDpr: { value: 1 } });
    // the paper, and what is painted on it far away: a wooded valley in the mist behind the creek, peaks behind
    // the mountainside, open sea and islands behind the shore. It all stands on great rings round the garden, so it turns with it.
    this.bg = new Pass(/* glsl */`uniform vec3 uPapA, uPapB, uEye, uWatB, uWatL; uniform mat4 uInv; uniform float uFar, uWash, uTime, uAsp, uBroad; uniform vec4 uSpot; uniform sampler2D uNoise;
      float h1(float n){ return fract(sin(n*127.1)*43758.5453); }
      vec3 ring(vec3 D, float R){ vec2 d=D.xz, c=uEye.xz; float a=dot(d,d), b=dot(c,d), q=b*b-a*(dot(c,c)-R*R); if(q<0.) return vec3(0.,-9.,0.); float s=(-b+sqrt(q))/a; vec3 p=uEye+D*s; return vec3(atan(p.z,p.x),p.y,s); }
      vec4 N(vec2 p){ return textureLod(uNoise,p,0.); }
      // one range of peaks: how much paint, how sunlit, how much snow
      vec3 range(vec3 r, float R, float n, float H, float wide, float seed){
        float u=r.x/6.28318+.5, c=floor(u*n), top=-9., side=0., crown=1., reach=1.;
        for(float i=-2.;i<=2.;i++){ float id=mod(c+i+n,n), x=(u*n-(c+i+.5)-(h1(id+seed*9.)-.5)*.9)/n*6.28318*R, hh=H*(.50+.50*h1(id*3.1+seed*5.)), w=hh*wide*(.75+.6*h1(id+seed*3.))*(x>0.?1.15:.85);
          float y=hh*(1.-1.32*pow(min(1.6,abs(x)/w),.82)+.20*smoothstep(.25,.6,abs(x)/w)); if(y>top){ top=y; side=x; crown=hh; reach=w; } } // steep near the summit, easing into shoulders
        float j=N(vec2(u*7.,seed)).a-.5, j2=N(vec2(u*17.,seed+.3)).a-.5; top+=(j*1.05+j2*.42)*smoothstep(0.,.35,abs(side)/reach+.10);
        float down=clamp(crown-r.y,0.,9.), fan=side/(down+.55), wander=(N(vec2(r.y*.045+seed,u*2.)).r-.5)*down*1.3, spur=N(vec2(down*.060+crown,fan*.42+seed)).b; // gullies fan out from the summit
        float turn=side/reach*2.2+wander+(spur-.5)*(.5+.55*down); // the ridge wanders down from the summit, with spurs to either side
        float snow=smoothstep(.12,.42,r.y-crown*.66+(N(vec2(down*.075+crown*2.,fan*.62+seed)).b-.5)*2.5);
        return vec3(smoothstep(-.03,.05,top-r.y),smoothstep(.16,-.16,turn),snow);
      }
      // a wooded hillside: how much paint, how sunlit, and how high its ground stands here
      vec3 wood(vec3 r, float R, float n, float H, float tall, float seed){
        float u=r.x/6.28318+.5, a=N(vec2(u*2.,seed)).r, b=N(vec2(u*5.,seed+.37)).a, hill=H*(.30+.95*smoothstep(.22,.78,a))+(b-.5)*H*.42, c=floor(u*n), m=smoothstep(-.05,.10,hill-r.y), lit=.5;
        float grove=smoothstep(.40,.56,N(vec2(u*9.,seed+.71)).a+.10); // firs stand in groves, with gaps between
        for(float i=-2.;i<=2.;i++){ float id=mod(c+i+n,n), x=(u*n-(c+i+.5)-(h1(id+seed*9.)-.5)*.9)/n*6.28318*R, h=tall*(.40+.75*h1(id*1.7+seed*5.))*(.35+.65*grove), t=(hill+h-r.y)/h; if(t<0.||t>1.4) continue;
          float w=h*(.030+.215*t*(.72+.42*fract(t*4.6+h1(id)))); float k=smoothstep(w+.05,w-.05,abs(x+(b-.5)*.10)); if(k>m){ m=k; lit=smoothstep(.55,-.55,x/w); } }
        return vec3(m,lit,hill);
      }
      void main(){
        vec2 uv=vUv; vec3 c=mix(uPapA,uPapB,smoothstep(-.08,.62,uv.y)); c+=.018*(1.-smoothstep(.0,.8,length((uv-vec2(.55,.72))*vec2(1.1,1.)))); float al=0., spot=1.; vec3 page=c;
        if(uSpot.w>0.){ // a small scene keeps its far view close about it, with a ragged edge; uSpot: where it stands on the sheet, its scale, how wide
          vec2 q=(uv*2.-1.-uSpot.xy)/uSpot.z*vec2(uAsp,1.); float e=N(q*.19+uFar*.37).r-.5, e2=N(vec2(q.x*.21,q.y*.09)+uFar*.23).b-.5;
          spot=smoothstep(uSpot.w,uSpot.w*.62,length(q*vec2(.88,1.)-vec2(0.,.06))+e*.44+e2*.26); if(spot<.004) discard; }
        if(uFar>.5&&uWash>.01){
          vec4 a=uInv*vec4(uv*2.-1.,-1.,1.), b=uInv*vec4(uv*2.-1.,1.,1.); vec3 D=normalize(b.xyz/b.w-a.xyz/a.w); vec3 base=c;
          float edge=texture2D(uNoise,uv*vec2(1.1,.8)+.2).r, on=smoothstep(edge-.14,edge+.14,uWash*1.5-.25);
          if(uFar<1.5){
            for(int i=0;i<3;i++){ float f=float(i), R=19.-3.2*f; vec3 r=ring(D,R); if(r.y<-1.) continue;
              vec3 k=range(r,R,11.+4.*f,6.3-1.45*f,.95+.10*f,.13+f*.29); float g=N(vec2(r.y*.11+r.x*.6366,r.x*3.183+f*.3)).b, g2=N(vec2(r.x*.4775,r.y*.09+f*.2)).a;
              vec3 lit=mix(vec3(.885,.870,.845),vec3(.770,.775,.745),f*.5), shd=mix(vec3(.715,.745,.815),vec3(.510,.585,.665),f*.5), p=mix(shd,lit,k.y);
              p=mix(p,mix(vec3(.86,.89,.935),vec3(.985,.980,.960),k.y),k.z*(1.-.42*f)); p*=.93+.14*g2+.10*(g-.5);
              float mist=smoothstep(.25+.25*f,2.7-.30*f,r.y+(g2-.5)*1.6); float m=k.x*mist*(.80+.10*f)*on; c=mix(c,p,m); al=max(al,m);
              c=mix(c,base,(1.-smoothstep(.2,1.9-.25*f,r.y+(g2-.5)))*.55*on); // valley mist in front of the range behind
            }
          } else if(uFar>2.5){
            // morning in the valley: a wash of light above the woods, then hill behind hill, each paler than the last
            vec3 r=ring(D,19.); float n0=N(vec2(r.x*.3183,r.y*.05)).r, sky=smoothstep(8.2,3.2,r.y+(n0-.5)*3.)*smoothstep(-.5,1.5,r.y); c=mix(c,vec3(.845,.872,.850),sky*.42*on);
            vec2 gp=vec2((r.x+2.02)*19.,r.y-4.1); c=mix(c,vec3(1.,.945,.800),exp(-dot(gp*vec2(.7,1.),gp*vec2(.7,1.))*.075)*.55*on);
            for(int i=0;i<4;i++){ float f=float(i), R=19.-2.1*f; vec3 q=ring(D,R); if(q.y<-1.2) continue;
              vec3 k=wood(q,R,floor(150.+22.*f),4.7-1.42*f,.62+.46*f,.17+f*.23); float g=N(vec2(q.y*.10+f*.3,q.x*2.546)).b, g2=N(vec2(q.x*.637,q.y*.08+f*.2)).r; g=mix(g2,g,.22+.16*f);
              vec3 far=mix(vec3(.735,.785,.790),vec3(.455,.560,.500),f/3.), near=mix(vec3(.865,.868,.805),vec3(.665,.700,.510),f/3.); // cool in the shade, warm where the sun comes through
              vec3 p=mix(far,near,clamp(k.y*.62+(g-.5)*1.3+.12,0.,1.)); p*=.95+.13*(g2-.3);
              float deep=k.z-q.y, mist=smoothstep(2.9-.30*f,.15,deep+(g2-.5)*1.7), low=smoothstep(-.45,.95,q.y+(g2-.5)*1.3); float m=k.x*mist*low*(.66+.07*f)*on; c=mix(c,p,m); al=max(al,m);
              c=mix(c,mix(base,vec3(.930,.925,.880),.6),(1.-smoothstep(.1,2.5-.42*f,q.y+(g2-.5)*1.5))*(.50-.05*f)*on); // mist lying between the hills
            }
          } else {
            // the sun, low over the water
            vec3 r=ring(D,17.); vec2 sp=vec2((r.x+1.27)*17.,r.y-3.35); float n=N(vec2(r.x*.955,r.y*.13)).b, disc=smoothstep(.86,.78,length(sp)+(n-.5)*.10)*step(-1.,r.y);
            float halo=exp(-dot(sp,sp)*.10); c=mix(c,vec3(1.,.885,.735),halo*.42*on); c=mix(c,vec3(1.,.955,.830),disc*on); al=max(al,disc);
            // long flat clouds
            float cl=N(vec2(r.x*.3183+.2,r.y*.055+.3)).b*.62+N(vec2(r.x*.6366,r.y*.11)).r*.38, cm=smoothstep(.50,.66,cl)*smoothstep(1.9,3.2,r.y)*smoothstep(8.5,5.,r.y); c=mix(c,mix(vec3(.90,.775,.755),vec3(1.,.93,.83),smoothstep(.55,.75,cl)),cm*.55*on); al=max(al,cm*.7);
            // the sea going on, thinner and thinner, until it is only paper
            float s=-uEye.y/min(D.y,-1e-4); vec3 p=uEye+D*s; float d=length(p.xz); vec2 lv=p.xz-vec2(-7.5,-3.6), ld=vec2(.9035,.4286); float ls=min(8.36,dot(lv,ld)), land=length(lv-ld*ls)-mix(3.4,1.6,smoothstep(2.,8.,ls));
            float wob=.035*sin(p.x*.31+p.z*.22)+.030*sin(p.z*.43-p.x*.17+2.), st=N(vec2(atan(p.z,p.x)*.4775+wob*.3,d*.055+wob)).b, st2=N(vec2(atan(p.z,p.x)*.955+wob*.5,d*.13+.4+wob*1.6)).b;
            float w=smoothstep(19.,7.,d+(st-.5)*11.)*smoothstep(.4,2.,land+(st2-.5)*1.4)*step(D.y,-.001); vec3 sea=mix(mix(uWatB,uWatL,.55),base,.30+.30*smoothstep(7.,16.,d)); sea=mix(sea,vec3(.96,.96,.92),smoothstep(.62,.74,st2)*.5*smoothstep(.40,.60,N(p.xz*.035+.7).r));
            c=mix(c,sea,w*.72*on); al=max(al,w*.8);
            // islands
            for(int i=0;i<2;i++){ float f=float(i), R=17.-2.5*f; vec3 q=ring(D,R); float k=N(vec2(q.x*2.228,.2+f*.3)).a-.5, k2=N(vec2(q.x*5.09,.6)).a-.5, top=-1., side=0.;
              for(int j=0;j<5;j++){ float g=float(j)+f*5., x=(q.x-(-2.42+.47*float(j)+f*.20+(h1(g+3.)-.5)*.26))*R, ww=(1.1+2.3*h1(g+7.))*(x>0.?1.3:.8), hh=.45+1.55*h1(g*2.+1.)*h1(g+11.), y=hh*(1.-pow(min(1.,abs(x)/ww),.95+.7*h1(g+5.))); if(y>top){ top=y; side=x/ww; } }
              top+=(k*.75+k2*.30)*smoothstep(0.,.5,top); float lit=smoothstep(-.12,.12,side+(N(vec2(q.y*.12+f,q.x*3.18)).b-.5)*1.1);
              float m=smoothstep(-.02,.05,top-q.y)*step(.03,top)*smoothstep(-.10,.55,q.y+(k2+k)*.5)*on; vec3 ic=mix(vec3(.575,.625,.715),vec3(.845,.765,.695),lit*.75); c=mix(c,mix(ic,base,.34-.20*f),m*.85); al=max(al,m); }
          }
        }
        gl_FragColor=uBroad<0.?vec4(c,spot):vec4(mix(page,c,spot),al*.8*spot*uBroad); }`, { uPapA: U.uPapA, uPapB: U.uPapB, uWatB: U.uWatB, uWatL: U.uWatL, uNoise: U.uNoise, uTime: U.uTime, uEye: { value: new THREE.Vector3() }, uInv: { value: new THREE.Matrix4() }, uFar: { value: 0 }, uWash: { value: 0 }, uAsp: { value: 1 }, uBroad: { value: 1 }, uSpot: { value: new THREE.Vector4() } });
  }

  resize(w, h, dpr, maxPx) {
    this.r.setPixelRatio(dpr); this.r.setSize(w, h, false);
    const s = Math.min(dpr, Math.sqrt(maxPx / (w * h))), W = Math.max(2, Math.round(w * s)), H = Math.max(2, Math.round(h * s));
    [this.A, this.B, this.T1, this.T2, this.K].forEach(t => t && (t.depthTexture?.dispose(), t.dispose()));
    const o = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false };
    this.A = new THREE.WebGLRenderTarget(W, H, { ...o, samples: 4, depthBuffer: true });
    this.A.depthTexture = new THREE.DepthTexture(W, H, THREE.UnsignedIntType);
    this.B = new THREE.WebGLRenderTarget(W, H, { ...o, samples: 2, depthBuffer: true }); // two is enough: the brush smooths the rest
    const f = { ...o, type: THREE.HalfFloatType }, hw = W >> 1, hh = H >> 1;
    this.T1 = new THREE.WebGLRenderTarget(hw, hh, f); this.T2 = new THREE.WebGLRenderTarget(hw, hh, f);
    this.K = new THREE.WebGLRenderTarget(W, H, o);
    C.uCres.value.set(W, H); C.uDepthC.value = this.A.depthTexture; C.uDprC.value = W / w;
    this.W = W; this.H = H; this.hw = hw; this.hh = hh; this.dpr = dpr;
    this.brush = Math.min(4.3, 2.9 * Math.min(W * 1.25, H) / 1000 + .6); this.fineness ??= 1; // small scenes want a finer brush
  }

  // small scenes are laid over the sheet, edge over edge, and leave its brush size (alpha) as it is
  lay(over) { const m = this.bg.m; m.transparent = over; m.blending = over ? THREE.CustomBlending : THREE.NormalBlending; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor; }
  setWater(geo, sea) { this.water.forEach((w, i) => { w.visible = i === (sea ? 1 : 0); if (w.visible) w.geometry = geo; }); }

  // draw everything once before the curtain goes up, so nothing has to be prepared in the middle of play
  warm(views, eye, fine) {
    const was = [], geo = views[0].water; fine.traverse(o => { was.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; }); this.both = true; this.water.forEach(m => { m.visible = true; m.geometry = geo; });
    this.render(views, eye, fine); this.both = false; was.forEach(([o, v, f]) => { o.visible = v; o.frustumCulled = f; });
  }

  // views: the scenes on the sheet, usually one, three on the first page. Each is { wear, scene, cam, water, sea, far, wash, spot, box }:
  // wear() puts on that place's light and colours, box is its part of the sheet [x, y, w, h], spot is where its far view fades out,
  // and broad is how broad the brush is out there: below zero, the far view is laid softly over what is on the sheet already.
  // eye is the camera that the dragonfly and shears are seen through.
  render(views, eye, fine, glow = 0) {
    const r = this.r, { A, B, T1, T2, K, W, H } = this, bg = this.bg.u;
    const onto = (t, box) => { t.scissorTest = !!box; if (box) t.scissor.set(Math.floor(box[0] * W), Math.floor(box[1] * H), Math.ceil(box[2] * W), Math.ceil(box[3] * H)); r.setRenderTarget(t); };
    // three.js gathers up the samples of a smoothed sheet after every render; only the last render on each sheet needs it
    const put = (scene, cam, t, last) => { const n = t.samples; if (!last) t.samples = 0; r.render(scene, cam); t.samples = n; }, many = views.length !== 1 || !!views[0].spot;
    r.autoClear = false;
    U.uRes.value.set(W, H); bg.uAsp.value = W / H;
    onto(A); r.clear(true, true, true); if (many) { bg.uFar.value = 0; bg.uSpot.value.w = 0; bg.uBroad.value = 1; this.lay(false); put(this.bg.s, quadCam, A); } // bare paper first
    for (const v of views) {
      v.wear(); onto(A, v.box); bg.uEye.value.copy(v.cam.position); bg.uInv.value.multiplyMatrices(v.cam.matrixWorld, v.cam.projectionMatrixInverse); bg.uFar.value = v.far; bg.uWash.value = v.wash; v.spot ? bg.uSpot.value.set(...v.spot) : bg.uSpot.value.set(0, 0, 1, 0); bg.uBroad.value = v.broad ?? 1; this.lay(v.broad < 0);
      put(this.bg.s, quadCam, A); put(v.scene, v.cam, A, !many);
    }
    if (many) { onto(A); put(this.none, quadCam, A, true); }
    this.paper.u.t.value = A.texture; onto(B); r.clear(true, true, true); put(this.paper.s, quadCam, B);
    this.wu.uScene.value = A.texture; this.wu.uDepth.value = A.depthTexture;
    for (const v of views) {
      v.wear(); onto(B, v.box); if (!this.both) this.setWater(v.water, v.sea); this.wu.uNF.value.set(v.cam.near, v.cam.far); this.wu.uVP.value.multiplyMatrices(v.cam.projectionMatrix, v.cam.matrixWorldInverse);
      put(this.waterScene, v.cam, B);
    }
    onto(B); U.uGlow.value = glow; C.uNFc.value.set(eye.near, eye.far); r.clearDepth(); put(fine, eye, B, true);
    this.tensor.u.t.value = B.texture; this.tensor.u.px.value.set(1.2 / W, 1.2 / H); this.tensor.go(r, T1);
    this.blur.u.t.value = T1.texture; this.blur.u.px.value.set(1 / this.hw, 0); this.blur.go(r, T2);
    this.blur.u.t.value = T2.texture; this.blur.u.px.value.set(0, 1 / this.hh); this.blur.go(r, T1);
    this.kuwa.u.uR.value = this.brush * this.fineness; this.kuwa.u.t.value = B.texture; this.kuwa.u.ten.value = T1.texture; this.kuwa.u.px.value.set(1 / W, 1 / H); this.kuwa.go(r, K);
    this.final.u.t.value = K.texture; this.final.u.px.value.set(1 / W, 1 / H); this.final.u.res.value.set(W, H); this.final.u.uDpr.value = this.dpr; this.final.go(r, null);
  }
}

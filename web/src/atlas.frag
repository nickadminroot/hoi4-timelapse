#version 300 es
precision highp float;
precision highp usampler2D;
precision highp int;

out vec4 outPixel;
uniform usampler2D provinces; // id per pixel
uniform sampler2D ground;    // shaded relief, river, coastal distance, state id is separate
uniform usampler2D palette;  // previous and next [country | side, RGB | flags]
uniform usampler2D states;
uniform sampler2D change;
uniform sampler2D enemies;
uniform vec4 view;           // world origin xy, pixels per world unit, physical height
uniform vec4 show;           // relief, borders, contacts, grid
uniform vec2 world;
uniform vec2 selected;
uniform float t;
uniform float dpr;
uniform float heatmap;
uniform bool paper;
struct Field {uint prov; uint country; uint side; uint flags; vec3 color;};
ivec2 loc(uint id) {return ivec2(id & 255u,id>>8);}
vec3 unpackRGB(uint a){return vec3((a>>16)&255u,(a>>8)&255u,a&255u)/255.;}
Field fetch(ivec2 p) {
  p.x = (p.x+int(world.x))%int(world.x);
  p.y = clamp(p.y,0,int(world.y)-1);
  uint id=texelFetch(provinces,p,0).r;
  uvec4 pal=texelFetch(palette,loc(id),0);
  bool moving=((pal.x^pal.z)&65535u)!=0u;
  float stepT=moving?step(texelFetch(change,p,0).r,t):step(.5,t);
  uint a=stepT<.5?pal.x:pal.z;
  uint flags=(stepT<.5?pal.y:pal.w)>>24;
  vec3 c=unpackRGB(pal.y);
  if(t>0.) {
    float tween=moving && heatmap==0.?stepT:t;
    c=mix(c,unpackRGB(pal.w),tween);
  }
  return Field(id,a&65535u,a>>16,flags,c);
}
float testFlag(Field a,uint bit){return float((a.flags&bit)!=0u);}
float distLine(float p){return abs(fract(p+.5)-.5);}
float lattice(vec2 p,float period) {
  vec2 uv=p/period;
  vec2 d=abs(fract(uv+.5)-.5)*period*view.z/dpr;
  return (1.-smoothstep(.2,1.,min(d.x,d.y))) + .85*(1.-smoothstep(0.,2.4,max(d.x,d.y)));
}
float hostile(Field a,Field b) {
  if(a.country==b.country || a.side==b.side)return 0.;
  vec2 z=texelFetch(enemies,ivec2(a.country,b.country),0).rg;
  return mix(z.r,z.g,t);
}
float rnd(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
// Distance in pixels to the closest unlike axial neighbor. At high
// magnification bilinear country coverage alone leaves holes at corners.
float edge(vec4 same,vec2 q,float sw){
  bool left=q.x<.5,top=q.y<.5;
  float x=left?(top?same.y:same.w):(top?same.x:same.z);
  float y=top?(left?same.z:same.w):(left?same.x:same.y);
  vec2 d=abs(q-.5)*sw;
  return min(x==1.?100.:d.x,y==1.?100.:d.y);
}
void main(){
  float zoom=view.z/dpr;
  vec2 pixel=vec2(gl_FragCoord.x,view.w-gl_FragCoord.y);
  vec2 uv=view.xy+pixel/view.z;
  uv.x=mod(uv.x,world.x);
  vec3 ocean=paper?vec3(.857,.897,.934):vec3(.028,.075,.119);
  if(uv.y<0.||uv.y>=world.y){outPixel=vec4(ocean*(paper?.93:.54),1.);return;}
  vec2 cell=uv-.5;
  ivec2 p=ivec2(floor(cell));vec2 q=fract(cell);
  vec4 w=vec4((1.-q.x)*(1.-q.y),q.x*(1.-q.y),(1.-q.x)*q.y,q.x*q.y);
  Field a=fetch(p),b=fetch(p+ivec2(1,0)),c=fetch(p+ivec2(0,1)),d=fetch(p+ivec2(1));
  Field center=a;if(q.x>.5){if(q.y>.5)center=d;else center=b;}else if(q.y>.5)center=c;
  uint id=center.prov;
  bool wet=testFlag(center,8u)<.5;
  float border=0.,coast=0.,line=0.,inner=0.,province=0.,state=0.,coverage=wet?0.:1.;
  vec3 tone=center.color;
  vec3 soil=texture(ground,uv/world).rgb;
  if(a.prov!=b.prov||a.prov!=c.prov||a.prov!=d.prov||a.country!=b.country||a.country!=c.country||a.country!=d.country){
    vec4 land=vec4(testFlag(a,8u),testFlag(b,8u),testFlag(c,8u),testFlag(d,8u));
    float solid=dot(w,land);
    // The 50% contour joins adjacent samples. Thin internal borders scale
    // independently of the illuminated line between active opponents.
    float sw=max(zoom,.53);
    coast=1.-smoothstep(.04,1.00,abs(solid-.5)*sw);
    float detailK=smoothstep(1.8,4.8,sw);
    if(sw<3.)wet=solid<.5;
    coast=mix(coast,1.-smoothstep(0.,1.3,edge(wet?1.-land:land,q,sw)),detailK);
    if(paper){
      coverage=mix(smoothstep(.04,.96,solid),wet?0.:1.,detailK);
      coast=mix(4.*solid*(1.-solid),coast,detailK);
    }
    vec4 ww=w*land;
    if(!wet||(paper&&solid>.001)){
      float mixWeight=clamp(1.3/sw,.13,.85);
      vec3 mixed=(a.color*ww.x+b.color*ww.y+c.color*ww.z+d.color*ww.w)/max(.01,solid);
      tone=mix(tone,mixed,mixWeight+(1.-testFlag(center,8u))*(1.-mixWeight));
    }
    if(!paper&&solid>.001&&solid<.999){float k=1.-smoothstep(.07,.53,abs(solid-.5));coast*=mix(k,1.,detailK);}
    else if(!paper)coast=0.;
    if(!wet){
      vec4 countries=vec4(equal(uvec4(a.country,b.country,c.country,d.country),uvec4(center.country)));float share=dot(ww,countries);
      vec4 sides=vec4(equal(uvec4(a.side,b.side,c.side,d.side),uvec4(center.side)));float group=dot(ww,sides);
      float dm=mix(max(0.,share-.5)*sw,edge(countries,q,sw),detailK);
      if(share<solid-.00001){
        border=(1.-smoothstep(.1,1.2,mix(max(0.,group-.5)*sw,edge(sides,q,sw),detailK)))*step(.00001,solid-group);
        inner=(1.-smoothstep(.04,.78,dm));
        if(paper){
          float countryEdge=1.-smoothstep(.01,.52,max(0.,share-.5));
          float sideEdge=1.-smoothstep(.01,.52,max(0.,group-.5));
          inner*=mix(countryEdge,1.,detailK);
          border*=mix(sideEdge,1.,detailK);
        }
        if(show.z>.5){
          vec4 h=vec4(hostile(center,a),hostile(center,b),hostile(center,c),hostile(center,d));
          line=(1.-smoothstep(.52,1.64,dm))*min(1.,max(max(h.x,h.y),max(h.z,h.w)));
        }
      }
      if(show.y>.5 && (zoom>.48||selected.x==float(id))){
        vec4 provs=vec4(equal(uvec4(a.prov,b.prov,c.prov,d.prov),uvec4(id)));float same=dot(ww,provs);
        if(same<solid-.00001){
          float dp=edge(provs,q,sw);
          province=(1.-smoothstep(.38,1.48,dp))*smoothstep(2.,5.5,zoom);
          uvec4 st=uvec4(texelFetch(states,loc(a.prov),0).r,texelFetch(states,loc(b.prov),0).r,texelFetch(states,loc(c.prov),0).r,texelFetch(states,loc(d.prov),0).r);
          vec4 ss=vec4(equal(st,uvec4(texelFetch(states,loc(id),0).r)));
          if(dot(ww,ss)<solid-.00001)state=(1.-smoothstep(.38,1.53,edge(ss,q,sw)))*smoothstep(.48,1.62,zoom);
        }
      }
    }
  }
  float dist=soil.b*32.;
  vec3 outColor;
  float detail=show.x;
  float grid=show.w*lattice(uv,pow(2.,floor(log2(152./zoom))));
  if(paper){
    vec3 ink=vec3(.14,.155,.15);
    float shelf=exp(-dist*.21);
    vec3 sea=ocean+vec3(.044,.035,.026)*shelf;
    if(testFlag(center,16u)>.5)sea=mix(sea,center.color,.76);
    outColor=sea;
    if(coverage>0.){
      // Cool shadow on the slopes, warm paper visible at the crests.
      float hill=(soil.r-.50)*detail;
      outColor=tone+vec3(.31,.30,.28)*hill;
      outColor+=vec3(.010,.010,.017)*smoothstep(.21,.58,uv.y/world.y);
      outColor-=vec3(.064,.057,.044)*shelf;
      float river=soil.g*detail*mix(.30,.52,smoothstep(1.,5.,zoom));
      river*=mix(1.,smoothstep(.20,.64,soil.g),smoothstep(1.,5.,zoom));
      outColor=mix(outColor,vec3(.105,.145,.163),river);
      outColor*=1.-.18*testFlag(center,1u)*step(3.,mod((pixel.x-pixel.y)/dpr,9.));
      outColor*=1.-.095*testFlag(center,2u);
      outColor=mix(outColor,vec3(1.,.83,.43),testFlag(center,4u)*.27);
      outColor=mix(outColor,ink,max(max(province*.17,state*.12),inner*.30));
      outColor=mix(outColor,vec3(.41,.19,.14),border*.49);
      outColor=mix(sea,outColor,coverage);
    }
    outColor=mix(outColor,ink,grid*.12);
    outColor=mix(outColor,vec3(.13,.18,.23),coast*.37);
    if(float(id)==selected.x)outColor=mix(outColor,vec3(1.,.76,.28),.62+province*.34);
    if(float(id)==selected.y)outColor=mix(outColor,vec3(1.,.82,.5),.24);
    outColor=mix(outColor,vec3(.98,.91,.73),line*.58);
    outColor+=(rnd(floor(pixel/dpr))-.5)*.017;
    outPixel=vec4(outColor,1.);return;
  }
  if(wet){
    float glow=exp(-dist*.18);
    float steps=1.-smoothstep(.05,.5,distLine(sqrt(dist+1.)*1.05));
    outColor=ocean+vec3(.021,.19,.25)*glow+vec3(.017,.064,.082)*steps*exp(-dist*.064)*detail;
    outColor+=vec3(.072,.142,.17)*grid;
    if(testFlag(center,16u)>.5)outColor=mix(outColor,tone,.64);
  }else{
    float hill=(soil.r-.5)*detail;
    float strength=clamp(.457+hill*.54+.19*exp(-dist*.19)+.21*heatmap,.17,.95);
    outColor=vec3(.027,.046,.078)+tone*strength;
    outColor+=vec3(.051,.066,.084)*clamp(hill*2.,0.,1.);
    float river=detail*soil.g*smoothstep(.66,3.6,zoom);
    outColor=mix(outColor,vec3(.18,.54,.69),river*.57);
    outColor+=vec3(.027)*grid;
    outColor+=vec3(.07)*step(3.,mod((pixel.x-pixel.y)/dpr,9.))*testFlag(center,1u);
    outColor*=1.-.23*testFlag(center,2u);
    outColor+=tone*.18*testFlag(center,4u);
    outColor*=1.-max(max(province*.31,state*.25),inner*.38);
    outColor+=tone*state*.085;
    outColor=mix(outColor,mix(tone,vec3(1.),.24),border*.83);
  }
  outColor+=vec3(.23,.4,.46)*coast*.84;
  if(float(id)==selected.x)outColor=outColor*1.08+vec3(.09,.12,.15)+province*.3;
  if(float(id)==selected.y)outColor+=vec3(.052,.05,.04);
  outColor=mix(outColor,vec3(1.,.917,.7),line*.99);
  outColor+=(rnd(floor(pixel/dpr))-.5)*.022;
  outPixel=vec4(outColor,1.);
}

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
// Cubic reconstruction of categorical samples. The four weights sum to one,
// with zero slope at the ends of the support. The centre weight (.72) keeps
// even a one-texel island above 50% coverage at its centre. See hit() in renderer.ts.
vec4 kernel(float x) {
  float y=1.-x;
  return vec4(.14*y*y*y, .72+x*x*(.74*x-1.32), .72+y*y*(.74*y-1.32), .14*x*x*x);
}
vec4 slope(float x) {
  float y=1.-x;
  return vec4(-.42*y*y, x*(2.22*x-2.64), y*(2.64-2.22*y), .42*x*x);
}
// Hardware bilinear interpolation combines each pair of cubic taps.
vec3 terrain(ivec2 p,vec4 x,vec4 y){
  vec2 lo=vec2(x.x+x.y,y.x+y.y), hi=1.-lo;
  vec2 a=(vec2(p)-.5+vec2(x.y,y.y)/lo)/world;
  vec2 b=(vec2(p)+1.5+vec2(x.w,y.w)/hi)/world;
  return mix(mix(texture(ground,a).rgb,texture(ground,vec2(b.x,a.y)).rgb,hi.x),
             mix(texture(ground,vec2(a.x,b.y)).rgb,texture(ground,b).rgb,hi.x),hi.y);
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
  vec4 wx=kernel(q.x),wy=kernel(q.y);
  vec3 soil=zoom>1.?terrain(p,wx,wy):texture(ground,uv/world).rgb;
  Field cells[4];
  cells[0]=fetch(p);cells[1]=fetch(p+ivec2(1,0));
  cells[2]=fetch(p+ivec2(0,1));cells[3]=fetch(p+ivec2(1));
  uvec4 ids=uvec4(cells[0].prov,cells[1].prov,cells[2].prov,cells[3].prov);
  uvec4 owners=uvec4(cells[0].country,cells[1].country,cells[2].country,cells[3].country);
  Field center=cells[0];
  float border=0.,coast=0.,line=0.,inner=0.,province=0.,state=0.,halo=0.;
  // Only boundary cells need the outer ring. Keep controller and province
  // separate: the moving front may divide a single province between saves.
  if(any(notEqual(ids,ids.xxxx))||any(notEqual(owners,owners.xxxx))){
    vec4 dx=slope(q.x),dy=slope(q.y);
    vec4 mass=vec4(0.),gx=vec4(0.),gy=vec4(0.);
    vec4 total=vec4(0.),tx=vec4(0.),ty=vec4(0.);
    for(int j=0;j<4;j++){
      vec4 row=vec4(0.),derivative=vec4(0.);
      for(int i=0;i<4;i++){
        Field sampleCell;
        if(i>=1&&i<=2&&j>=1&&j<=2) sampleCell=cells[(j-1)*2+i-1];
        else sampleCell=fetch(p+ivec2(i-1,j-1));
        vec4 groupMask=vec4(equal(owners,uvec4(sampleCell.country)));
        total+=groupMask*(wx[i]*wy[j]);
        tx+=groupMask*(dx[i]*wy[j]);
        ty+=groupMask*(wx[i]*dy[j]);
        vec4 mask=vec4(equal(ids,uvec4(sampleCell.prov)))*groupMask;
        row+=mask*wx[i];derivative+=mask*dx[i];
      }
      mass+=row*wy[j];gx+=derivative*wy[j];gy+=row*dy[j];
    }
    int best=0;
    // Resolve the outer contour first. Internal subdivisions must not
    // pull the coast or front inward where two friendly provinces meet.
    for(int i=1;i<4;i++){
      if(total[i]>total[best] || (total[i]==total[best] && mass[i]>mass[best])) best=i;
    }
    center=cells[best];
    float sw=max(zoom,.65);
    for(int i=0;i<4;i++){
      Field other=cells[i];
      if(other.prov==center.prov&&other.country==center.country) continue;
      // Divide the difference in coverage by its analytic gradient to get
      // screen distance, keeping stroke width constant through bends and joins.
      bool outer=center.country!=other.country;
      vec4 mx=outer?tx:gx,my=outer?ty:gy,coverage=outer?total:mass;
      vec2 grad=vec2(mx[best]-mx[i],my[best]-my[i]);
      float d=(coverage[best]-coverage[i])*sw/max(.35,length(grad));
      float weight=smoothstep(0.,.085,coverage[i]);
      if(testFlag(center,8u)!=testFlag(other,8u)){
        coast=max(coast,weight*(1.-smoothstep(.05,1.16,d)));
        continue;
      }
      if(testFlag(center,8u)<.5)continue;
      if(center.side!=other.side) border=max(border,weight*(1.-smoothstep(.08,1.18,d)));
      if(center.country!=other.country){
        inner=max(inner,weight*(1.-smoothstep(.02,.82,d)));
        if(show.z>.5){
          float power=weight*hostile(center,other);
          float emphasis=testFlag(center,32u)*testFlag(other,32u);
          line=max(line,power*(1.-smoothstep(.48,1.55,d-emphasis*.42)));
          halo=max(halo,power*(1.-smoothstep(.6,2.8,d))*(.28+.24*emphasis));
        }
      }
      if(show.y>.5&&center.prov!=other.prov){
        province=max(province,weight*(1.-smoothstep(.25,1.4,d))*smoothstep(2.,5.5,zoom));
        if(texelFetch(states,loc(center.prov),0).r!=texelFetch(states,loc(other.prov),0).r)
          state=max(state,weight*(1.-smoothstep(.38,1.53,d))*smoothstep(.48,1.62,zoom));
      }
    }
  }
  uint id=center.prov;
  bool wet=testFlag(center,8u)<.5;
  vec3 tone=center.color;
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
    if(!wet){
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
    }
    outColor=mix(outColor,ink,grid*.12);
    outColor=mix(outColor,vec3(.13,.18,.23),coast*.37);
    if(float(id)==selected.x)outColor=mix(outColor,vec3(1.,.76,.28),.62+province*.34);
    if(float(id)==selected.y)outColor=mix(outColor,vec3(1.,.82,.5),.24);
    outColor=mix(outColor,ink,halo);
    outColor=mix(outColor,vec3(1.,.96,.83),line*.94);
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
  outColor=mix(outColor,vec3(1.,.57,.26),halo);
  outColor=mix(outColor,vec3(1.,.917,.7),line*.99);
  outColor+=(rnd(floor(pixel/dpr))-.5)*.022;
  outPixel=vec4(outColor,1.);
}

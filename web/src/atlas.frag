#version 300 es
precision highp float;
precision highp usampler2D;
precision highp int;

out vec4 outPixel;
uniform usampler2D provinces; // id per pixel
uniform highp sampler2D ground; // elevation, shelf distance, edge hint, river or interior anchor
uniform usampler2D palette;  // previous and next [country | side, RGB | flags]
uniform usampler2D states;
uniform highp sampler2D before,change,after;
uniform usampler2D outerPalette;
uniform vec3 phaseTime, hours;
uniform sampler2D enemies, fighting;
uniform highp sampler2D footprint;
uniform vec4 view;           // world origin xy, pixels per world unit, physical height
uniform vec4 show;           // relief, borders, contacts, grid
uniform vec2 world;
uniform vec3 selected;
uniform float t;
uniform float dpr;
uniform float heatmap;
uniform bool paper;
uniform bool film;
struct Field {uint prov; uint country; uint side; uint flags; vec3 color;};
ivec2 loc(uint id) {return ivec2(id & 255u,id>>8);}
vec3 unpackRGB(uint a){return vec3((a>>16)&255u,(a>>8)&255u,a&255u)/255.;}
float testFlag(Field a,uint bit){return float((a.flags&bit)!=0u);}
float distLine(float p){return abs(fract(p+.5)-.5);}
float lattice(vec2 p,float period) {
  vec2 uv=p/period;
  vec2 d=abs(fract(uv+.5)-.5)*period*view.z/dpr;
  return (1.-smoothstep(.2,1.,min(d.x,d.y))) + .85*(1.-smoothstep(0.,2.4,max(d.x,d.y)));
}
float hostile(Field a,Field b) {
  // Two opponents in a three-way war may share an inferred camp.
  if(a.country==b.country)return 0.;
  vec2 z=texelFetch(enemies,ivec2(a.country,b.country),0).rg;
  return mix(z.r,z.g,t);
}
float rnd(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
// Cardinal cubic basis and derivatives. The surface itself is never sampled
// as an image: screen width follows the gradient of each level curve.
vec4 cubic(float t0){
  float u=1.-t0;
  return vec4(u*u*u,4.-6.*t0*t0+3.*t0*t0*t0,4.-6.*u*u+3.*u*u*u,t0*t0*t0)/6.;
}
vec4 derivative(float t0){
  float u=1.-t0;
  return vec4(-.5*u*u,t0*(1.5*t0-2.),u*(2.-1.5*u),.5*t0*t0);
}
ivec2 at(ivec2 p){return ivec2((p.x+int(world.x))%int(world.x),clamp(p.y,0,int(world.y)-1));}
// Combine the cardinal basis with a binomial stencil, also used for picking.
float knot(vec4 v,int i){
  return .25*((i<4?v[i]:0.)+(i>0&&i<5?2.*v[i-1]:0.)+(i>1?v[i-2]:0.));
}
struct Votes {uvec4 ids;vec4 score;vec4 dx;vec4 dy;uvec4 refs;vec4 best;};
const uint NONE=0xffffffffu;
void vote(inout Votes v,uint id,vec3 w,uint ref){
  if(w.x<=.000001)return;
  bvec4 found=equal(v.ids,uvec4(id));
  if(!any(found)){
    int j=v.ids.x==NONE?0:v.ids.y==NONE?1:v.ids.z==NONE?2:3;
    if(v.ids[j]!=NONE){
      // Multi-way junction with a tiny fifth neighbour in the support.
      j=v.score.x<v.score.y?0:1;
      if(v.score.z<v.score[j])j=2;
      if(v.score.w<v.score[j])j=3;
      if(w.x<=v.score[j])return;
      v.score[j]=v.dx[j]=v.dy[j]=v.best[j]=0.;
    }
    v.ids[j]=id;
    found=equal(v.ids,uvec4(id));
  }
  vec4 mask=vec4(found);
  v.score+=mask*w.x;v.dx+=mask*w.y;v.dy+=mask*w.z;
  uvec4 replace=uvec4(greaterThan(mask*w.x,v.best));
  v.refs=v.refs*(uvec4(1)-replace)+uvec4(ref)*replace;
  v.best=max(v.best,mask*w.x);
}
int winner(Votes v){
  int j=v.score.x>=v.score.y?0:1;
  if(v.score.z>v.score[j])j=2;
  if(v.score.w>v.score[j])j=3;
  return j;
}
float separation(Votes v,int a,int b,float zoom){
  return (v.score[a]-v.score[b])*zoom/max(.0001,length(vec2(v.dx[a]-v.dx[b],v.dy[a]-v.dy[b])));
}
Field field(uint ref){
  uint id=ref>>2,k=ref&3u;
  uvec4 pair=(k==0u||k==3u)?texelFetch(outerPalette,loc(id),0):texelFetch(palette,loc(id),0);
  uint a=k<2u?pair.x:pair.z, shade=k<2u?pair.y:pair.w;
  return Field(id,a&65535u,a>>16,shade>>24,unpackRGB(shade));
}
// Compute the current and leading edges of the *same* travelling wave.
// Project less than a quarter of an interval. The difference in occupation
// grows in width where the motion is fast, and goes to zero at rest. Both
// kernels have compact support before eviction of the neighbouring fields.
vec2 phase(float arrival,float time,float hours){
  float lead=clamp(7./max(hours,1.),.075,.215);
  return smoothstep(vec2(-.28),vec2(.28),time+vec2(0.,lead)-(1.9*arrival-.45));
}
void territory(inout Votes v, inout vec4 loss,ivec2 p,uint id,uvec4 pair,vec3 w){
  uvec4 other=texelFetch(outerPalette,loc(id),0);
  uvec4 tags=uvec4(other.x,pair.x,pair.z,other.z)&65535u;
  uint ref=id<<2;
  bool transfer=(other.y&0x80000000u)!=0u;
  if(transfer){
    // Administrative changes have no moving battle or beachhead.
    if(t<.5)vote(v,tags.y,w,ref+1u);
    else vote(v,tags.z,w,ref+2u);
    return;
  }
  vec2 past=vec2(1.),now=vec2(0.),future=vec2(0.);
  if(tags.x!=tags.y&&(other.y&0x40000000u)==0u)past=phase(texelFetch(before,p,0).r,phaseTime.x,hours.x);
  if(tags.y!=tags.z)now=phase(texelFetch(change,p,0).r,phaseTime.y,hours.y);
  if(tags.z!=tags.w&&(other.w&0x40000000u)==0u)future=phase(texelFetch(after,p,0).r,phaseTime.z,hours.z);
  vec2 left=(1.-now)*(1.-future);
  vec4 current=vec4((1.-past.x)*left.x,past.x*left.x,now.x*(1.-future.x),future.x);
  vec4 soon=vec4((1.-past.y)*left.y,past.y*left.y,now.y*(1.-future.y),future.y);
  for(int i=0;i<4;i++)if(current[i]>0.){
    vote(v,tags[i],w*current[i],ref+uint(i));
    loss+=vec4(equal(v.ids,uvec4(tags[i])))*w.x*max(0.,current[i]-soon[i]);
  }
}
void main(){
  float zoom=view.z/dpr;
  vec2 pixel=vec2(gl_FragCoord.x,view.w-gl_FragCoord.y);
  vec2 uv=view.xy+pixel/view.z;
  uv.x=mod(uv.x,world.x);
  vec3 ocean=paper?vec3(.745,.835,.86):vec3(.028,.075,.119);
  if(uv.y<0.||uv.y>=world.y){outPixel=vec4(ocean*(paper?.93:.54),1.);return;}
  vec2 cell=uv-.5;
  ivec2 p=ivec2(floor(cell)),nearest=ivec2(uv);vec2 q=fract(cell);
  vec4 wx=cubic(q.x),wy=cubic(q.y),dx=derivative(q.x),dy=derivative(q.y);
  vec4 info=texelFetch(ground,nearest,0);
  uint primary=texelFetch(provinces,nearest,0).r;
  uvec4 colors=texelFetch(palette,loc(primary),0),around=texelFetch(outerPalette,loc(primary),0);
  bool motion=(((colors.x^colors.z)|(around.x^colors.x)|(around.z^colors.z))&65535u)!=0u;
  // Inverse displacement with compact support. The radius is bounded by
  // both banks and any third province. The maximum slope of .48*(1-r²)²
  // is below one: the curve cannot fold over or leave an island behind.
  vec2 shift=vec2(0.),axis=vec2(0.),shear=vec2(0.);
  vec2 attacks=(show.z>.5&&heatmap<.5)?texelFetch(fighting,loc(primary),0).gb:vec2(0.);
  float push=attacks.x-attacks.y;
  if(push!=0.){
    vec4 area=texelFetch(footprint,loc(primary),0);
    vec2 offset=uv-area.xy;
    offset.x-=world.x*round(offset.x/world.x);
    axis=area.zw;
    float r2=max(.001,dot(axis,axis));
    float f=max(0.,1.-dot(offset,offset)/r2);
    shift=.48*push*f*f*axis;
    shear=1.92*push*f*offset/r2;
  }
  bool bent=any(notEqual(shift,vec2(0.)));
  bool edge=info.b>.70||motion||bent;
  Votes emptyVotes=Votes(uvec4(NONE),vec4(0),vec4(0),vec4(0),uvec4(0),vec4(0));
  Votes nations=emptyVotes, districts=emptyVotes;
  vec3 land=vec3(0.);
  vec4 loss=vec4(0.);
  float wash=0., pressure=0., flowing=0.;
  vec4 surface=vec4(0.);
  float channel=0.;
  // Hydrography is separate from political influence, so changing flags at
  // a port cannot move the shoreline. Mountains use the elevation spline.
  for(int j=0;j<4;j++)for(int i=0;i<4;i++){
    vec4 s=texelFetch(ground,at(p+ivec2(i-1,j-1)),0);
    channel+=(s.a<.99?s.a:0.)*wx[i]*wy[j];
    surface+=vec4(s.x*255.*vec3(wx[i]*wy[j],dx[i]*wy[j],wx[i]*dy[j]),s.y*wx[i]*wy[j]);
  }
  if(edge){
    // Most support windows cover one or two provinces. Sum the basis once
    // per province before looking up its palette. Only moving samples need
    // individual arrival times. Rare four-way corners use the general path.
    // Reserve the four core samples before considering the outer support.
    uvec4 candidates=uvec4(primary,NONE,NONE,NONE);
    for(int c=0;c<4;c++){
      uint id=texelFetch(provinces,at(p+ivec2(c%2,c/2)),0).r;
      if(!any(equal(candidates,uvec4(id)))) {
        if(candidates.y==NONE)candidates.y=id;
        else if(candidates.z==NONE)candidates.z=id;
        else candidates.w=id;
      }
    }
    bool anyMotion=motion||bent;
    for(int j=0;j<6;j++){
      float sy=knot(wy,j),gy=knot(dy,j);
      for(int i=0;i<6;i++){
        float sx=knot(wx,i);
        ivec2 pos=at(p+ivec2(i-2,j-2));
        uint id=texelFetch(provinces,pos,0).r;
        float anchor=step(.99,texelFetch(ground,pos,0).a);
        vec3 w=vec3(sx*sy,knot(dx,i)*sy,sx*gy)*(1.+7.*anchor);
        if(!any(equal(candidates,uvec4(id)))){
          if(candidates.y==NONE)candidates.y=id;
          else if(candidates.z==NONE)candidates.z=id;
          else if(candidates.w==NONE)candidates.w=id;
          else {
            uvec4 pal=texelFetch(palette,loc(id),0);
            bool dry=(pal.y&0x08000000u)!=0u;
            land+=dry?w:-w;
            if(dry){
              uvec4 aux=texelFetch(outerPalette,loc(id),0);
              if((((pal.x^pal.z)|(aux.x^pal.x)|(aux.z^pal.z))&65535u)!=0u)anyMotion=true;
              else if(!bent)vote(nations,pal.x&65535u,w,(id<<2)+1u);
            }
            continue;
          }
        }
        vec4 mask=vec4(equal(candidates,uvec4(id)));
        districts.score+=mask*w.x;
        districts.dx+=mask*w.y;
        districts.dy+=mask*w.z;
      }
    }
    districts.ids=candidates;
    districts.refs=(candidates<<2u)+1u;
    for(int i=0;i<4;i++)if(candidates[i]!=NONE){
      uint id=candidates[i];
      uvec4 pal=texelFetch(palette,loc(id),0), aux=texelFetch(outerPalette,loc(id),0);
      vec3 w=vec3(districts.score[i],districts.dx[i],districts.dy[i]);
      bool dry=(pal.y&0x08000000u)!=0u;
      land+=dry?w:-w;
      if(!dry)continue;
      if(show.z>.5&&heatmap<.5){
        pressure+=w.x*texelFetch(fighting,loc(id),0).r;
        // Fade suppression across joins as the moving area changes saves.
        bool moving=((pal.x^pal.z)&65535u)!=0u && (aux.y&0x80000000u)==0u;
        bool moved=((aux.x^pal.x)&65535u)!=0u && (aux.y&0x40000000u)==0u;
        bool pending=((aux.z^pal.z)&65535u)!=0u && (aux.w&0x40000000u)==0u;
        flowing+=w.x*(moving?1.:max(moved?1.-smoothstep(0.,.55,t):0.,pending?smoothstep(.45,1.,t):0.));
      }
      if((((pal.x^pal.z)|(aux.x^pal.x)|(aux.z^pal.z))&65535u)!=0u)anyMotion=true;
      else if(!bent)vote(nations,pal.x&65535u,w,(id<<2)+1u);
    }
    if(anyMotion){
      // Resample only the political field. Rivers, the coastline, province
      // borders, relief and picking retain their geographic coordinates.
      if(bent){
        cell-=shift;
        p=ivec2(floor(cell));q=fract(cell);
        wx=cubic(q.x);wy=cubic(q.y);dx=derivative(q.x);dy=derivative(q.y);
      }
      for(int j=0;j<6;j++){
        float sy=knot(wy,j),gy=knot(dy,j);
        for(int i=0;i<6;i++){
          ivec2 pos=at(p+ivec2(i-2,j-2));
          uint id=texelFetch(provinces,pos,0).r;
          uvec4 pal=texelFetch(palette,loc(id),0), aux=texelFetch(outerPalette,loc(id),0);
          if((pal.y&0x08000000u)==0u)continue;
          bool fixedCell=(((pal.x^pal.z)|(aux.x^pal.x)|(aux.z^pal.z))&65535u)==0u;
          if(!bent&&fixedCell)continue;
          float sx=knot(wx,i);
          float anchor=step(.99,texelFetch(ground,pos,0).a);
          vec3 w=vec3(sx*sy,knot(dx,i)*sy,sx*gy)*(1.+7.*anchor);
          // Apply the chain rule so the outline keeps its screen width.
          w.yz+=shear*dot(w.yz,axis);
          if(fixedCell)vote(nations,pal.x&65535u,w,(id<<2)+1u);
          else territory(nations,loss,pos,id,pal,w);
        }
      }
    }
  }
  float border=0.,coast=0.,line=0.,inner=0.,province=0.,state=0.,halo=0.;
  float sw=max(zoom,.5);
  // Integrate the two fills over a physical pixel at the curve. Do not
  // widen the outline or blur either region when zooming out.
  float coverage=1., neighbourWeight=0.;
  vec3 neighbourColor=vec3(0.);
  bool wet=edge?land.x<0.:(colors.y&0x08000000u)==0u;
  int best=0;
  if(edge){
    float shore=abs(land.x)/max(.0001,length(land.yz));
    coast=1.-smoothstep(.03,1.13,shore*sw);
    coverage=smoothstep(-.67,.67,shore*view.z);
    float score=-1.;
    for(int i=0;i<4;i++)if(districts.ids[i]!=NONE&&districts.score[i]>score){
      bool water=testFlag(field(districts.refs[i]),8u)<.5;
      if(water==wet){best=i;score=districts.score[i];primary=districts.ids[i];}
    }
    colors=texelFetch(palette,loc(primary),0);
  }
  Field center=field((primary<<2)+(t<.5?1u:2u));
  bool geographic=heatmap>.5;
  bool exact=true;
  if(edge&&!wet){
    int leader=winner(nations);
    Field controller=field(nations.refs[leader]);
    if(show.z>.5&&!geographic){
      // Only lighten the defending side, between the leading edge and
      // the exact colour boundary. Never show a second parallel outline.
      float weight=max(.001,land.x*.5+.5);
      float changeAhead=loss[leader]/weight;
      float defend=(nations.score[leader]-loss[leader])/weight;
      wash=smoothstep(.025,.19,changeAhead)*(1.-smoothstep(.44,.62,defend));
    }
    // The winning country controls both the fill and the outline. A
    // reference can also point to the *same province* in an outer save.
    // Reading its current palette in that case cuts squares into the front.
    if(!geographic){
      exact=controller.country==center.country;
      if(!exact)center=controller;
    }
    for(int i=0;i<4;i++){
      if(i!=leader&&nations.score[i]>.0001){
        Field other=field(nations.refs[i]);
        float d=separation(nations,leader,i,sw);
        float weight=smoothstep(0.,.045,nations.score[i]);
        float blend=(1.-smoothstep(-.67,.67,d*view.z/sw))*weight;
        if(blend>neighbourWeight){neighbourWeight=blend;neighbourColor=other.color;}
        if(controller.side!=other.side)border=max(border,weight*(1.-smoothstep(.08,1.18,d)));
        inner=max(inner,weight*(1.-smoothstep(.02,.82,d)));
        if(show.z>.5){
          float power=weight*hostile(controller,other);
          // A combat report follows the same contour as the two fills.
          float fire=power*smoothstep(0.,.7,pressure)*(1.-smoothstep(.65,1.8,d/sw));
          wash=max(wash,.68*fire*(1.-smoothstep(.05,.75,flowing)));
          float emphasis=testFlag(controller,32u)*testFlag(other,32u);
          // Inside a film close-up distinguish this track from simultaneous
          // fighting on neighbouring lines, including other local wars.
          if(film && selected.z>.5){
            power*=mix(.21,1.,emphasis);
            emphasis*=3.;
          }
          // Leave a pair of light banks visible around the blue river pen.
          float bank=show.x*smoothstep(.012,.14,channel)*smoothstep(1.,3.,zoom)*(.51+.045*zoom);
          line=max(line,power*(1.-smoothstep(.41,1.47,d-emphasis*.42-bank)));
          halo=max(halo,power*(1.-smoothstep(.6,2.8,d))*(.28+.24*emphasis));
        }
      }
      if(show.y>.5&&i!=best&&districts.score[i]>.001&&testFlag(field(districts.refs[i]),8u)>.5){
        float d=separation(districts,best,i,sw);
        province=max(province,(1.-smoothstep(.2,1.12,d))*smoothstep(2.,5.5,zoom));
        if(texelFetch(states,loc(primary),0).r!=texelFetch(states,loc(districts.ids[i]),0).r)
          state=max(state,(1.-smoothstep(.31,1.34,d))*smoothstep(.48,1.62,zoom));
      }
    }
  }
  uint id=primary;
  bool peaceful=(texelFetch(outerPalette,loc(primary),0).y&0x80000000u)!=0u;
  bool fixedTag=((colors.x^colors.z)&65535u)==0u;
  vec3 tone=geographic||(exact&&(fixedTag||peaceful))?
    mix(unpackRGB(colors.y),unpackRGB(colors.w),peaceful?smoothstep(0.,1.,t):t):center.color;
  if(!geographic&&!peaceful&&!wet)tone=mix(tone,neighbourColor,neighbourWeight);
  float dist=surface.w*32.;
  vec2 grad=surface.yz;
  float slope=length(grad);
  float hill=clamp((surface.x-108.)*.002+dot(grad,vec2(.058,.066))/sqrt(1.+.022*slope*slope),-.43,.41);
  // Keep every second or fourth contour as a major curve. Fade the minor
  // ones out on steep faces when their separation approaches the stroke width.
  float spacing=zoom/max(.0001,slope);
  float minor=distLine((surface.x-1.5)/6.)*6.*spacing;
  float major=distLine((surface.x-1.5)/24.)*24.*spacing;
  float ridge=max((1.-smoothstep(.12,.94,minor))*smoothstep(4.,10.,6.*spacing)*.61,
                  (1.-smoothstep(.18,1.12,major))*smoothstep(3.,8.,24.*spacing));
  ridge*=smoothstep(.34,1.5,slope)*smoothstep(1.15,3.8,zoom)*smoothstep(1.,4.,dist);
  vec3 outColor;
  float detail=show.x;
  float grid=show.w*lattice(uv,pow(2.,floor(log2(152./zoom))));
  if(paper){
    vec3 ink=vec3(.14,.155,.15);
    float shelf=exp(-dist*.25);
    vec3 sea=ocean+vec3(.093,.073,.054)*shelf;
    if(film){
      // Quiet, screen-locked paper grain behind the film's unboxed charts.
      float hatch=cos((pixel.x+pixel.y)*1.28);
      sea=vec3(.847,.893,.929)+.021*shelf+.006*hatch;
    }
    if(testFlag(center,16u)>.5)sea=mix(sea,center.color,.76);
    outColor=sea;
    if(!wet){
      // Cool shadow on the slopes, warm paper visible at the crests.
      float light=dot(grad,vec2(.37,.48))*inversesqrt(10.+dot(grad,grad));
      float altitude=smoothstep(105.,195.,surface.x);
      // At close range relief follows the same height bands as the
      // contour lines. Preserve relief on distant, compressed mountain ranges.
      float local=smoothstep(3.,10.,zoom);
      float level=(surface.x-1.5)/6.;
      float hypsometry=(floor(level-.5)+smoothstep(-.55,.55,(fract(level-.5)-.5)*6.*spacing))/20.;
      float reliefInk=(.062*altitude+.16*light)*smoothstep(.4,3.3,dist);
      reliefInk=mix(reliefInk,(.052*light+.19*(hypsometry-.88))*smoothstep(.4,3.3,dist),local*.78);
      // Reserve highlights on pale neutral paper, even at high elevations.
      vec3 bright=min(vec3(1.),(1.-tone)*4.2);
      outColor=tone+detail*(bright*max(0.,reliefInk)*vec3(1.,.97,.87)
        +min(reliefInk,0.)*vec3(1.12,1.,.78)-ridge*vec3(.086,.077,.062));
      outColor-=vec3(.032,.026,.018)*shelf;
      outColor*=1.-.18*testFlag(center,1u)*step(3.,mod((pixel.x-pixel.y)/dpr,9.));
      outColor*=1.-.095*testFlag(center,2u);
      outColor=mix(outColor,vec3(1.,.83,.43),testFlag(center,4u)*.27);
      outColor=mix(outColor,ink,max(max(province*.17,state*.12),inner*.30));
      outColor=mix(outColor,vec3(.27,.16,.11),border*.54);
    }
    if(coverage<1.) {
      vec3 adjacent=sea;
      if(wet&&nations.score.x>0.)adjacent=field(nations.refs[winner(nations)]).color;
      outColor=mix(adjacent,outColor,coverage);
    }
    outColor=mix(outColor,ink,grid*.12);
    outColor=mix(outColor,vec3(.13,.24,.28),coast*.59);
    if(float(id)==selected.x)outColor=mix(outColor,vec3(1.,.76,.28),.62+province*.34);
    if(float(id)==selected.y)outColor=mix(outColor,vec3(1.,.82,.5),.24);
    outColor=mix(outColor,ink,halo*.56*(1.-.82*wash));
    outColor=mix(outColor,vec3(1.,.986,.93),wash*.53);
    outColor=mix(outColor,vec3(1.,.96,.83),line*.94);
    outColor+=(rnd(floor(pixel/dpr))-.5)*.017;
    outPixel=vec4(outColor,1.);return;
  }
  if(wet){
    float glow=exp(-dist*.18);
    float steps=1.-smoothstep(.06,.45,distLine(sqrt(dist+1.)*.76));
    outColor=ocean+vec3(.021,.19,.25)*glow+vec3(.012,.043,.062)*steps*exp(-dist*.064)*detail;
    outColor+=vec3(.072,.142,.17)*grid;
    if(testFlag(center,16u)>.5)outColor=mix(outColor,tone,.64);
  }else{
    hill=(hill-.23*ridge)*detail;
    float strength=clamp(.457+hill*.54+.19*exp(-dist*.19)+.21*heatmap,.17,.95);
    outColor=vec3(.027,.046,.078)+tone*strength;
    outColor+=vec3(.051,.066,.084)*clamp(hill*2.,0.,1.);
    outColor+=vec3(.027)*grid;
    outColor+=vec3(.07)*step(3.,mod((pixel.x-pixel.y)/dpr,9.))*testFlag(center,1u);
    outColor*=1.-.23*testFlag(center,2u);
    outColor+=tone*.18*testFlag(center,4u);
    outColor*=1.-max(max(province*.31,state*.25),inner*.38);
    outColor+=tone*state*.085;
    outColor=mix(outColor,mix(tone,vec3(1.),.24),border*.83);
  }
  if(coverage<1.) {
    vec3 adjacent=ocean+vec3(.021,.19,.25);
    if(wet&&nations.score.x>0.)adjacent=vec3(.027,.046,.078)+field(nations.refs[winner(nations)]).color*.647;
    outColor=mix(adjacent,outColor,coverage);
  }
  outColor+=vec3(.23,.4,.46)*coast*.84;
  if(float(id)==selected.x)outColor=outColor*1.08+vec3(.09,.12,.15)+province*.3;
  if(float(id)==selected.y)outColor+=vec3(.052,.05,.04);
  outColor=mix(outColor,vec3(1.,.57,.26),halo);
  outColor=mix(outColor,vec3(1.,.986,.93),wash*.42);
  outColor=mix(outColor,vec3(1.,.917,.7),line*.99);
  outColor+=(rnd(floor(pixel/dpr))-.5)*.022;
  outPixel=vec4(outColor,1.);
}

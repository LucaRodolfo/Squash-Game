shader_type spatial;
render_mode cull_disabled;
uniform sampler2D albedo_texture : source_color, filter_linear_mipmap_anisotropic, hint_default_white;
uniform vec4 tint : source_color = vec4(1.);
uniform vec3 emission : source_color = vec3(0.);
uniform float emission_energy = 1.;
uniform bool kit_swap = false;
uniform bool floor_surface = false;
uniform bool floor_sheen = false;
uniform bool open_sky = false;
instance uniform bool rooftop = false;
uniform float cutoff = 0.;
uniform float saturation = 1.09;
uniform float brightness = 1.16;
uniform float roughness : hint_range(0,1) = .7;
instance uniform bool meadow = false;
instance uniform float hit_flash = 0.0;
uniform bool player = true;
uniform bool tin_band = false;
group_uniforms Bands;
uniform float low = .02;
uniform float high = .52;
uniform float mid = .46;
uniform float softness = .012;
uniform vec3 shadow_tint : source_color = vec3(.34902,.32549,.64314);
uniform float shadow_strength = .76;
uniform float shadow_keep = 1.07;
group_uniforms Edges;
uniform vec3 rim_color : source_color = vec3(.58039,.91765,1.);
uniform float rim_power = 2.4;
uniform float rim_threshold = .29;
uniform float rim_softness = .02;
uniform float rim_strength = .69;
uniform float rim_shadow = .08;
uniform float specular_strength = .045;
uniform float specular_threshold = .95;
uniform float specular_softness = .008;
uniform sampler2D studio_atlas : source_color, repeat_enable, filter_linear;
uniform float studio_strength = 0.;
uniform float line_emission = 0.;
uniform float studio_strip = 2.;
uniform float studio_power = 4.;
varying vec3 world_pos;
float band(float x,float t,float s){
 float w=max(max(.0005,s),clamp(fwidth(x)*.55,.001,.06));
 return smoothstep(t-w,t+w,x);
}
float coverage(vec3 pos) {
 vec2 offset=vec2(abs(pos.x)-1.9,pos.z-4.9);
 offset.y-=3.3*clamp(floor(offset.y/3.3+.5),-1.,1.);
 return .72+.13*(1.-smoothstep(0.,4.5,dot(offset,offset)))+.15*smoothstep(0.,4.8,pos.y);
}
vec3 rail(float side,vec3 tint_color,vec3 pos,vec3 n,vec3 eye,vec3 paint,float edge) {
 vec3 start=vec3(side*3.2,5.21,0.)-pos;
 vec3 axis=vec3(0.,-2.44/9.75,1.);
 vec3 ray=start+axis*clamp(-dot(start,axis)/dot(axis,axis),0.,9.75);
 float dist=length(ray);
 vec3 l=normalize(ray);
 float facing=max(0.,dot(n,l));
 float diffuse=.25*facing+.75*band(facing,.30,.12);
 float sheen=pow(max(0.,dot(n,normalize(l+eye))),26.)*smoothstep(0.,.28,facing);
 float outline=edge*smoothstep(-.12,.52,dot(n,l));
 return tint_color*(8./(1.8+dist*dist+1.8*dist))*(diffuse*(.95*paint+.15)+.76*sheen+2.1*outline);
}
void vertex(){
 world_pos=(MODEL_MATRIX*vec4(VERTEX,1.)).xyz;
 if(tin_band && abs(VERTEX.z+4.875)<.01 && VERTEX.y>.38 && VERTEX.y<=.4301)
   VERTEX.y=VERTEX.y>.405 ? .48 : .43;
}
void fragment(){
 vec4 paint=texture(albedo_texture,UV)*tint*COLOR;
 if(paint.a<cutoff) discard;
 if(kit_swap){
   float blue=smoothstep(.2,.29,(paint.b-max(paint.r,paint.g))/max(paint.b,.001));
   paint.rgb=mix(paint.rgb,paint.bgr*vec3(1.05,.55,.9),blue);
 }
 if(!FRONT_FACING) NORMAL=-NORMAL;
 ALBEDO=max(vec3(0.),mix(vec3(dot(paint.rgb,vec3(.2126,.7152,.0722))),paint.rgb,saturation))*brightness;
 METALLIC=0.;
 ROUGHNESS=roughness;
 EMISSION=emission*emission_energy + ALBEDO*line_emission;
 if(floor_surface){
   float sun=open_sky ? 1. : coverage(world_pos);
   float gap=min(3.2-abs(world_pos.x),world_pos.z);
   float edge=.72+.28*smoothstep(0.,.48,gap);
   ALBEDO*=edge*mix(vec3(.72,.86,1.),vec3(1.),sun);
   if(floor_sheen){
     float sheen=sun*(1.-smoothstep(0.,6.5,world_pos.z));
     EMISSION+=edge*sheen*vec3(.060,.048,.038);
   }
 }
 if(studio_strength>0.){
   vec3 n=normalize(NORMAL),v=normalize(VIEW);
   vec3 ray=normalize((INV_VIEW_MATRIX*vec4(reflect(-v,n),0.)).xyz);
   vec2 st=vec2(atan(ray.z,ray.x)*.159155+.5,(acos(clamp(ray.y,-1.,1.))*.31831+studio_strip)/3.);
   float fresnel=pow(1.-clamp(abs(dot(n,v)),0.,1.),studio_power);
   EMISSION+=texture(studio_atlas,st).rgb*(.035+fresnel*studio_strength);
 }
 EMISSION=mix(EMISSION,vec3(1.),hit_flash);
}
void light(){
 // Band the angle only. A shadow or spotlight falloff scales the result once.
 float d=dot(LIGHT,NORMAL);
 float upper=band(d,high,softness);
 float ramp=mid*band(d,low,softness)+(1.-mid)*upper;
 float glint=band(dot(NORMAL,normalize(LIGHT+VIEW)),specular_threshold,specular_softness);
 if(player){
   if(LIGHT_IS_DIRECTIONAL){
     float sun=meadow ? 1. : coverage(world_pos);
     vec3 key=mix(vec3(.56,.71,1.),vec3(1.23,1.06,.87),sun);
     float lit=ramp*ATTENUATION;
     vec3 shade=mix(vec3(1.),shadow_tint*shadow_keep*2.,shadow_strength);
     vec3 diffuse=mix(shade,key,lit);
     vec3 n=mat3(INV_VIEW_MATRIX)*NORMAL;
     float up=n.y;
     float edge=band(.65*up-.55*d,.18,.04);
     float f=pow(clamp(1.-dot(NORMAL,VIEW),0.,1.),rim_power);
     float rim=band(f,rim_threshold,rim_softness)*mix(rim_shadow,1.,edge);
     vec3 highlights=(1.-lit)*shadow_tint*.10*shadow_strength;
     highlights+=(1.-upper)*band(up,.42,.025)*(ALBEDO+.08)*vec3(.08,.22,.32);
     highlights+=band(-up,.38,.04)*(1.-lit)*(ALBEDO+.04)*vec3(.26,.12,.06);
     highlights+=upper*glint*key*(.16*ALBEDO+.068)*ATTENUATION;
     if(rooftop){
       vec3 eye=mat3(INV_VIEW_MATRIX)*VIEW;
       diffuse*=vec3(.70,.67,.86);
       float outline=max(f,rim*.76);
       highlights+=rail(-1.,vec3(.00857,.82279,1.),world_pos,n,eye,ALBEDO,outline);
       highlights+=rail(1.,vec3(1.,.01521,.2705),world_pos,n,eye,ALBEDO,outline);
     }else{
       highlights+=rim_color*(.35+.65*sqrt(ALBEDO))*rim*rim_strength;
       highlights+=vec3(1.,.68,.31)*rim*rim_strength*band(d,.38,.05)*sun;
     }
     float ink=.70*band(f,.78,.025);
     DIFFUSE_LIGHT+=diffuse*(1.-ink)*(1.-hit_flash);
     SPECULAR_LIGHT+=mix(highlights,vec3(.014,.011,.046),ink)*(1.-hit_flash);
   }
 }else{
   float sun=floor_surface && !open_sky ? coverage(world_pos) : 1.;
   vec3 radiance=LIGHT_COLOR*ATTENUATION/PI;
   DIFFUSE_LIGHT+=radiance*ramp*(.15+.85*sun);
   SPECULAR_LIGHT+=radiance*upper*glint*specular_strength;
 }
}

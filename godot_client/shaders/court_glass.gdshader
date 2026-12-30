shader_type spatial;
render_mode blend_mix, depth_draw_never, cull_disabled, unshaded, shadows_disabled;
uniform vec4 tint : source_color = vec4(.4,.7,.95,1.);
uniform sampler2D albedo_texture : source_color, hint_default_white;
uniform float opacity : hint_range(0,1) = .09;
uniform sampler2D studio_atlas : source_color, repeat_enable, filter_linear;
uniform float studio_strength = 0.;
uniform float studio_strip = 0.;
uniform float studio_power = 4.;
uniform bool cobalt = false;
uniform bool rear = false;
varying vec3 pos;
void vertex(){
 pos = (MODEL_MATRIX*vec4(VERTEX,1.)).xyz;
}
void fragment(){
 vec4 c=texture(albedo_texture,UV)*tint;
 ALBEDO=c.rgb*COLOR.rgb;
 float height = pos.y / (4.57-2.44*pos.z/9.75);
 if(!rear){
   float rail = exp(-18.*abs(height-1.));
   float shade = smoothstep(.1,.95,height);
   ALBEDO*=.51+.49*shade;
   if(cobalt){
     ALBEDO+=vec3(.01,.31,.58)*rail + vec3(.017,.04,.051)*shade;
   }
 }
 if(studio_strength>0.){
   vec3 n=normalize(NORMAL),v=normalize(VIEW);
   vec3 ray=normalize((INV_VIEW_MATRIX*vec4(reflect(-v,n),0.)).xyz);
   vec2 st=vec2(atan(ray.z,ray.x)*.159155+.5,(acos(clamp(ray.y,-1.,1.))*.31831+studio_strip)/3.);
   float fresnel=pow(1.-clamp(abs(dot(n,v)),0.,1.),studio_power);
   ALBEDO+=texture(studio_atlas,st).rgb*(.032+fresnel*studio_strength*.58);
 }
 ALPHA = c.a*opacity;
}


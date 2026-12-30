shader_type spatial;
render_mode cull_front, unshaded;
uniform float width : hint_range(0,.01,.0001) = .002;
uniform vec3 ink : source_color = vec3(.04,.045,.105);
void vertex(){
 vec4 p=MODELVIEW_MATRIX*vec4(VERTEX,1.);
 p.xyz+=normalize(MODELVIEW_NORMAL_MATRIX*NORMAL)*width;
 POSITION=PROJECTION_MATRIX*p;
}
void fragment(){ ALBEDO=ink; }

shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_back, shadows_disabled, fog_disabled;

uniform vec3 beam_color : source_color = vec3(.68,.84,1.);
uniform float strength = .12;
uniform float source_radius = .14;
uniform float end_radius = 1.7;
varying vec3 source;
varying vec3 axis;

void vertex(){
	source = (MODELVIEW_MATRIX*vec4(0.,.5,0.,1.)).xyz;
	axis = -MODELVIEW_MATRIX[1].xyz;
}

void fragment(){
	// Estimate the scattered light at the nearest approach of the camera ray
	// to the fixture axis. Fade to zero before hitting the proxy cone's rim.
	vec3 a = source-VIEW*dot(VIEW,source);
	vec3 b = axis-VIEW*dot(VIEW,axis);
	float t = clamp(-dot(a,b)/max(dot(b,b),.001),0.,1.);
	float r = length(a+t*b)/mix(source_radius,end_radius,t);
	float radial = 1.-smoothstep(.02,.96,r);
	float distance_fade = (1.-smoothstep(.54,.95,t))*exp(-4.7*t);
	ALBEDO = beam_color;
	ALPHA = strength * radial * distance_fade;
}

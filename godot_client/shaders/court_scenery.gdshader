shader_type spatial;
render_mode unshaded, cull_disabled, fog_disabled;
uniform sampler2D albedo_texture : source_color, hint_default_white, filter_linear_mipmap_anisotropic, repeat_enable;
uniform vec4 tint : source_color = vec4(1.0);
uniform bool day = false;
uniform bool skyline = false;
uniform bool foliage = false;
uniform bool beacon = false;
uniform float energy = 1.;
varying vec3 pos;
void vertex(){
	pos = (MODEL_MATRIX*vec4(VERTEX,1.)).xyz;
}
void fragment(){
	vec4 paint = texture(albedo_texture,UV) * tint * COLOR;
	if(foliage && paint.a < .46) discard;
	vec3 rgb = paint.rgb*energy;
	if(skyline){
		float distance_fade = smoothstep(23.,104.,distance(pos,CAMERA_POSITION_WORLD));
		float haze = min(.86,distance_fade*.78+.27*smoothstep(0.,18.,-pos.y));
		if(beacon) {
			float pulse = cos(TIME*4.2+floor(pos.x*.06));
			rgb *= .075+smoothstep(.69,.98,pulse);
		}
		vec3 mist = mix(vec3(.42,.128,.32),vec3(.14,.114,.31),smoothstep(-1.,9.,pos.y));
		rgb = mix(rgb,mist,haze+.064);
		rgb += vec3(.08,.013,.033)*smoothstep(1.,12.,-pos.y);
	}
	if(!skyline && !foliage){
		vec3 zenith = mix(vec3(.005,.008,.07),vec3(.44,.71,1.),day ? 1. : 0.);
		rgb = mix(rgb,zenith,1.-smoothstep(.014,.115,UV.y));
	}
	ALBEDO = rgb;
}

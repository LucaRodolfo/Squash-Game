shader_type spatial;
render_mode cull_disabled, diffuse_burley, specular_schlick_ggx;

uniform vec4 tint : source_color = vec4(1.0);
uniform sampler2D albedo_texture : source_color, hint_default_white, filter_linear_mipmap_anisotropic;
uniform sampler2D normal_texture : hint_normal, filter_linear_mipmap_anisotropic;
uniform sampler2D orm : hint_default_white, filter_linear_mipmap_anisotropic;
uniform bool textured = false;
uniform float metal = 0.0;
uniform float roughness = 0.6;
uniform vec3 emission : source_color = vec3(0.);
uniform float emission_energy = 0.;
uniform float line_emission = 0.;
uniform int venue = 0;
uniform bool floor_surface = false;
uniform bool neon = false;
uniform bool cloth = false;
uniform bool ribbon = false;
uniform bool blades = false;
uniform bool turf = false;
uniform bool limewash = false;
uniform bool deck = false;
uniform bool boardwalk = false;
uniform sampler2D studio_atlas : source_color, repeat_enable, filter_linear;
uniform float studio_strength = 0.;
uniform float studio_strip = 0.;
uniform float studio_power = 4.;
varying vec3 world_pos;

void vertex(){
	world_pos = (MODEL_MATRIX*vec4(VERTEX,1.)).xyz;
}

float mottling(vec2 p){
	vec2 i = floor(p);
	vec2 f = smoothstep(vec2(0.),vec2(1.),fract(p));
	vec4 v = vec4(dot(i,vec2(31.71,73.03)))+vec4(0.,31.71,73.03,104.74);
	vec4 w = fract(sin(v)*4375.453);
	return mix(mix(w.x,w.y,f.x),mix(w.z,w.w,f.x),f.y);
}

void fragment(){
	if(!FRONT_FACING) NORMAL = -NORMAL;
	ALBEDO = texture(albedo_texture,UV).rgb*tint.rgb*COLOR.rgb;
	METALLIC = metal;
	ROUGHNESS = roughness;
	if(textured){
		vec3 data = texture(orm,UV).rgb;
		AO = data.r;
		AO_LIGHT_AFFECT = .82;
		ROUGHNESS = clamp(data.g,.22,.94);
		METALLIC = data.b;
		NORMAL_MAP = texture(normal_texture,UV).rgb;
		NORMAL_MAP_DEPTH = floor_surface ? .46 : .68;
	}
	EMISSION = emission*emission_energy+ALBEDO*line_emission;
	vec2 p = vec2(abs(world_pos.x),world_pos.z);
	if(turf){
		vec2 st = world_pos.xz * vec2(1.6,6.);
		float grass = .25*mottling(st*.21)+.32*mottling(st)+.43*mottling(st*3.8);
		ALBEDO *= (.36+.66*grass)*vec3(.67,.81,.64);
	}
	if(blades){
		EMISSION += ALBEDO*vec3(.55,.51,.39);
		ALBEDO *= .54;
	}
	if(limewash){
		float joint = min(3.2-p.x,p.y);
		float corner = max(3.2-p.x,p.y);
		float d = min(corner,world_pos.y);
		ALBEDO *= .80+.20*smoothstep(0.,.48,d+joint);
	}
	if(floor_surface && venue==0) {
		ALBEDO *= vec3(.67,.61,.42);
		ROUGHNESS = max(.31,ROUGHNESS);
	}
	if(floor_surface && venue==1) ALBEDO *= vec3(.91,.9,.96);
	if(floor_surface && venue==2){
		ALBEDO *= vec3(.68,.70,.76);
		ROUGHNESS = max(ROUGHNESS,.415);
		float d = min(3.2-p.x,p.y);
		EMISSION += vec3(.003,.142,.233)*exp(-9.*max(d,0.));
		// Diffuse spill from the inlaid strips, clipped at the ends of each segment.
		float short_line = abs(p.y-5.465);
		float half_line = length(vec2(p.x,min(0.,p.y-5.49)));
		float box_side = length(vec2(p.x-1.575,p.y-clamp(p.y,5.49,7.09)));
		float box_end = length(vec2(min(0.,p.x-1.55),p.y-7.115));
		float strip = min(min(half_line,short_line),min(box_side,box_end));
		EMISSION += vec3(.004,.124,.215)*exp(-14.*strip);
	}
	if(cloth){
		ALBEDO *= vec3(.64,.62,.61);
		EMISSION += ALBEDO * .084;
	}
	// Keep the LED cores saturated under bright direct light and ACES.
	if(neon){
		ALBEDO *= .18;
		EMISSION *= vec3(.18,.56,.89);
		SPECULAR = .07;
	}
	if(deck){
		ALBEDO *= .47;
		float edge = min(abs(p.x-7.13),abs(abs(p.y-4.875)-7.13));
		float bench = length(vec2(p.x-5.13,max(abs(abs(p.y-5.25)-2.03)-1.05,0.)));
		EMISSION += vec3(.47,.012,.162)*(.63*exp(-4.*edge)+exp(-3.5*bench));
		EMISSION += vec3(.006,.075,.15)*exp(-2.4*abs(p.x-3.24));
	}
	if(boardwalk){
		ALBEDO *= vec3(.87,.82,.76);
		float dist = length(vec2(p.x-4.781,mod(p.y+1.13,1.74)-.87));
		EMISSION += vec3(.74,.354,.064)*exp(-7.*dist);
	}
	if(ribbon){
		float v = fract(UV.x-.139*UV.y);
		float band = smoothstep(.694,.707,v)-smoothstep(.753,.764,v);
		float slash = smoothstep(.774,.786,v)-smoothstep(.924,.935,v);
		vec3 pixels = vec3(.01,.08,.51)+vec3(.014,.46,.95)*slash+vec3(.93,1.29,1.51)*band;
		EMISSION = pixels*(.9+.1*cos(UV.y*102.));
	}
	if(studio_strength>0.){
		vec3 n = normalize(NORMAL), v = normalize(VIEW);
		vec3 ray = normalize((INV_VIEW_MATRIX*vec4(reflect(-v,n),0.)).xyz);
		vec2 st = vec2(atan(ray.z,ray.x)*.159155+.5,(acos(clamp(ray.y,-1.,1.))*.31831+studio_strip)/3.);
		float f = pow(1.-clamp(abs(dot(n,v)),0.,1.),studio_power);
		EMISSION += texture(studio_atlas,st).rgb*(.013+f*studio_strength)*(1.-ROUGHNESS);
	}
}

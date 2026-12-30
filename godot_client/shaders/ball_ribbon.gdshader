shader_type spatial;
render_mode unshaded, blend_mix, depth_draw_never, cull_disabled, fog_disabled;

uniform vec4 points[72];
uniform int count = 0;
uniform float clock = 0.0;
uniform float flame_length = 1.0;
uniform float radius = 0.075;
uniform float heat = 0.0;
uniform float nick = 0.0;
uniform float contrast = 1.0;

void vertex() {
	int last = max(0, count - 1);
	int i = min(int(UV.x + 0.5), last);
	vec4 prev = points[max(0, i-1)];
	vec4 cur = points[i];
	vec3 p = mix(prev.xyz, cur.xyz, clamp((flame_length-prev.w)/max(.00001,cur.w-prev.w),0.0,1.0));
	vec3 tangent = points[min(last,i+1)].xyz - prev.xyz;
	vec3 side = cross(tangent, CAMERA_POSITION_WORLD-p);
	side = dot(side,side)>1e-8 ? normalize(side) : INV_VIEW_MATRIX[0].xyz;
	UV = vec2(min(1.0,cur.w/flame_length), UV.y*.5-1.0);
	VERTEX = p+side*radius*UV.y;
}

void fragment() {
	float t = UV.x;
	float phase = 24.0*t-clock*(11.0+13.0*heat);
	float wave = sin(phase)*sin(phase*.43);
	float d = abs(UV.y-.18*wave*t);
	float edge = (1.0-t)*(.85+.14*wave)*mix(.35,1.0,smoothstep(0.0,.05,t));
	if (d>edge) { discard; }
	float band = d/max(edge,.001)+t*.55;
	vec3 rim = mix(vec3(.85,.055,.006),vec3(1.5,.19,.008),heat);
	vec3 gold = mix(vec3(1.0,.21,.01),vec3(1.8,.83,.06),heat);
	vec3 core = mix(gold,vec3(2.0,1.8,1.25),smoothstep(.52,1.0,heat)+nick*.15);
	ALBEDO = band<.32 ? core : band<.69 ? gold : rim;
	ALPHA = min(1.0,contrast*sqrt(heat)*(1.0-.42*t));
}

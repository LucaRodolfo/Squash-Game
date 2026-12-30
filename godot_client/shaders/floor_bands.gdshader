shader_type spatial;
render_mode unshaded, blend_mix, depth_draw_never, cull_disabled, fog_disabled;

uniform float intensity = 1.;
uniform float ready_hit = 0.;
uniform float available = 0.;
uniform float boost = 0.;
uniform vec2 bounds = vec2(3.2, 9.75);
varying vec2 local_pos;
varying vec2 court;

void vertex() {
	local_pos = vec2(VERTEX.x, -VERTEX.z);
	court = (MODEL_MATRIX * vec4(VERTEX, 1.)).xz;
}

void fragment() {
	float r = length(local_pos);
	bool outer = r > 1.625;
	float d = abs(r - (outer ? 1.95 : 1.3));
	float aa = max(.002, .55 * fwidth(r));
	if (abs(court.x) > bounds.x || court.y < 0. || court.y > bounds.y || d > .14) discard;
	float turns = atan(local_pos.y, local_pos.x) / TAU;
	float count = outer ? 24. : 8.;
	float segment = abs(fract(turns * count + .5) - .5);
	float span = outer ? mix(.14, .285, available) : .415;
	float ends = (segment - span) * (TAU * r / count);
	float width = outer ? mix(.014,.018,available) : .019 + .009 * ready_hit;
	float edge = max(d - width, ends);
	float line = 1. - smoothstep(-aa, aa, edge);
	float border = 1. - smoothstep(.012 - aa, .012 + aa, edge);
	float strength = outer ? available * (1. - .65 * ready_hit) : max(ready_hit, boost);
	float glow = strength * .23 * (1. - smoothstep(0., .105, max(edge, 0.)));
	vec3 ink = vec3(.006,.016,.06);
	vec3 gold = vec3(1.,.67,.085);
	vec3 color = outer ? mix(vec3(.72,.81,.92), vec3(.08,.92,1.), available)
		: mix(mix(vec3(.05,.43,1.), gold, boost), vec3(.045,1.,.31), ready_hit);
	float opacity = outer ? mix(.43,.78,available) - .16 * available * ready_hit : mix(.56,.96,strength);
	if (!outer) color = mix(color, gold, boost * smoothstep(.32,.37,segment));
	float alpha = max(border * .65 * opacity, line * opacity);
	vec3 rgb = mix(ink, color, line / max(.001, border));
	ALBEDO = mix(rgb, color, 1. - border);
	ALPHA = max(alpha, glow) * intensity;
}

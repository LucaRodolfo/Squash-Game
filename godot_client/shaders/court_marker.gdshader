shader_type spatial;
render_mode unshaded, blend_mix, depth_draw_never, cull_disabled, fog_disabled;
uniform vec4 tint : source_color = vec4(1.);
uniform vec3 keyline : source_color = vec3(.082353,.105882,.243137);
uniform bool target = true;
uniform bool wall_target = false;
uniform bool soft_shadow = false;

void vertex() {
	POSITION = PROJECTION_MATRIX * MODELVIEW_MATRIX * vec4(VERTEX,1.);
	// Only the precision reticle stays visible through intervening geometry.
	if (wall_target) POSITION.z = POSITION.w;
}

void fragment() {
	float r = length(UV - .5);
	float aa = max(.001, .55 * fwidth(r));
	ALBEDO = tint.rgb;
	if (target) {
		// aim.ts draws a 192 px target with a 64 px ring and central dot.
		float ring = abs(r - 64./192.);
		float outer = min(r - 19./192., ring - 8.5/192.);
		float inner = min(r - 13./192., ring - 5./192.);
		ALBEDO *= mix(vec3(1.), keyline, smoothstep(-aa, aa, inner));
		ALPHA = 1. - smoothstep(-aa, aa, outer);
	} else {
		ALPHA = tint.a * (1. - smoothstep(soft_shadow ? .17 : .5-aa, .5, r));
	}
}

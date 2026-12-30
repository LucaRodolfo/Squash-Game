shader_type canvas_item;
uniform sampler2D screen : hint_screen_texture, filter_linear_mipmap;
void fragment() {
	vec2 bounds = 0.5 / fwidth(UV);
	vec2 d = abs(UV - 0.5) * 2.0 * bounds - bounds + 16.0;
	float sdf = length(max(d, vec2(0.0))) + min(max(d.x, d.y), 0.0) - 16.0;
	vec3 glass = mix(textureLod(screen, SCREEN_UV, 3.0).rgb, vec3(.047,.104,.174), .86);
	glass += vec3(.015,.027,.04) * (1.0 - UV.y);
	COLOR = vec4(mix(glass,vec3(.39,.58,.69),smoothstep(-1.6,-.6,sdf)),1.0-smoothstep(-.6,.4,sdf));
}

shader_type spatial;
render_mode unshaded, cull_disabled;

uniform sampler2D paint_texture : source_color, filter_linear_mipmap_anisotropic, hint_default_white;
uniform vec3 light_direction = vec3(0.68, 0.86, 0.36);
uniform vec3 shadow_tint : source_color = vec3(0.3490196, 0.3254902, 0.6431373);
uniform vec3 rim_color : source_color = vec3(0.5803922, 0.9176471, 1.0);

float band(float edge, float width, float x) {
	float w = max(width, min(0.15, 0.5 * fwidth(x)));
	return smoothstep(edge - w, edge + w, x);
}

// Three.js NeutralToneMapping, applied only to the independent menu portrait.
vec3 neutral_tone(vec3 color) {
	float minimum = min(color.r, min(color.g, color.b));
	float offset = minimum < 0.08 ? minimum - 6.25 * minimum * minimum : 0.04;
	color -= offset;
	float peak = max(color.r, max(color.g, color.b));
	if (peak < 0.76) {
		return color;
	}
	float d = 1.0 - 0.76;
	float new_peak = 1.0 - d * d / (peak + d - 0.76);
	color *= new_peak / peak;
	float grey = 1.0 - 1.0 / (0.15 * (peak - new_peak) + 1.0);
	return mix(color, vec3(new_peak), grey);
}

void fragment() {
	vec3 albedo = texture(paint_texture, UV).rgb;
	float grey = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
	albedo = max(vec3(0.0), mix(vec3(grey), albedo, 1.09)) * 1.16;
	vec3 n = normalize(NORMAL);
	if (!FRONT_FACING) {
		n = -n;
	}
	vec3 v = normalize(VIEW);
	vec3 l = normalize((VIEW_MATRIX * vec4(light_direction, 0.0)).xyz);
	float ndl = dot(n, l);
	float upper = band(0.52, 0.012, ndl);
	float lower = band(0.02, 0.012, ndl);
	float lit = mix(lower * 0.46, 1.0, upper);
	vec3 shade = mix(albedo, albedo * shadow_tint * 1.07 * 2.0 + shadow_tint * 0.10, 0.76);
	vec3 key = vec3(1.23, 1.06, 0.87);
	vec3 col = mix(shade, albedo * key, lit);
	float up = dot(n, VIEW_MATRIX[1].xyz);
	col += (1.0 - upper) * band(0.42, 0.025, up) * (albedo + 0.08) * vec3(0.08, 0.22, 0.32);
	col += band(0.38, 0.04, -up) * (1.0 - lit) * (albedo + 0.04) * vec3(0.26, 0.12, 0.06);
	float glint = band(0.95, 0.008, dot(n, normalize(l + v)));
	col += upper * glint * key * (0.16 * albedo + 0.068);
	float fresnel = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.4);
	float rim = band(0.29, 0.02, fresnel) * mix(0.08, 1.0, band(0.18, 0.04, 0.65 * up - 0.55 * ndl));
	col += rim_color * (0.35 + 0.65 * sqrt(albedo)) * rim * 0.69;
	col += vec3(1.0, 0.68, 0.31) * rim * band(0.38, 0.05, ndl) * 0.69;
	col = mix(col, vec3(0.014, 0.011, 0.046), 0.70 * band(0.78, 0.025, fresnel));
	ALBEDO = neutral_tone(col);
}

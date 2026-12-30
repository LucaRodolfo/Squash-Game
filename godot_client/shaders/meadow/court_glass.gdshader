shader_type spatial;
render_mode unshaded, cull_disabled, depth_draw_never, blend_mix, shadows_disabled;

// Match the court renderer's glass priorities and reflection controls.
uniform bool rear = false;
uniform bool side = false;
uniform sampler2D studio_atlas : source_color, filter_linear, repeat_enable;
uniform float studio_strength = 0.0;
uniform float studio_power = 2.0;
uniform float studio_strip = 0.0;
varying vec3 point;

void vertex() {
    point = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
    vec3 p = point;
    float height = 4.57 - 2.44 * p.z / 9.75;
    float along = side ? p.z : p.x;
    float rake = along - p.y * (side ? 0.85 : 0.66);
    float stripe = abs(fract(rake / 6.4 + (side ? 0.48 : 0.59)) - 0.5);
    float gleam = 1.0 - smoothstep(0.021, 0.025, stripe);
    gleam += 0.8 * (1.0 - smoothstep(0.004, 0.006, abs(stripe - 0.041)));
    gleam *= smoothstep(0.28, 0.97, p.y / height);
    float fresnel = pow(max(0.0,1.0 - abs(dot(NORMAL, VIEW))), studio_power);
    vec3 glass = mix(vec3(0.032,0.076,0.15), vec3(0.29,0.46,0.62), p.y / height);
    if (studio_strength > 0.0 && !rear) {
        vec3 ray = mat3(INV_VIEW_MATRIX) * reflect(-VIEW, NORMAL);
        vec2 uv = vec2(0.5 + atan(ray.z,ray.x) * 0.15915,
                       (acos(clamp(ray.y,-1.0,1.0)) * 0.31831 + studio_strip) / 3.0);
        glass += texture(studio_atlas,uv).rgb * (fresnel * studio_strength * 0.14);
    }
    ALBEDO = mix(glass, vec3(1.0,1.26,1.34), gleam * 0.7);
    ALPHA = rear ? 0.008 : (side ? 0.14 : 0.115) + 0.052 * gleam + 0.065 * fresnel;
}

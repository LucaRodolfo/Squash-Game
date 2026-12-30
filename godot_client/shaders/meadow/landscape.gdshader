shader_type spatial;
render_mode unshaded, fog_disabled, cull_disabled;
uniform sampler2D paint : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform bool sky = false;

void fragment() {
    vec3 c = texture(paint, UV).rgb;
    if (sky) {
        c = mix(c,vec3(0.34,0.51,0.76),1.0-smoothstep(0.0,0.1,UV.y));
        c *= vec3(0.77,0.71,0.57);
    } else {
        c *= vec3(0.62,0.61,0.52);
    }
    ALBEDO = c;
}

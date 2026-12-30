shader_type canvas_item;
uniform sampler2D screen : hint_screen_texture, filter_linear_mipmap;
uniform bool blur = true;
void fragment() {
    vec2 dir = vec2(0.906308, 0.422618);
    vec2 extent = 1.0 / SCREEN_PIXEL_SIZE;
    float t = dot(UV * extent, dir) / dot(extent, dir);
    vec4 tint = mix(vec4(7.,13.,51.,201.), vec4(7.,23.,68.,128.), t) / 255.;
    COLOR = blur ? vec4(mix(textureLod(screen, SCREEN_UV, 2.8).rgb, tint.rgb, tint.a),1.) : tint;
}

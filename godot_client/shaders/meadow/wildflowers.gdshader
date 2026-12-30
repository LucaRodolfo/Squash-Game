shader_type spatial;
render_mode unshaded, cull_disabled, fog_disabled;

// Petals carry their tint in INSTANCE_CUSTOM. Foliage and centres keep their
// own vertex palette. Lighting is baked in bands on the individual facets.
void vertex() {
    vec3 root = MODEL_MATRIX[3].xyz;
    float bend = sin(1.36*TIME + 0.74*root.x + 0.45*root.z);
    VERTEX.xz += vec2(0.076,0.025) * bend * VERTEX.y * VERTEX.y;
    COLOR.rgb *= mix(INSTANCE_CUSTOM.rgb, vec3(1.0), COLOR.a);
    COLOR.rgb *= INSTANCE_CUSTOM.a;
}

void fragment() {
    ALBEDO = COLOR.rgb;
}

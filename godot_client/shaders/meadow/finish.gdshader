shader_type spatial;
render_mode cull_disabled, ambient_light_disabled, specular_disabled;

uniform bool slate = false;
uniform bool cedar = false;
uniform bool lamp = false;
uniform bool curb = false;
uniform sampler2D albedo_texture : source_color, hint_default_white, filter_linear_mipmap;
uniform sampler2D normal_texture : hint_normal, filter_linear_mipmap;
uniform sampler2D orm : hint_default_white, filter_linear_mipmap;
uniform float line_emission = 0.0;
uniform float studio_strength = 0.0;
varying vec3 point;

void vertex() {
    point = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
    vec3 c = COLOR.rgb;
    vec3 light = vec3(0.0);
    if (slate) {
        // Keep the slate's broad albedo shifts and contact shadows, suppress grit.
        vec3 base = textureLod(albedo_texture,UV,3.5).rgb;
        vec3 data = texture(orm,UV).rgb;
        float grain = textureLod(normal_texture,UV,2.0).x - 0.5;
        float edge = min(3.2 - abs(point.x), min(point.z,9.75-point.z));
        c = mix(vec3(0.108,0.185,0.252),base,0.22);
        c *= (0.68+0.32*smoothstep(0.0,0.22,edge)) * (0.7+0.3*data.r);
        c *= 0.97 + 0.05 * point.z/9.75 + grain * 0.16;
        light = studio_strength * (1.0 - data.g) * c * 0.25;
    }
    if (cedar) {
        float axis = abs(point.x) > 3.23 ? point.x : point.z;
        float line = axis * 325.0 + 1.3*sin(point.z*2.4+axis*37.3);
        c *= 1.0 - 0.072*smoothstep(0.8,0.91,sin(line)) * (1.0 - smoothstep(2.0,5.0,fwidth(line)));
    }
    if (curb) {
        vec2 p = vec2(abs(point.x)-5.018,mod(point.z+1.06,1.98)-0.99);
        light = vec3(0.79,0.32,0.072)*exp(-length(p)*10.0);
    }
    if (lamp) {
        c = vec3(0.0);
        light = vec3(1.82,0.94,0.31);
    } else if (!slate && !cedar && !curb) {
        // Keep a strip of cool skylight on the shaded faces of the anodized frame.
        light += vec3(0.015,0.016,0.019);
    }
    ALBEDO = c;
    EMISSION = light + c * line_emission;
    ROUGHNESS = 1.0;
}

void light() {
    if (LIGHT_IS_DIRECTIONAL) {
        float facing = dot(NORMAL,LIGHT);
        float band = 0.53 + 0.21 * step(0.05,facing) + 0.26 * step(0.52,facing);
        vec3 shade = mix(vec3(0.44,0.54,0.71), vec3(1.0), smoothstep(0.26,0.79,ATTENUATION));
        vec3 energy = slate ? vec3(0.68,0.72,0.73) : (cedar ? vec3(0.69,0.60,0.51) : vec3(0.84,0.80,0.75));
        DIFFUSE_LIGHT += band * shade * energy;
    } else {
        DIFFUSE_LIGHT += LIGHT_COLOR * ATTENUATION * max(dot(NORMAL,LIGHT),0.0) * 0.32;
    }
}

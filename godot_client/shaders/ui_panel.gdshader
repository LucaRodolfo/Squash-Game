shader_type canvas_item;
uniform vec4 start : source_color = vec4(0.094118,0.180392,0.439216,1.);
uniform vec4 mid : source_color = vec4(0.047059,0.090196,0.262745,1.);
uniform vec4 finish : source_color = vec4(0.043137,0.070588,0.2,1.);
void fragment(){
    vec2 d = vec2(.8660254,.5);
    vec2 extent = 1. / max(fwidth(UV),vec2(.00001));
    float t = dot(UV*extent,d)/dot(extent,d);
    COLOR *= t < .42 ? mix(start,mid,t/.42) : mix(mid,finish,(t-.42)/.58);
}

shader_type canvas_item;
void fragment() {
	float top = 1.0 - smoothstep(0.0, 0.38, UV.y);
	float left = 1.0 - smoothstep(0.0, 0.30, UV.x);
	COLOR = vec4(.015, .047, .095, .07 + .61 * top + .22 * left);
}

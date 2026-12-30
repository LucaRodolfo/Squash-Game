shader_type canvas_item;
render_mode unshaded;
// Compensate for the reference desktop capture's content aspect when the
// transparent portrait is displayed on the 16:9 logical menu canvas.
uniform float horizontal_scale = 1.0;
void fragment() {
	float anchor = 0.728;
	vec2 uv = vec2(anchor + (UV.x - anchor) / horizontal_scale, UV.y);
	if (uv.x < 0.0 || uv.x > 1.0) {
		COLOR = vec4(0.0);
	} else {
		COLOR = texture(TEXTURE, uv);
	}
}

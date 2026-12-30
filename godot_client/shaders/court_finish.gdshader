shader_type canvas_item;
render_mode unshaded;
uniform sampler2D screen_texture : hint_screen_texture, filter_linear;
uniform float punch : hint_range(0.,1.) = 0.;
void fragment(){
 vec2 d=SCREEN_UV-.5;
 vec3 c=texture(screen_texture,SCREEN_UV).rgb;
 if(punch>0.){
  c.r=texture(screen_texture,SCREEN_UV+d*SCREEN_PIXEL_SIZE*3.*punch).r;
  c.b=texture(screen_texture,SCREEN_UV-d*SCREEN_PIXEL_SIZE*3.*punch).b;
 }
 COLOR=vec4(c*(1.-.105*smoothstep(.09,.54,dot(d,d))),1.);
}

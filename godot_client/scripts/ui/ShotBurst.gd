extends Control

# ui.ts shotPop, in its native 120 x 60 SVG coordinates.
const SHAPES: Array[String] = [
	"5,12 32,15 24,3 65,12 90,3 86,13 117,8 106,30 117,47 81,46 89,57 52,48 16,55 21,44 3,46 14,29",
	"4,17 49,9 46,3 118,11 107,35 116,41 63,50 66,57 5,49 16,29",
	"3,30 17,21 12,9 42,14 54,3 71,13 108,6 103,18 118,26 107,36 112,49 81,46 64,57 47,48 9,53 16,39"
]
const PALETTE: Array[String] = ["ffde39","6ffaff","ff8ab5","b7ff69","ffac50"]
const DURATION := 0.610
# Horizontal travel, lift in badge widths, scale, opacity. Web Animations
# interpolates linearly between the overshoot, settle, drift and exit poses.
const OFFSETS: Array[float] = [0.0, 0.16, 0.32, 0.70, 1.0]
const POSES: Array[Vector4] = [
	Vector4(.35,.08,.3,0), Vector4(.9,.32,1.1,1), Vector4(1,.4,1,1),
	Vector4(1.06,.48,1,1), Vector4(1.14,.62,.88,0)
]
const ART_RECT := Rect2(-16,-16,152,92)
const FONT_SIZE := 100
var font := preload("res://resources/ui/900.tres").duplicate() as FontVariation
var text: String
var sequence: int
var animation: Tween
var anchor: Vector2
var travel: float
var width: float
var minimal: bool
var detail: String
var _pixel: float
var _art: Texture2D
var _cache: Dictionary[int, Texture2D] = {}

func _init() -> void:
	mouse_filter = MOUSE_FILTER_IGNORE
	focus_mode = FOCUS_NONE
	size = Vector2(120,60)
	pivot_offset = size*.5
	var face := font.base_font.duplicate() as FontFile
	face.generate_mipmaps = true
	font.base_font = face
	font.spacing_glyph = -2
	texture_filter = TEXTURE_FILTER_LINEAR_WITH_MIPMAPS
	hide()

func play(quality: float, contact: Vector2, outgoing: Vector2, viewport: Vector2, pixels: float, reduced: bool, extra: String = "") -> void:
	cancel()
	detail = extra
	text = "PERFECT!" if quality>=.96 else "GREAT!" if quality>=.85 else "GOOD!" if quality>=.7 else "FAIR!" if quality>=.48 else "MISHIT!"
	minimal = reduced
	var css_width := minf(148, minf(viewport.x*pixels*.32, maxf(102, viewport.y*pixels*.155)))
	width = css_width / pixels
	anchor = Vector2(contact.x, clampf(contact.y, width, viewport.y-6.0/pixels))
	var side := 1 if contact.x>=outgoing.x else -1
	travel = clampf(side*width*.85, width*.55-anchor.x, viewport.x-width*.55-anchor.x)
	rotation_degrees = -6-3*(sequence%3)
	# CSS shadow offsets are in pixels, independent of the SVG viewBox.
	var pixel := 120.0/css_width
	if not is_equal_approx(pixel, _pixel):
		_cache.clear()
		_pixel = pixel
	var key := sequence % (SHAPES.size()*PALETTE.size())
	if not _cache.has(key):
		_cache[key] = _badge(SHAPES[sequence%3], PALETTE[sequence%5])
	_art = _cache[key]
	sequence += 1
	queue_redraw()
	show()
	pose(0.0)
	animation = create_tween().set_ignore_time_scale(true)
	animation.tween_method(pose, 0.0, 1.0, DURATION)
	animation.tween_callback(hide)

func cancel() -> void:
	if animation and animation.is_valid():
		animation.kill()
	hide()

func pose(t: float) -> void:
	var frame := Vector4(1,.32,.85,1)
	if minimal:
		frame.w = 1.0-clampf((t-.68)/.32,0,1)
	else:
		for i: int in range(1, OFFSETS.size()):
			if t<=OFFSETS[i]:
				frame = POSES[i-1].lerp(POSES[i], inverse_lerp(OFFSETS[i-1],OFFSETS[i],t))
				break
	position = anchor + Vector2(travel*frame.x, -width*frame.y) - pivot_offset
	scale = Vector2.ONE * (width/120.0*frame.z)
	modulate.a = frame.w

func _badge(points: String, color: String) -> Texture2D:
	# Composite the two round SVG strokes and hard shadow once, so fading
	# the badge cannot reveal internal seams. Approximate the second, soft
	# drop-shadow with successively wider translucent silhouettes.
	var svg := '<svg xmlns="http://www.w3.org/2000/svg" width="152" height="92" viewBox="-16 -16 152 92" stroke-linejoin="round">'
	var shape := '<polygon points="%s" ' % points
	for i: int in range(8,0,-1):
		svg += shape + 'transform="translate(%f %f)" fill="#03051c" stroke="#03051c" stroke-width="%f" opacity="%f"/>' % [_pixel,3.5*_pixel,7+2*i*_pixel,.09*exp(-i*i/32.0)]
	svg += shape + 'transform="translate(%f %f)" fill="#05081f" stroke="#05081f" stroke-width="7"/>' % [2*_pixel,3*_pixel]
	svg += shape + 'fill="#%s" stroke="white" stroke-width="7"/>' % color
	svg += shape + 'fill="#%s" stroke="#05081f" stroke-width="4"/></svg>' % color
	var image := Image.new()
	image.load_svg_from_string(svg, 4.0)
	image.generate_mipmaps()
	return ImageTexture.create_from_image(image)

func _draw() -> void:
	if not _art:
		return
	draw_texture_rect(_art, ART_RECT, false)
	var factor := 120.0*(.185 if text=="PERFECT!" else .21)/FONT_SIZE
	var origin := Vector2(-font.get_string_size(text,HORIZONTAL_ALIGNMENT_LEFT,-1,FONT_SIZE).x,
			font.get_ascent(FONT_SIZE)-font.get_descent(FONT_SIZE))*.5
	draw_set_transform(pivot_offset, 0.0, Vector2.ONE*factor)
	draw_string(font,origin+Vector2.ONE*_pixel/factor,text,HORIZONTAL_ALIGNMENT_LEFT,-1,FONT_SIZE,Color("ffffffad"))
	draw_string(font,origin,text,HORIZONTAL_ALIGNMENT_LEFT,-1,FONT_SIZE,Color("080d26"))

	if not detail.is_empty():
		draw_set_transform(Vector2.ZERO)
		var accent := Color("ff975b") if detail=="TOO CLOSE!" else Color("6ffaff")
		draw_rect(Rect2(5,55,110,23),Color("080d26"))
		draw_rect(Rect2(5,55,110,23),accent,false,1.5)
		draw_string(font,Vector2(5,72),detail,HORIZONTAL_ALIGNMENT_CENTER,110,16,accent)

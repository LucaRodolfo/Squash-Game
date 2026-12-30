extends "res://scripts/ui/PassiveOverlay.gd"

signal skip_requested
signal volume_requested(value: float)
var dock: Control
var menu_badge := false
var track: Label
var caption: Label
var bars: Array[Label] = []
var fade: Tween
var previous := .3
var prefs: SettingsManager

func _ready() -> void:
	hide()
	track = block(Rect2(0,0,236,58),Color("071336e6"),"",22)
	var style := track.get_theme_stylebox("normal") as StyleBoxFlat
	style.border_width_left = 4
	style.border_color = Color("69edff")
	style.content_margin_left = 42
	style.content_margin_top = 13
	caption = block(Rect2(0,0,186,14),Color.TRANSPARENT,"N O W   P L A Y I N G",10)
	caption.add_theme_font_override("font",preload("res://resources/ui/700.tres"))
	caption.modulate = Color("69edff")
	for i: int in 5:
		var bar := block(Rect2(0,0,3,28),Color("ffea39"),"",1)
		bar.pivot_offset.y = 14
		bars.append(bar)
	resized.connect(layout)

func layout() -> void:
	var style := track.get_theme_stylebox("normal") as StyleBoxFlat
	style.skew.x = .1584 if menu_badge else -.17
	style.content_margin_left = 43 if menu_badge else 42
	style.content_margin_top = 10 if menu_badge else 13
	track.horizontal_alignment = HORIZONTAL_ALIGNMENT_LEFT if menu_badge else HORIZONTAL_ALIGNMENT_CENTER
	caption.horizontal_alignment = HORIZONTAL_ALIGNMENT_LEFT if menu_badge else HORIZONTAL_ALIGNMENT_CENTER
	track.add_theme_font_size_override("font_size",15 if menu_badge else 22)
	caption.add_theme_font_size_override("font_size",8 if menu_badge else 10)
	track.size.y = 40 if menu_badge else 58
	if is_instance_valid(dock):
		track.position = dock.global_position
		track.size.x = dock.size.x
	else:
		var width := maxf(132,track.get_theme_font("font").get_string_size(track.text,HORIZONTAL_ALIGNMENT_LEFT,-1,15).x+58) if menu_badge else 236.0
		track.size.x = width
		track.position = size*Vector2(.96,.95)-track.size-Vector2(0,24 if menu_badge else 0)
	if menu_badge:
		caption.size = Vector2(track.size.x-40,12)
		caption.position = track.position+Vector2(43,5)
	else:
		caption.size = Vector2(186,14)
		caption.position = track.position+Vector2((track.size.x-186)*.5+21,7)
	for i: int in bars.size():
		bars[i].size.y = 20 if menu_badge else 28
		bars[i].pivot_offset.y = bars[i].size.y*.5
		(bars[i].get_theme_stylebox("normal") as StyleBoxFlat).skew.x = .1584 if menu_badge else -.17
		bars[i].position = track.position+(Vector2(17+i*4,10) if menu_badge else Vector2(18+i*6,15))

func now_playing(title: String, seconds: float = 0) -> void:
	if fade:
		fade.kill()
	track.text = title.to_upper()
	layout()
	move_to_front()
	show()
	fade = create_tween()
	fade.tween_property(self,"modulate:a",1.0,.2).from(0.0)
	if seconds>0:
		fade.tween_interval(seconds)
		fade.tween_property(self,"modulate:a",0.0,.2)
		fade.tween_callback(hide)

func toggle_mute() -> void:
	if not prefs:
		return
	var volume: float = prefs.values.musicVolume
	if volume>0:
		previous = volume
	prefs.values.musicVolume = previous if volume==0 else 0.0
	volume_requested.emit(prefs.values.musicVolume)
	caption.text = "MUTED" if volume else "NOW PLAYING"

func _process(_dt: float) -> void:
	if visible:
		if is_instance_valid(dock):
			layout()
		for i: int in bars.size():
			bars[i].scale.y = 1.0 if menu_badge else .6+.4*sin((Time.get_ticks_msec()*.001+float([0,.38,.2,.5,.09][i]))*PI/.65)

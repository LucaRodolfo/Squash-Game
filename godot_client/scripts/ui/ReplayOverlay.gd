extends "res://scripts/ui/PassiveOverlay.gd"

signal finished
var badge: Label
var prompt: Label
var progress: Label
var remaining: float
var duration: float

func _ready() -> void:
	hide()
	for bottom: bool in [false,true]:
		var bar := block(Rect2(0,0,0,32),Color.BLACK)
		(bar.get_theme_stylebox("normal") as StyleBoxFlat).skew = Vector2.ZERO
		bar.anchor_right = 1
		if bottom:
			bar.anchor_top = 1
			bar.anchor_bottom = 1
			bar.offset_top = -32
			bar.offset_bottom = 0
	badge = block(Rect2(0,0,104,34),Color("69edff"))
	badge.add_theme_color_override("font_color",Color("0a1031"))
	prompt = block(Rect2(0,0,214,34),Color("07122df5"),"",13)
	prompt.add_theme_font_override("font",preload("res://resources/ui/700.tres"))
	progress = block(Rect2(0,0,318,3),Color("ffea39"),"",1)

func show_replay(label: String, seconds: float) -> void:
	duration = maxf(.01,seconds)
	remaining = duration
	badge.text = label.to_upper() if label else "REPLAY"
	move_to_front()
	show()
	_process(0)

func hide_replay() -> void:
	if visible:
		hide()
		finished.emit()

func _process(dt: float) -> void:
	if not visible:
		return
	remaining = maxf(0,remaining-dt)
	badge.position = size*Vector2(.03,.95)-Vector2(0,37)
	prompt.position = badge.position+Vector2(badge.size.x,0)
	prompt.text = "%.1fs    %s"%[remaining,"A   Skip" if Input.get_connected_joypads().size() else "Space or click to skip"]
	progress.position = badge.position+Vector2(0,34)
	progress.scale.x = 1-remaining/duration
	if remaining<=0:
		hide_replay()

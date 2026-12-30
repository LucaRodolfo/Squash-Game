extends Control

func block(rect: Rect2, color: Color, title: String = "", px: int = 19) -> Label:
	var l := Label.new()
	l.mouse_filter = MOUSE_FILTER_IGNORE
	l.focus_mode = FOCUS_NONE
	l.text = title
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	l.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	l.add_theme_font_override("font",preload("res://resources/ui/800.tres"))
	l.add_theme_font_size_override("font_size",px)
	var style := StyleBoxFlat.new()
	style.bg_color = color
	style.skew.x = -.17
	l.add_theme_stylebox_override("normal",style)
	add_child(l)
	l.position = rect.position
	l.size = rect.size
	return l

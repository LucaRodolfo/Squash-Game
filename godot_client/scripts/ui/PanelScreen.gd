class_name PanelScreen
extends Control

const Studio = preload("res://scripts/ui/Studio.gd")
const Focus = preload("res://scripts/ui/UIFocusHelper.gd")
var nav := Focus.new()
var frame := MarginContainer.new()
var inset := MarginContainer.new()
var prompt := Label.new()
var restore_index := -1
var primary: Control
var hero: Studio
var wide := false
var list := VBoxContainer.new()
var target: Container = list
var items: Array[Control] = []

var scroll := ScrollContainer.new()
var card := ColorRect.new()
var shade := ColorRect.new()
var tools: HFlowContainer
var home := false
var extras: HFlowContainer
var home_rows := 0
var background := TextureRect.new()

func _ready() -> void:
	background.texture = preload("res://assets/ui/icons/court.svg")
	background.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
	background.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	background.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	background.mouse_filter = MOUSE_FILTER_IGNORE
	add_child(background)
	background.visible = name == "MainMenu"
	shade.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	var glass := ShaderMaterial.new()
	glass.shader = preload("res://shaders/ui_blur.gdshader")
	shade.material = glass
	shade.mouse_filter = MOUSE_FILTER_IGNORE
	add_child(shade)
	var gradient := ShaderMaterial.new()
	gradient.shader = preload("res://shaders/ui_panel.gdshader")
	card.material = gradient
	card.mouse_filter = MOUSE_FILTER_IGNORE
	var stack := VBoxContainer.new()
	stack.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	stack.add_theme_constant_override("separation",8)
	add_child(stack)
	var area := MarginContainer.new()
	area.size_flags_vertical = SIZE_EXPAND_FILL
	area.add_theme_constant_override("margin_top",8)
	stack.add_child(area)
	frame.size_flags_vertical = SIZE_SHRINK_CENTER
	frame.size_flags_horizontal = SIZE_SHRINK_CENTER
	area.add_child(frame)
	frame.add_child(card)
	frame.add_child(inset)
	prompt.custom_minimum_size.y = 40
	prompt.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	prompt.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	decorate_label(prompt,16,Color("69edff"),preload("res://resources/ui/800.tres"))
	var bar := StyleBoxFlat.new()
	bar.bg_color = Color("071336f5")
	bar.border_width_top = 2
	bar.border_color = Color("69edff")
	prompt.add_theme_stylebox_override("normal",bar)
	stack.add_child(prompt)
	prompt.text = "A / Enter   Select        B / Esc   Back"
	if name in ["MatchLobby","OnlineOverlay","SettingsMenu"]:
		prompt.text += "        < Left / Right >   Adjust"
	elif name=="PauseMenu":
		prompt.text = "A / Enter   Select        B / Esc   Resume"
	elif name=="MainMenu":
		prompt.text = "A / Enter   Start"
	elif name=="GameIntervalScreen":
		prompt.text = "A / Enter   Continue"
	initial_focus.call_deferred()
	var stripe := ColorRect.new()
	stripe.color = Color("69edff")
	stripe.anchor_right = 1
	stripe.offset_bottom = 4
	stripe.mouse_filter = MOUSE_FILTER_IGNORE
	card.add_child(stripe)
	scroll.follow_focus = true
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	inset.add_child(scroll)
	list.size_flags_horizontal = SIZE_EXPAND_FILL
	scroll.add_child(list)
	list.add_theme_constant_override("separation",8)
	resized.connect(layout)
	list.minimum_size_changed.connect(layout)
	list.resized.connect(layout)
	layout()
	list.draw.connect(draw_selector)
	var fade := create_tween().set_parallel()
	fade.tween_property(self,"modulate:a",1.0,.2).from(0.0)
	fade.tween_property(self,"position:y",0.0,.2).from(10.0).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)

func layout() -> void:
	var pad := 0 if name=="MainMenu" else 24
	var width := 560.0
	if name=="MainMenu":
		width = 480 if home else 640
	elif wide:
		width = 1184
	elif name=="PostMatchScreen":
		width = 704
	frame.custom_minimum_size.x = minf(width,size.x-32)
	frame.size_flags_horizontal = SIZE_SHRINK_BEGIN if home else SIZE_SHRINK_CENTER
	(frame.get_parent() as MarginContainer).add_theme_constant_override("margin_left",80 if home else 0)
	for side: String in ["left","right","top","bottom"]:
		inset.add_theme_constant_override("margin_"+side,pad)
	var limit := maxf(0,size.y-56-2*pad)
	scroll.custom_minimum_size.y = minf(limit,list.get_combined_minimum_size().y)
	scroll.clip_contents = list.get_combined_minimum_size().y>limit
	if hero:
		hero.set_anchors_and_offsets_preset(PRESET_FULL_RECT)

func initial_focus() -> void:
	if not is_visible_in_tree() or items.is_empty():
		return
	link_focus()
	if restore_index>=0 and restore_index<items.size() and Focus.available(items[restore_index]):
		items[restore_index].grab_focus()
	elif Focus.available(primary):
		primary.grab_focus()
	elif get_viewport().gui_get_focus_owner() not in nav.active:
		nav.recover()

func _process(_delta: float) -> void:
	if is_visible_in_tree() and not items.is_empty():
		nav.refresh(items)

func draw_selector() -> void:
	var owner := get_viewport().gui_get_focus_owner()
	if owner not in items or not owner.has_meta("nav_row"):
		return
	if not (owner.has_meta("setting_key") or owner.has_meta("selector")):
		return
	var bounds := owner.get_parent() as Control
	var rect := bounds.get_global_rect()
	for c: Control in nav.active:
		if c.get_meta("nav_row",c)==owner.get_meta("nav_row"):
			rect = rect.merge((c.get_parent() as Control).get_global_rect())
	rect.position -= list.global_position
	list.draw_rect(rect.grow(4),Color("69edff33"))
	list.draw_rect(rect.grow(3),Color("ffea39"),false,2.0)
	for side: int in [-1,1]:
		var tip := rect.get_center()+Vector2(side*(rect.size.x*.5+12),0)
		var edge := tip-Vector2(side*5,0)
		list.draw_polyline(PackedVector2Array([edge+Vector2.UP*6,tip,edge+Vector2.DOWN*6]),Color("ffea39"),2,true)

func label(s: String,large: bool = false) -> Label:
	var l := Label.new()
	l.mouse_filter = MOUSE_FILTER_IGNORE
	l.focus_mode = FOCUS_NONE
	l.text = s
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	l.add_theme_font_size_override("font_size",36 if large else 16)
	if large:
		l.uppercase = true
		l.horizontal_alignment = HORIZONTAL_ALIGNMENT_LEFT
		l.add_theme_font_override("font",preload("res://resources/ui/900.tres"))
		var mark := StyleBoxFlat.new()
		mark.bg_color = Color.TRANSPARENT
		mark.border_color = Color("ffea39")
		mark.border_width_left = 5
		mark.content_margin_left = 15
		mark.skew.x = .23
		l.add_theme_stylebox_override("normal",mark)
	if s.begins_with("Preparing players"):
		opening()
	target.add_child(l)
	return l

func item(b: Control) -> void:
	if b is CheckButton:
		b.add_theme_icon_override("checked",preload("res://assets/ui/icons/switch1.svg"))
		b.add_theme_icon_override("unchecked",preload("res://assets/ui/icons/switch0.svg"))
		b.add_theme_icon_override("checked_mirrored",preload("res://assets/ui/icons/switch1.svg"))
	if home and b is Button and b.text in ["SETTINGS","FULLSCREEN","FEEDBACK","QUIT"]:
		if not tools:
			var footer_gap := Control.new()
			footer_gap.mouse_filter = MOUSE_FILTER_IGNORE
			footer_gap.custom_minimum_size.y = 0
			list.add_child(footer_gap)
			tools = HFlowContainer.new()
			tools.add_theme_constant_override("h_separation",16)
			var footer := MarginContainer.new()
			footer.add_theme_constant_override("margin_left",4)
			list.add_child(footer)
			footer.add_child(tools)
		tools.add_child(b)
		b.clip_text = false
		b.add_theme_font_size_override("font_size",16)
		b.add_theme_constant_override("icon_max_width",15)
		var transparent := StyleBoxEmpty.new()
		b.add_theme_stylebox_override("normal",transparent)
	elif home and b is Button and b.has_meta("compact"):
		if not extras:
			extras = HFlowContainer.new()
			extras.add_theme_constant_override("h_separation",8)
			extras.add_theme_constant_override("v_separation",8)
			list.add_child(extras)
		extras.add_child(b)
	elif home and b is Button:
		var row := MarginContainer.new()
		row.add_theme_constant_override("margin_left",[48,26,15,4][mini(home_rows,3)])
		row.add_theme_constant_override("margin_right",[2,31,42,52][mini(home_rows,3)])
		list.add_child(row)
		row.add_child(b)
		home_rows += 1
	else:
		target.add_child(b)
	b.custom_minimum_size.y = 34 if name=="SettingsMenu" else 40 if wide else 48
	b.size_flags_horizontal = SIZE_EXPAND_FILL if target != list else b.size_flags_horizontal
	if wide and b is Button:
		b.add_theme_font_size_override("font_size",19)
		for state: String in ["normal","pressed","hover","hover_pressed"]:
			var style := b.get_theme_stylebox(state).duplicate() as StyleBoxFlat
			if style:
				style.content_margin_top = 5
				style.content_margin_bottom = 5
				b.add_theme_stylebox_override(state,style)
	if b is Button:
		b.add_theme_font_override("font",preload("res://resources/ui/800.tres"))
		for state: String in ["hover","pressed","hover_pressed"]:
			b.add_theme_color_override("font_"+state+"_color",Color("0a1031"))
			b.add_theme_color_override("icon_"+state+"_color",Color("0a1031"))
			b.add_theme_stylebox_override(state,get_theme_stylebox("normal","Primary"))
	if home and b is Button:
		style_home_button(b)
	if b is CheckButton:
		b.add_theme_stylebox_override("pressed",b.get_theme_stylebox("normal"))
		b.add_theme_color_override("font_pressed_color",Color.WHITE)
	if b is HSlider:
		b.add_theme_icon_override("grabber",preload("res://assets/ui/icons/thumb.svg"))
		b.add_theme_icon_override("grabber_highlight",preload("res://assets/ui/icons/thumb.svg"))
	if b.get_parent() is HBoxContainer or b.get_parent() is HFlowContainer:
		if not (b is OptionButton or b is HSlider or b is LineEdit):
			b.set_meta("nav_row",b.get_parent())
		if not b.get_parent().has_theme_constant_override("separation") and b.get_parent() is HBoxContainer:
			b.get_parent().add_theme_constant_override("separation",8)
	if b is Button:
		style_focus(b)
	b.focus_entered.connect(nav.remember.bind(b))
	b.focus_entered.connect(list.queue_redraw)
	b.focus_exited.connect(list.queue_redraw)
	items.append(b)
	if items.size()==1:
		b.grab_focus()

func link_focus() -> void:
	nav.refresh(items,true)

func style_focus(b: Button) -> void:
	var glow := get_theme_stylebox("focus","Button").duplicate() as StyleBoxFlat
	var face := b.get_theme_stylebox("normal") as StyleBoxFlat
	if face:
		glow.skew = face.skew
	glow.bg_color = Color("fff9cb")
	glow.border_color = Color("69edff")
	b.add_theme_stylebox_override("focus",glow)
	b.add_theme_color_override("font_focus_color",Color("0a1031"))
	b.add_theme_color_override("icon_focus_color",Color("0a1031"))
	b.focus_entered.connect(func() -> void:
		glow.shadow_size = 1
		b.create_tween().tween_property(glow,"shadow_size",5,.12)
	)

func action(s: String,fn: Callable) -> Button:
	var b := Button.new()
	if name == "MainMenu":
		home = s != "Play"
		shade.hide()
		card.hide()
		background.texture = preload("res://assets/ui/icons/court.svg") if home else preload("res://assets/ui/icons/title.svg")
		list.add_theme_constant_override("separation",8)
		if home:
			prompt.text = "A / Enter   Select        Left / Right   Switch        F   Fullscreen"
		layout()
	b.text = s.to_upper()
	b.add_theme_constant_override("h_separation",9)
	b.alignment = HORIZONTAL_ALIGNMENT_LEFT
	b.clip_text = true
	if s == "Play":
		b.text = "PRESS ANY KEY TO START"
		b.icon = preload("res://assets/ui/icons/play.svg")
		b.add_theme_color_override("icon_normal_color",Color("0a1031"))
		b.add_theme_font_size_override("font_size",27)
		b.alignment = HORIZONTAL_ALIGNMENT_CENTER
		b.size_flags_horizontal = SIZE_SHRINK_CENTER
		b.custom_minimum_size.x = 440
		b.add_theme_color_override("font_color",Color("0a1031"))
		var cta := get_theme_stylebox("normal","Primary").duplicate() as StyleBoxFlat
		cta.shadow_color = Color("071139")
		cta.shadow_size = 1
		cta.shadow_offset = Vector2(-4,6)
		b.add_theme_stylebox_override("normal",cta)
	var is_primary := s in ["Play","Start","Resume","Done","Rematch","Join","Start match","Start next game    Enter / A"] or s.begins_with("Singles")
	if is_primary:
		b.theme_type_variation = &"Primary"
	if home:
		var icons := {"Tournament":"play","Create room":"create","Join room":"join","Local":"join","Solo":"create","Tutorial":"guide","Ranked":"play","Singles":"play","Settings":"settings","How to play":"guide","Dev Log":"log","Feedback":"feedback","Fullscreen":"full","Quit":"quit"}
		var key := s.get_slice("    /",0)
		if icons.has(key):
			b.icon = load("res://assets/ui/icons/%s.svg"%icons[key]) as Texture2D
		if key not in ["Settings","Fullscreen","Feedback","Quit"]:
			b.text = ("LOCAL MATCH" if key=="Local" else key.to_upper())
			if key not in ["Local","Tournament","Tutorial","How to play","Dev Log"]:
				b.set_meta("compact",true)
			if key=="Local":
				b.icon = preload("res://assets/ui/icons/play.svg")
			b.add_theme_font_size_override("font_size",36 if is_primary else 27)
			var box := get_theme_stylebox("normal","Primary" if is_primary else "Button").duplicate() as StyleBoxFlat
			box.bg_color = Color("ffea39" if is_primary else "0a1238de")
			box.border_width_left = 4
			box.border_color = Color("ffffff" if is_primary else "5590ed")
			if is_primary:
				b.add_theme_color_override("font_color",Color("0a1031"))
				b.add_theme_color_override("icon_normal_color",Color("0a1031"))
			b.add_theme_stylebox_override("normal",box)
			var badge := Label.new()
			badge.text = str({"Tutorial":"GUIDED PRACTICE","Dev Log":"v"+str(ProjectSettings.get_setting("application/config/version"))}.get(key,s.get_slice("    /    ",1).to_upper() if s.contains("    /    ") else ""))
			badge.add_theme_font_override("font",preload("res://resources/ui/700.tres"))
			badge.add_theme_font_size_override("font_size",9)
			badge.mouse_filter = MOUSE_FILTER_IGNORE
			badge.horizontal_alignment = HORIZONTAL_ALIGNMENT_LEFT
			badge.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
			b.add_child(badge)
			badge.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
			badge.offset_left = 174 if key=="Tutorial" else 163
			badge.offset_right = -49
			if b.has_meta("compact"):
				badge.hide()
			var arrow := Label.new()
			arrow.text = ""
			arrow.mouse_filter = MOUSE_FILTER_IGNORE
			arrow.add_theme_font_override("font",preload("res://resources/ui/800.tres"))
			arrow.add_theme_font_size_override("font_size",36)
			arrow.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
			arrow.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
			b.add_child(arrow)
			arrow.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
			arrow.offset_right = -19
			arrow.draw.connect(func() -> void:
				var center := Vector2(arrow.size.x-5,arrow.size.y*.5)
				arrow.draw_polyline(PackedVector2Array([center+Vector2(-3,-7),center+Vector2(2,0),center+Vector2(-6,7)]),Color.WHITE,1.8,true)
			)
			if b.has_meta("compact"):
				arrow.hide()
			var tint := func() -> void:
				var dark := is_primary or b.has_focus() or b.is_hovered()
				badge.modulate = Color("0a1031" if dark else "69edff")
				arrow.modulate = Color("0a1031" if dark else "ffffff")
			for change: Signal in [b.mouse_entered,b.mouse_exited,b.focus_entered,b.focus_exited]:
				change.connect(tint)
			tint.call()
	b.pressed.connect(fn)
	item(b)
	return b

func picker(title: String,options: Array,index: int,fn: Callable) -> OptionButton:
	var b := OptionButton.new()
	for v: Variant in options:
		b.add_item(title+"    /    "+str(v) if name=="SettingsMenu" else "<  "+title+"   /   "+str(v)+"  >")
	b.select(index)
	b.item_selected.connect(fn)
	item(b)
	return b

func opening() -> void:
	background.texture = preload("res://assets/ui/icons/title.svg")
	shade.hide()
	card.hide()
	scroll.clip_contents = false
	scroll.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	list.size_flags_vertical = SIZE_EXPAND_FILL
	list.alignment = BoxContainer.ALIGNMENT_CENTER
	list.get_child(0).hide()
	var mark := Control.new()
	mark.custom_minimum_size = Vector2(612,410)
	mark.size_flags_horizontal = SIZE_SHRINK_CENTER
	mark.pivot_offset = Vector2(306,205)
	var wrap := Control.new()
	wrap.custom_minimum_size = mark.custom_minimum_size
	wrap.size_flags_horizontal = SIZE_SHRINK_CENTER
	wrap.add_child(mark)
	mark.rotation_degrees = -5
	list.add_child(wrap)
	list.move_child(wrap,0)
	var logo := TextureRect.new()
	logo.texture = preload("res://assets/ui/icons/score.svg")
	logo.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	logo.size = Vector2(343,237)
	var shadow := logo.duplicate() as TextureRect
	shadow.modulate = Color("071139")
	shadow.position = Vector2(-5,9)
	mark.add_child(shadow)
	mark.add_child(logo)
	var zero := Studio.new()
	zero.bagel = true
	zero.position = Vector2(354,-9)
	zero.size = Vector2(258,258)
	mark.add_child(zero)
	var word := Label.new()
	word.text = "BAGELED"
	word.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	word.position = Vector2(0,216)
	word.size.x = 612
	var face := preload("res://resources/ui/900.tres").duplicate() as FontVariation
	face.spacing_glyph = -3
	word.add_theme_font_override("font",face)
	word.add_theme_font_size_override("font_size",135)
	word.add_theme_color_override("font_color",Color("ffea39"))
	word.add_theme_color_override("font_shadow_color",Color("071139"))
	word.add_theme_constant_override("shadow_offset_x",-5)
	word.add_theme_constant_override("shadow_offset_y",9)
	mark.add_child(word)
	for x: int in [0,550]:
		for y: int in [290,315]:
			var bar := ColorRect.new()
			bar.position = Vector2(x,y)
			bar.size = Vector2(62,12)
			mark.add_child(bar)

func wordmark() -> void:
	hero = Studio.new()
	hero.menu_portrait = true
	add_child(hero)
	move_child(hero,1)
	hero.player(0)
	scroll.clip_contents = false
	var tag := list.get_child(0) as Label
	tag.remove_theme_stylebox_override("normal")
	var small := preload("res://resources/ui/700.tres").duplicate() as FontVariation
	small.spacing_glyph = 4
	tag.add_theme_font_override("font",small)
	tag.add_theme_font_size_override("font_size",12)
	var tag_wrap := Control.new()
	tag_wrap.mouse_filter = MOUSE_FILTER_IGNORE
	tag_wrap.custom_minimum_size.y = 22
	list.remove_child(tag)
	list.add_child(tag_wrap)
	list.move_child(tag_wrap,0)
	tag_wrap.add_child(tag)
	tag.position = Vector2(0,3)
	tag.size = Vector2(240,22)
	tag.pivot_offset = Vector2(30,8)
	tag.rotation_degrees = -4
	tag.text = "       SINGLES SQUASH"
	tag.draw.connect(func() -> void:
		tag.draw_circle(Vector2(30,8),8,Color("ffea39"))
		tag.draw_circle(Vector2(31,5),1.25,Color("0a1031"))
		tag.draw_circle(Vector2(35,7),1.25,Color("0a1031"))
		tag.draw_line(Vector2(185,8),Vector2(227,8),Color("ffffff88"),1)
	)
	var title := RichTextLabel.new()
	title.bbcode_enabled = true
	title.fit_content = true
	title.scroll_active = false
	title.mouse_filter = MOUSE_FILTER_IGNORE
	var face := preload("res://resources/ui/900.tres").duplicate() as FontVariation
	face.spacing_glyph = -5
	title.add_theme_font_override("normal_font",face)
	var width := face.get_string_size("BAGELED",HORIZONTAL_ALIGNMENT_LEFT,-1,143).x
	title.add_theme_font_size_override("normal_font_size",mini(150,floori(143*420/width)))
	title.add_theme_color_override("font_shadow_color",Color("061334"))
	title.add_theme_constant_override("shadow_offset_x",-4)
	title.add_theme_constant_override("shadow_offset_y",6)
	title.autowrap_mode = TextServer.AUTOWRAP_OFF
	title.text = "BAG[color=#ffea39]E[/color]LED"
	title.rotation_degrees = -4
	var wrap := Control.new()
	wrap.mouse_filter = MOUSE_FILTER_IGNORE
	wrap.focus_mode = FOCUS_NONE
	wrap.custom_minimum_size.y = 136
	list.add_child(wrap)
	wrap.add_child(title)
	title.position = Vector2(10,-37)
	title.size = Vector2(430,175)
	title.pivot_offset = Vector2(195,80)
	title.add_theme_color_override("shadow_color",Color("061334"))
func columns() -> HBoxContainer:
	wide = true
	background.visible = true
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation",24)
	list.add_child(row)
	target = row
	layout()
	return row

func endpoints(first: String, last: String) -> void:
	var parent := target
	target = HBoxContainer.new()
	parent.add_child(target)
	for text: String in [first,last]:
		var end := label(text)
		end.size_flags_horizontal = SIZE_EXPAND_FILL
		end.horizontal_alignment = HORIZONTAL_ALIGNMENT_LEFT if text==first else HORIZONTAL_ALIGNMENT_RIGHT
	target = parent

func column(row: HBoxContainer,heading: String) -> void:
	var box := VBoxContainer.new()
	box.size_flags_horizontal = SIZE_EXPAND_FILL
	box.add_theme_constant_override("separation",7 if nav.native_columns else 8)
	row.add_child(box)
	target = box
	if heading.is_empty():
		return
	var caption := label(heading)
	caption.add_theme_font_override("font",preload("res://resources/ui/700.tres"))
	caption.add_theme_color_override("font_color",Color("69edff"))

func portrait(girl: bool) -> Studio:
	var view := Studio.new()
	view.custom_minimum_size.y = 164
	target.add_child(view)
	view.player(int(girl))
	return view



func style_home_button(b: Button) -> void:
	var utility := b.text in ["SETTINGS","FULLSCREEN","FEEDBACK","QUIT"]
	var compact := b.has_meta("compact")
	var main := b.text=="LOCAL MATCH"
	var normal := StyleBoxFlat.new()
	normal.bg_color = Color("ffea39" if main else "0a1238de")
	normal.skew.x = .1584
	normal.border_width_left = 3
	normal.border_color = Color("ffffff" if main else "5590ed")
	normal.content_margin_left = (36 if main else 20) if not compact else 5
	normal.content_margin_right = 14 if not compact else 5
	normal.content_margin_top = 0
	normal.content_margin_bottom = 0
	var hover := normal.duplicate() as StyleBoxFlat
	hover.bg_color = Color.WHITE
	hover.border_color = Color("ffea39")
	if utility:
		normal = StyleBoxFlat.new()
		normal.bg_color = Color.TRANSPARENT
		normal.content_margin_left = 0
		normal.content_margin_right = 0
		hover = normal.duplicate() as StyleBoxFlat
		b.add_theme_font_size_override("font_size",16)
		b.custom_minimum_size.y = 32
		for state: String in ["hover","pressed","hover_pressed"]:
			b.add_theme_color_override("font_"+state+"_color",Color("ffea39"))
			b.add_theme_color_override("icon_"+state+"_color",Color("ffea39"))
	elif compact:
		b.add_theme_font_size_override("font_size",13)
		b.icon = null
		b.add_theme_constant_override("icon_max_width",12)
		b.custom_minimum_size.y = 32
		b.size_flags_horizontal = SIZE_EXPAND_FILL
		b.clip_text = false
		b.add_theme_color_override("font_color",Color.WHITE)
	else:
		b.add_theme_font_size_override("font_size",36 if main else 27)
		b.expand_icon = main
		b.add_theme_constant_override("icon_max_width",34 if main else 24)
		b.custom_minimum_size.y = 72 if main else 56
		b.add_theme_constant_override("h_separation",19 if main else 16)
		b.add_theme_color_override("font_color",Color("0a1031" if main else "ffffff"))
		b.add_theme_color_override("icon_normal_color",Color("0a1031" if main else "ffffff"))
	b.add_theme_stylebox_override("normal",normal)
	for state: String in ["hover","pressed","hover_pressed"]:
		b.add_theme_stylebox_override(state,hover)
	if not utility and not compact:
		var transition := func() -> void:
			b.pivot_offset = b.size*.5
			var tween := b.create_tween()
			tween.tween_property(b,"scale",Vector2(.985,1) if b.is_hovered() or b.has_focus() else Vector2.ONE,.14)
		b.mouse_entered.connect(transition)
		b.mouse_exited.connect(transition)
		b.focus_entered.connect(transition)
		b.focus_exited.connect(transition)

func decorate_label(l: Label, font_size: int, color: Color = Color.WHITE, font: Font = preload("res://resources/ui/500.tres")) -> void:
	l.mouse_filter = MOUSE_FILTER_IGNORE
	l.focus_mode = FOCUS_NONE
	l.add_theme_font_size_override("font_size",font_size)
	l.add_theme_color_override("font_color",color)
	l.add_theme_font_override("font",font)

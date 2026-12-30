extends PanelScreen

signal launch(mode: int)
signal leave

const Stage = preload("res://scripts/ui/LobbyStage.gd")
const BOLD = preload("res://resources/ui/800.tres")
const BODY = preload("res://resources/ui/500.tres")
const CYAN := Color("59ebff")
const INK := Color("082039")
const TUTORIAL := 3
const AI := -3
const WASD := -2
const ARROWS := -1
@onready var stage: Stage = $Stage/Venue
var settings: SettingsManager
var seats: Array[int]
var girls: Array[bool]
signal mode_changed(kind: int)
var mode: int
var ready_flags: Array[bool] = [false,false]
var plates: Array[Button] = []
var side := Button.new()
var back_button := Button.new()
var start: Button
var heading := Label.new()
var bumpers := Label.new()
var ai_group: VBoxContainer
var opponent: OptionButton
var local_opponent_id := ""
var ranked: Array[CPUProfile] = []
var rank_index := 0
var rank_button: Button
var aim: Button
var gamepad := false
var badges: Array[Label] = []
var options: Dictionary[String, Array] = {}
var choices: Dictionary[String, Control] = {}
var track_group: VBoxContainer
var tracks: Array[Button] = []
var summary: Label
var track: int
var court_grid: GridContainer
var area := MarginContainer.new()
var court_header: Label
var match_groups: Array[Control] = []
var match_items: Array[Control] = []
var side_row: HBoxContainer
var italic := BOLD.duplicate() as FontVariation

func _ready() -> void:
	italic.variation_transform = Transform2D(Vector2.RIGHT,Vector2(-.16,1),Vector2.ZERO)
	background.texture = stage.get_texture()
	background.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	get_window().size_changed.connect(resize_stage)
	resize_stage()
	background.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	background.mouse_filter = MOUSE_FILTER_IGNORE
	add_child(background)
	background.add_child(shade)
	shade.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	shade.mouse_filter = MOUSE_FILTER_IGNORE
	var tint := ShaderMaterial.new()
	tint.shader = preload("res://shaders/lobby_shade.gdshader")
	shade.material = tint
	var stack := VBoxContainer.new()
	stack.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	add_child(stack)
	stack.add_child(area)
	area.size_flags_vertical = SIZE_EXPAND_FILL
	var split := HBoxContainer.new()
	area.add_child(split)
	var left := VBoxContainer.new()
	left.size_flags_horizontal = SIZE_EXPAND_FILL
	left.size_flags_stretch_ratio = .565
	left.add_theme_constant_override("separation",16)
	split.add_child(left)
	left.add_child(heading)
	decorate_label(heading,56,CYAN,italic)
	heading.add_theme_color_override("font_shadow_color",Color("07162fd9"))
	heading.add_theme_constant_override("shadow_offset_y",3)
	side_row = hbox(left,14)
	side_row.add_child(side)
	style(side,false,17,italic)
	side.custom_minimum_size = Vector2(166,34)
	side.text = "<   CHOOSE SIDE   >"
	register_row(side,"ChooseSide",cycle_side)
	side.pressed.connect(step_click.bind(side))
	side_row.add_child(bumpers)
	badge(bumpers)
	left.add_child(back_button)
	style(back_button,false,16)
	back_button.size_flags_horizontal = SIZE_SHRINK_BEGIN
	back_button.custom_minimum_size = Vector2(100,32)
	back_button.pressed.connect(leave.emit)
	for i: int in 2:
		var plate := Button.new()
		add_child(plate)
		plate.set_anchors_preset(PRESET_TOP_LEFT)
		plate.anchor_left = .096 if i==0 else .509
		plate.anchor_right = plate.anchor_left
		plate.anchor_top = .35 if i==0 else .298
		plate.anchor_bottom = plate.anchor_top
		plate.grow_horizontal = GROW_DIRECTION_BOTH
		plate.custom_minimum_size = Vector2(112,52)
		style(plate,false,15)
		plate.pressed.connect(switch_rig.bind(i))
		plates.append(plate)
	split.add_child(frame)
	frame.size_flags_horizontal = SIZE_EXPAND_FILL
	frame.size_flags_stretch_ratio = .435
	frame.add_child(card)
	var glass := ShaderMaterial.new()
	glass.shader = preload("res://shaders/lobby_glass.gdshader")
	card.material = glass
	frame.add_child(inset)
	padding(inset,20,18,20,18)
	inset.add_child(scroll)
	scroll.clip_contents = false
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.add_child(list)
	list.size_flags_horizontal = SIZE_EXPAND_FILL
	list.size_flags_vertical = SIZE_EXPAND_FILL
	list.add_theme_constant_override("separation",12)
	var footer := PanelContainer.new()
	stack.add_child(footer)
	var bar := StyleBoxFlat.new()
	bar.bg_color = Color("08192df5")
	bar.border_color = CYAN
	bar.border_width_top = 2
	bar.content_margin_left = 34
	footer.add_theme_stylebox_override("panel",bar)
	footer.custom_minimum_size.y = 42
	footer.add_child(prompt)
	var hints := hbox(footer,10)
	hints.alignment = BoxContainer.ALIGNMENT_BEGIN
	for caption: String in ["Select","Back","Switch Rig","Adjust","Mode"]:
		var glyph := Label.new()
		hints.add_child(glyph)
		badge(glyph)
		if caption=="Mode":
			glyph.mouse_filter = MOUSE_FILTER_STOP
			glyph.mouse_default_cursor_shape = CURSOR_POINTING_HAND
			glyph.gui_input.connect(func(e: InputEvent) -> void:
				if e is InputEventMouseButton and e.pressed and e.button_index==MOUSE_BUTTON_LEFT:
					cycle_mode()
			)
		badges.append(glyph)
		caption_label(hints,caption+"      ",16,BODY)

func release_stage() -> void:
	background.texture = null
	stage.free()

func resize_stage() -> void:
	if is_instance_valid(stage):
		stage.size = get_window().size

func padding(box: MarginContainer,l: int,t: int,r: int,b: int) -> void:
	box.add_theme_constant_override("margin_left",l)
	box.add_theme_constant_override("margin_top",t)
	box.add_theme_constant_override("margin_right",r)
	box.add_theme_constant_override("margin_bottom",b)

func hbox(parent: Control,gap: int = 10) -> HBoxContainer:
	var line := HBoxContainer.new()
	line.add_theme_constant_override("separation",gap)
	parent.add_child(line)
	return line

func caption_label(parent: Control,caption: String,points: int = 17,font: Font = BOLD) -> Label:
	var l := Label.new()
	l.text = caption
	l.mouse_filter = MOUSE_FILTER_IGNORE
	parent.add_child(l)
	decorate_label(l,points,Color.WHITE,font)
	return l

func badge(l: Label) -> void:
	decorate_label(l,14,INK,BOLD)
	var box := StyleBoxFlat.new()
	box.bg_color = Color("d8ecf9")
	box.set_corner_radius_all(8)
	box.content_margin_left = 7
	box.content_margin_right = 7
	l.add_theme_stylebox_override("normal",box)

func prompts(pad: bool) -> void:
	gamepad = pad
	var glyphs := ["A","B","LB / RB","Left / Right","Y"] if pad else ["Enter","Esc","Q / E","Left / Right","Tab"]
	for i: int in badges.size():
		badges[i].text = glyphs[i]
	bumpers.text = glyphs[2]
	back_button.text = glyphs[1]+"   BACK"
	start.text = glyphs[0]+("    START TUTORIAL" if mode==TUTORIAL else "    START MATCH")
	if ready_flags.has(true):
		var waiting := ready_flags.find(false)
		var device := seats[waiting]
		var button := "Space" if device==WASD else "Enter" if device==ARROWS else "A"
		start.text = "P%d    %s    READY" % [waiting+1,button]

func style(b: Button,selected: bool,points: int,font: Font = BOLD) -> void:
	var tutorial_card := b.get_parent()==court_grid and mode==TUTORIAL
	b.focus_mode = FOCUS_ALL if tutorial_card or b in tracks else FOCUS_NONE
	b.mouse_default_cursor_shape = CURSOR_POINTING_HAND
	b.add_theme_font_override("font",font)
	b.add_theme_font_size_override("font_size",points)
	var box := get_theme_stylebox("active" if selected else "surface","Lobby").duplicate() as StyleBoxFlat
	if tutorial_card:
		var ring := get_theme_stylebox("ring","Lobby").duplicate() as StyleBoxFlat
		ring.border_color = CYAN
		b.add_theme_stylebox_override("focus",ring)
	if b in tracks:
		box.set_corner_radius_all(17)
		box.content_margin_left = 5
		box.content_margin_right = 5
	if b==start:
		box.skew = Vector2(.22,0)
		box.set_corner_radius_all(3)
	for state: String in ["normal","pressed","hover","hover_pressed"]:
		var face := box.duplicate() as StyleBoxFlat
		if state!="normal":
			face.border_color = CYAN
			face.bg_color = face.bg_color.lightened(.13)
		b.add_theme_stylebox_override(state,face)
		b.add_theme_color_override("font_"+("" if state=="normal" else state+"_")+"color",INK if selected else Color.WHITE)
	if not tutorial_card:
		b.add_theme_stylebox_override("focus",get_theme_stylebox("ring","Lobby"))

func register_row(c: Control,id: String,adjust: Callable = Callable()) -> void:
	c.name = id
	c.focus_mode = FOCUS_ALL
	c.focus_entered.connect(nav.remember.bind(c))
	items.append(c)
	if adjust.is_valid():
		nav.adjustments[c] = adjust
	if c is HBoxContainer or c is GridContainer:
		c.draw.connect(func() -> void:
			if c.has_focus():
				c.draw_style_box(get_theme_stylebox("ring","Lobby"),Rect2(Vector2.ZERO,c.size))
		)
		c.focus_entered.connect(c.queue_redraw)
		c.focus_exited.connect(c.queue_redraw)

func step_click(c: Button) -> void:
	c.grab_focus()
	nav.adjustments[c].call(-1 if c.get_local_mouse_position().x<c.size.x*.5 else 1)

func section(title: String) -> VBoxContainer:
	var group := VBoxContainer.new()
	group.add_theme_constant_override("separation",7)
	group.size_flags_vertical = SIZE_EXPAND_FILL
	list.add_child(group)
	caption_label(group,title)
	return group

func build_tracks() -> void:
	track_group = VBoxContainer.new()
	list.add_child(track_group)
	var row := hbox(track_group,6)
	for i: int in 2:
		var pill := Button.new()
		row.add_child(pill)
		tracks.append(pill)
		pill.custom_minimum_size.y = 34
		pill.size_flags_horizontal = SIZE_EXPAND_FILL
		pill.size_flags_stretch_ratio = 1.22 if i==0 else 1.0
		pill.set_meta("nav_row",row)
		pill.set_meta("selector",true)
		pill.focus_entered.connect(nav.remember.bind(pill))
		pill.pressed.connect(select_track.bind(i))
	summary = caption_label(track_group,"",15,BODY)
	summary.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	select_track(0)

func select_track(index: int) -> void:
	track = index
	for i: int in tracks.size():
		var pill := tracks[i]
		var done: bool = settings.values.gameplayComplete if i==0 else settings.values.rulesComplete
		pill.text = ("✓  " if done else "")+("GAMEPLAY & CONTROLS" if i==0 else "RULES OF SQUASH")
		style(pill,i==track,14,italic)
		pill.focus_mode = FOCUS_ALL
	summary.text = "Five drills from footwork to the flame trail." if track==0 else "Court lines, serves, rallies, scoring and interference."

func configure(cfg: SettingsManager,players: Array[int],models: Array[bool],kind: int,courts: Array[int]) -> void:
	settings = cfg
	seats = players
	girls = models
	mode = kind
	build_tracks()
	var courts_group := section("MATCH COURT")
	court_header = courts_group.get_child(0) as Label
	court_grid = GridContainer.new()
	courts_group.add_child(court_grid)
	add_choices(courts_group,"court",courts,["PRO GLASS","CLUB COURT","ROOFTOP NIGHT","OPEN MEADOW"],94)
	var lengths := [3,5]
	if settings.values.bestOf==1:
		lengths.push_front(1)
	var length_group := section("MATCH LENGTH")
	add_choices(length_group,"bestOf",lengths,[],56)
	if ranked.is_empty():
		build_opponents()
	else:
		ai_group = section("RANKED OPPONENT")
		rank_button = Button.new()
		ai_group.add_child(rank_button)
		rank_button.custom_minimum_size.y = 36
		style(rank_button,true,16)
		register_row(rank_button,"ranked",cycle_rank)
		rank_button.pressed.connect(step_click.bind(rank_button))
	var aiming := hbox(list)
	aiming.size_flags_vertical = SIZE_EXPAND_FILL
	caption_label(aiming,"RALLY AIMING").size_flags_horizontal = SIZE_EXPAND_FILL
	aim = Button.new()
	aiming.add_child(aim)
	style(aim,false,16,BODY)
	aim.size_flags_vertical = SIZE_SHRINK_CENTER
	aim.custom_minimum_size = Vector2(192,34)
	register_row(aim,"aimMode",cycle_aim)
	aim.pressed.connect(step_click.bind(aim))
	var stats := section("YOUR STATS")
	match_groups = [length_group,ai_group,aiming,stats]
	var well := PanelContainer.new()
	stats.add_child(well)
	var bg := StyleBoxFlat.new()
	bg.bg_color = Color("0616268c")
	bg.set_corner_radius_all(9)
	bg.set_content_margin_all(10)
	well.add_theme_stylebox_override("panel",bg)
	var content := VBoxContainer.new()
	content.add_theme_constant_override("separation",10)
	well.add_child(content)
	balance(content,"power","ACCURACY","STRENGTH")
	balance(content,"legs","ENDURANCE","SPEED")
	start = Button.new()
	list.add_child(start)
	style(start,true,21,italic)
	start.custom_minimum_size.y = 42
	register_row(start,"StartMatch")
	start.pressed.connect(begin.bind(-1))
	match_items = items.duplicate()
	apply_layout()
	gamepad = not Input.get_connected_joypads().is_empty()
	refresh_stage()
	initial_focus.call_deferred()

func build_opponents() -> void:
	ai_group = section("AI OPPONENT")
	opponent = OptionButton.new()
	ai_group.add_child(opponent)
	opponent.custom_minimum_size.y = 36
	opponent.fit_to_longest_item = false
	opponent.clip_text = true
	opponent.alignment = HORIZONTAL_ALIGNMENT_LEFT
	style(opponent,true,16)
	opponent.add_theme_color_override("font_focus_color",INK)
	opponent.add_theme_constant_override("modulate_arrow",1)
	opponent.add_theme_constant_override("arrow_margin",14)
	for state: String in ["normal","pressed","hover","hover_pressed"]:
		var face := opponent.get_theme_stylebox(state) as StyleBoxFlat
		face.content_margin_left = 14
	choices["difficulty"] = opponent
	register_row(opponent,"difficulty")
	var popup := opponent.get_popup()
	var surface := get_theme_stylebox("surface","Lobby").duplicate() as StyleBoxFlat
	surface.bg_color = Color("10283e")
	surface.border_color = CYAN
	surface.set_content_margin_all(7)
	var highlight := get_theme_stylebox("active","Lobby").duplicate() as StyleBoxFlat
	highlight.shadow_size = 0
	popup.add_theme_stylebox_override("panel",surface)
	popup.add_theme_stylebox_override("hover",highlight)
	popup.add_theme_color_override("font_hover_color",INK)
	popup.add_theme_color_override("font_color",Color.WHITE)
	popup.add_theme_font_override("font",BOLD)
	popup.add_theme_font_size_override("font_size",16)
	popup.add_theme_constant_override("v_separation",10)
	popup.max_size.y = 254
	for title: String in ["EASY   ·   RILEY","MEDIUM   ·   MORGAN","HARD   ·   CASEY"]:
		opponent.add_item(title)
	var initial: int = settings.values.difficulty
	for cpu: CPUProfile in CPURosterRegistry.new().get_cpus_by_seed():
		var specialty := cpu.archetype.trim_suffix(" (League)")
		opponent.add_item("#%d    %s    ·    %s"%[cpu.seed,cpu.name.to_upper(),specialty.to_upper()])
		var index := opponent.item_count-1
		opponent.set_item_metadata(index,cpu)
		if cpu.id==local_opponent_id:
			initial = index
	opponent.select(initial)
	opponent.item_selected.connect(func(index: int) -> void:
		if not opponent.get_item_metadata(index) is CPUProfile:
			settings.values.difficulty = index
			settings.save()
		refresh_stage()
	)

func selected_cpu() -> CPUProfile:
	if mode!=0:
		return null
	if not ranked.is_empty():
		return ranked[rank_index]
	return opponent.get_item_metadata(opponent.selected) as CPUProfile

func add_choices(group: VBoxContainer,key: String,values: Array,titles: Array,height: int) -> void:
	var row: Container = court_grid if key=="court" else hbox(group)
	choices[key] = row
	options[key] = values
	register_row(row,key,cycle_choice.bind(key))
	for value: int in values:
		var b := Button.new()
		b.size_flags_horizontal = SIZE_EXPAND_FILL
		b.custom_minimum_size.y = height
		row.add_child(b)
		if key=="court":
			b.name = "Court%d"%value
			# The shared focus helper groups each pair by its first control.
			b.set_meta("nav_row",row.get_child(b.get_index() - b.get_index()%2))
			b.focus_entered.connect(nav.remember.bind(b))
			b.focus_entered.connect(select_choice.bind(value,key))
			var pic := TextureRect.new()
			pic.texture = load("res://assets/ui/venue%d.webp"%value) as Texture2D
			pic.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
			pic.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
			pic.mouse_filter = MOUSE_FILTER_IGNORE
			b.add_child(pic)
			pic.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
			pic.offset_top = 3
			pic.offset_left = 3
			pic.offset_right = -3
			pic.offset_bottom = -25
			var title := caption_label(b,titles[value],13)
			title.set_anchors_and_offsets_preset(PRESET_BOTTOM_WIDE)
			title.offset_top = -24
			title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		elif key=="bestOf":
			var labels := VBoxContainer.new()
			b.add_child(labels)
			labels.mouse_filter = MOUSE_FILTER_IGNORE
			labels.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
			labels.offset_left = 14
			labels.alignment = BoxContainer.ALIGNMENT_CENTER
			labels.add_theme_constant_override("separation",0)
			caption_label(labels,"BEST OF %d"%value,18)
			caption_label(labels,"First to %d games"%ceili(value*.5) if value>1 else "Single game",14,BODY)
		else:
			b.text = titles[value]
		b.pressed.connect(select_choice.bind(value,key))
	paint_choices(key)

func paint_choices(key: String) -> void:
	var row := choices[key]
	for i: int in row.get_child_count():
		var b := row.get_child(i) as Button
		var selected: bool = options[key][i]==settings.values[key]
		style(b,selected,15)
		for l: Label in b.find_children("*","Label",true,false):
			l.add_theme_color_override("font_color",INK if selected else Color.WHITE)

func cycle_choice(delta: int,key: String) -> void:
	var values := options[key]
	select_choice(values[posmod(values.find(settings.values[key])+delta,values.size())],key)

func select_choice(value: int,key: String) -> void:
	if mode==TUTORIAL and key=="court":
		var target_card := court_grid.get_child(options.court.find(value)) as Button
		if not target_card.has_focus():
			target_card.grab_focus()
			return
		primary = target_card
		if settings.values.court==value:
			return
	else:
		choices[key].grab_focus()
	settings.values[key] = value
	settings.save()
	paint_choices(key)
	refresh_stage()

func cycle_aim(delta: int) -> void:
	settings.values.aimMode = posmod(settings.values.aimMode+delta,2)
	settings.save()
	update_aim()

func update_aim() -> void:
	aim.text = "<     %s aiming     >"%SettingsManager.OPTIONS.aimMode[settings.values.aimMode]

func balance(parent: VBoxContainer,key: String,first: String,last: String) -> void:
	var group := VBoxContainer.new()
	parent.add_child(group)
	group.add_theme_constant_override("separation",0)
	var ends := hbox(group)
	caption_label(ends,first,15,italic).size_flags_horizontal = SIZE_EXPAND_FILL
	caption_label(ends,last,15,italic)
	var slider := HSlider.new()
	group.add_child(slider)
	register_row(slider,key)
	slider.max_value = 1
	slider.step = .01
	slider.value = settings.values[key]
	slider.custom_minimum_size.y = 16
	var track := StyleBoxFlat.new()
	track.bg_color = Color("45566a")
	track.set_corner_radius_all(3)
	track.content_margin_top = 2
	track.content_margin_bottom = 2
	slider.add_theme_stylebox_override("slider",track)
	var fill := track.duplicate() as StyleBoxFlat
	fill.bg_color = Color("ffcf64")
	slider.add_theme_stylebox_override("focus",get_theme_stylebox("ring","Lobby"))
	for suffix: String in ["","_highlight"]:
		slider.add_theme_stylebox_override("grabber_area"+suffix,fill)
		slider.add_theme_icon_override("grabber"+suffix,preload("res://assets/ui/icons/lobby_thumb.svg"))
	var readouts := hbox(group)
	var left := caption_label(readouts,"",14,BODY)
	left.size_flags_horizontal = SIZE_EXPAND_FILL
	var right := caption_label(readouts,"",14,BODY)
	var update := func(value: float) -> void:
		if key=="power":
			var spread := roundi(700*.036*pow(value,1.3))
			left.text = "perfect aim" if spread==0 else "about ±%d cm at 7 m"%spread
			right.text = "%.1f km/h drives"%((23+15*value)*3.6)
		else:
			left.text = "%.2f stamina bars"%(7-4*value)
			right.text = "%.2f m/s sprint"%(4+2.4*value)
	update.call(slider.value)
	slider.value_changed.connect(update)
	slider.value_changed.connect(func(v: float) -> void:
		settings.values[key] = v
		settings.save()
	)

func apply_layout() -> void:
	var tutorial := mode==TUTORIAL
	padding(area,34,62 if tutorial else 30,96 if tutorial else 34,20)
	side_row.visible = not tutorial
	for group: Control in match_groups:
		group.visible = not tutorial
	frame.size_flags_vertical = SIZE_SHRINK_CENTER if tutorial else SIZE_FILL
	frame.size_flags_horizontal = SIZE_SHRINK_END if tutorial else SIZE_EXPAND_FILL
	frame.custom_minimum_size.x = 416 if tutorial else 0
	court_header.text = "SELECT COURT" if tutorial else "MATCH COURT"
	decorate_label(court_header,27 if tutorial else 17,CYAN if tutorial else Color.WHITE,italic if tutorial else BOLD)
	court_grid.columns = 2 if tutorial else 4
	court_grid.focus_mode = FOCUS_NONE if tutorial else FOCUS_ALL
	court_grid.add_theme_constant_override("h_separation",14 if tutorial else 10)
	court_grid.add_theme_constant_override("v_separation",14)
	list.add_theme_constant_override("separation",12)
	items.clear()
	track_group.visible = tutorial
	if tutorial:
		items.append_array(tracks)
	for button: Button in court_grid.get_children():
		button.custom_minimum_size.y = 106 if tutorial else 94
		var label := button.get_child(1) as Label
		label.add_theme_font_size_override("font_size",16 if tutorial else 13)
		label.offset_top = -28 if tutorial else -24
		(button.get_child(0) as TextureRect).offset_bottom = -29 if tutorial else -25
		if tutorial:
			items.append(button)
	if tutorial:
		items.append(start)
		primary = court_grid.get_child(options.court.find(settings.values.court)) as Button if not options.court.is_empty() else start
	else:
		items.assign(match_items)
		primary = court_grid
	nav.last = null
	paint_choices("court")

func cycle_rank(delta: int) -> void:
	rank_index = posmod(rank_index+delta,ranked.size())
	refresh_stage()

func refresh_stage() -> void:
	var cpu := selected_cpu()
	var preview := girls.duplicate()
	if cpu:
		if rank_button:
			rank_button.text = "<    #%d   %s    >"%[cpu.seed,cpu.name.to_upper()]
		preview[seats.find(AI)] = cpu.rig=="girl"
	heading.text = ["/ 1 VS AI","/ LOCAL 1V1","/ SOLO","/ TUTORIAL"][mode]
	ai_group.visible = mode==0
	for i: int in 2:
		var device := seats[i]
		plates[i].visible = i==0 or mode<2
		var input_name := "WASD" if device==WASD else "ARROWS" if device==ARROWS else "PAD %d"%(device+1)
		var who := "AI\n"+str(SettingsManager.OPTIONS.difficulty[settings.values.difficulty]).to_upper() if device==AI else ("GIRL" if girls[i] else "BOY")+"\n("+input_name+")"
		var roster_seat := device==AI and cpu!=null
		plates[i].text = "AI   ·   #%d\n%s"%[cpu.seed,cpu.name.replace(' "Zero"', "").to_upper()] if roster_seat else "PLAYER %d · "%(i+1)+who
		plates[i].mouse_default_cursor_shape = CURSOR_ARROW if roster_seat else CURSOR_POINTING_HAND
	ready_flags.fill(false)
	prompts(gamepad)
	update_aim()
	stage.showcase(settings,preview,mode>=2,cpu,seats.find(AI))
	link_focus()

func devices() -> Array[int]:
	var result: Array[int] = []
	result.assign(Input.get_connected_joypads())
	if result.size()<2:
		result.append_array([WASD,ARROWS])
	return result

func cycle_side(delta: int) -> void:
	var available := devices()
	var pairs: Array[Array] = []
	for d: int in available:
		if mode==1:
			for other: int in available:
				if d!=other:
					pairs.append([d,other])
		else:
			pairs.append([d,AI])
			if mode==0:
				pairs.append([AI,d])
	var index := posmod(pairs.find(seats)+delta,pairs.size())
	if seats[0]==pairs[index][1] or seats[1]==pairs[index][0]:
		girls.reverse()
	seats.assign(pairs[index])
	refresh_stage()

func join_device(device: int) -> void:
	if mode!=0 or device in seats or device not in devices():
		cycle_side(1)
		return
	seats[seats.find(AI)] = device
	mode = 1
	mode_changed.emit(mode)
	refresh_stage()

func cycle_mode() -> void:
	var was_tutorial := mode==TUTORIAL
	mode = (mode+1)%4
	mode_changed.emit(mode)
	var available := devices()
	seats.assign([available[0],available[1] if mode==1 else AI])
	var layout_changed := was_tutorial or mode==TUTORIAL
	if layout_changed:
		apply_layout()
	refresh_stage()
	if layout_changed:
		primary.grab_focus()

func switch_rig(i: int) -> void:
	if seats[i]==AI and selected_cpu():
		return
	girls[i] = not girls[i]
	if i==0:
		settings.values.female = girls[i]
		settings.values.characterChosen = true
		settings.save()
	refresh_stage()

func begin(i: int) -> void:
	if mode==1:
		if i<0:
			i = ready_flags.find(false)
		ready_flags[i] = true
		if ready_flags.has(false):
			prompts(gamepad)
			return
	launch.emit(mode)

func _process(dt: float) -> void:
	super(dt)
	if is_visible_in_tree():
		nav.repeat_slider(dt)

func handle(e: InputEvent,owner: Control) -> bool:
	if e is InputEventJoypadMotion and absf(e.axis_value)>.55 and not gamepad:
		prompts(true)
	if not e.is_pressed() or e.is_echo():
		return false
	var pad: int = e.button_index if e is InputEventJoypadButton else -1
	var key: int = e.keycode if e is InputEventKey else -1
	if pad>=0 or key>=0:
		prompts(pad>=0)
	var device := e.device if pad>=0 else ARROWS if key==KEY_ENTER else WASD
	var player := seats.find(device)
	if pad==JOY_BUTTON_Y or key==KEY_TAB:
		cycle_mode()
		return true
	if pad in [JOY_BUTTON_LEFT_SHOULDER,JOY_BUTTON_RIGHT_SHOULDER] or key in [KEY_Q,KEY_E]:
		if mode==1 and key>=0:
			player = int(key==KEY_E)
		switch_rig(player if player>=0 else int(seats[0]==AI))
		return true
	if e.is_action_pressed("ui_accept"):
		if opponent and owner==opponent:
			opponent.show_popup()
		elif owner in tracks:
			select_track(tracks.find(owner))
		elif owner==side:
			join_device(device)
		elif owner==start:
			if mode!=1 or player>=0 or e is InputEventAction:
				begin(player)
		elif owner in nav.adjustments:
			nav.adjustments[owner].call(1)
		elif owner==null:
			nav.recover()
		return true
	return false

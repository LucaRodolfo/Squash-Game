extends RefCounted

# Rows are in reading order. Horizontal controls share a row, except
# independent selectors which consume left/right themselves.
var active: Array[Control] = []
var adjustments: Dictionary[Control, Callable] = {}
var last: Control
var native_columns := false
var stick: Dictionary[int, int] = {}

static func install_actions() -> void:
	for action: String in ["ui_accept","ui_cancel"]:
		var button := InputEventJoypadButton.new()
		button.device = -1
		button.button_index = JOY_BUTTON_A if action=="ui_accept" else JOY_BUTTON_B
		if not InputMap.action_has_event(action,button):
			InputMap.action_add_event(action,button)

static func available(c: Control) -> bool:
	return is_instance_valid(c) and c.is_visible_in_tree() and c.focus_mode==Control.FOCUS_ALL and not (c is BaseButton and c.disabled) and not (c is LineEdit and not c.editable)

func remember(c: Control) -> void:
	last = c

func refresh(items: Array[Control], force: bool = false) -> void:
	var valid := items.filter(available)
	if not force and valid==active:
		return
	active = valid
	var rows: Array[Array] = []
	var previous: Variant = null
	for i: int in active.size():
		var c := active[i]
		c.focus_previous = c.get_path_to(active[i-1])
		c.focus_next = c.get_path_to(active[(i+1)%active.size()])
		# Keep Settings' existing spatial navigation between its three columns.
		if native_columns:
			c.focus_neighbor_top = c.focus_previous if i==0 else NodePath()
			c.focus_neighbor_bottom = c.focus_next if i==active.size()-1 else NodePath()
			continue
		var group: Variant = c.get_meta("nav_row",c)
		if group!=previous:
			rows.append([])
			previous = group
		rows[-1].append(c)
	for i: int in rows.size():
		var row := rows[i]
		for j: int in row.size():
			var c: Control = row[j]
			c.focus_neighbor_left = c.get_path_to(row[j-1])
			c.focus_neighbor_right = c.get_path_to(row[(j+1)%row.size()])
			c.focus_neighbor_top = c.get_path_to(landing(rows[i-1],j))
			c.focus_neighbor_bottom = c.get_path_to(landing(rows[(i+1)%rows.size()],j))
	if not active.is_empty() and is_instance_valid(last) and last not in active:
		var origin := items.find(last)
		var nearest := active[0]
		for candidate: Control in active:
			if absi(items.find(candidate)-origin)<absi(items.find(nearest)-origin):
				nearest = candidate
		nearest.grab_focus()

func landing(row: Array, column: int) -> Control:
	for c: Control in row:
		if c.get_meta("selected",false) or (c is Button and c.has_meta("setting_key") and c.button_pressed):
			return c
	return row[mini(column,row.size()-1)]

func recover() -> void:
	if not active.is_empty():
		var target := last if last in active else active[0]
		target.grab_focus()

var held: HSlider
var repeat_delay: float
var held_step: int

func repeat_slider(dt: float) -> void:
	if not is_instance_valid(held) or not held.has_focus() or not Input.is_action_pressed("ui_right" if held_step>0 else "ui_left"):
		held = null
		return
	repeat_delay -= dt
	if repeat_delay<=0:
		repeat_delay = .045
		held.value += held_step*held.step

func navigate(event: InputEvent, owner: Control) -> bool:
	if event is InputEventJoypadMotion and not native_columns:
		if event.axis not in [JOY_AXIS_LEFT_X,JOY_AXIS_LEFT_Y]:
			return false
		var key: int = event.device*2+event.axis
		if absf(event.axis_value)<.35:
			stick.erase(key)
			return true
		var direction := signi(roundi(event.axis_value))
		if absf(event.axis_value)<.55 or stick.get(key,0)==direction:
			return true
		stick[key] = direction
	var step := int(event.is_action_pressed("ui_right",true))-int(event.is_action_pressed("ui_left",true))
	var vertical := int(event.is_action_pressed("ui_down",true))-int(event.is_action_pressed("ui_up",true))
	if not step and not vertical:
		return false
	if owner not in active:
		recover()
		return true
	if native_columns:
		return false
	if vertical:
		var path := owner.focus_neighbor_top if vertical<0 else owner.focus_neighbor_bottom
		(owner.get_node(path) as Control).grab_focus()
	elif adjustments.has(owner):
		adjustments[owner].call(step)
	elif owner is OptionButton:
		var index := posmod(owner.selected+step,owner.item_count)
		owner.select(index)
		owner.item_selected.emit(index)
	elif owner is HSlider:
		owner.value += step*owner.step
		if event is InputEventJoypadButton or event is InputEventJoypadMotion:
			held = owner
			held_step = step
			repeat_delay = .28
	elif owner is LineEdit and event is InputEventKey:
		return false
	elif owner.has_meta("seat"):
		return false
	else:
		var path := owner.focus_neighbor_left if step<0 else owner.focus_neighbor_right
		var next := owner.get_node(path) as Control
		next.grab_focus()
		if next is Button and next.has_meta("setting_key"):
			next.button_pressed = true
			next.pressed.emit()
		elif next is Button and next.has_meta("selector"):
			next.pressed.emit()
	return true


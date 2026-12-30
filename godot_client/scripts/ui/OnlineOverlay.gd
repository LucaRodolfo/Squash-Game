extends PanelScreen

const Adapter = preload("res://scripts/net/OnlineUIAdapter.gd")
signal closed
var adapter := Adapter.new()
var status: Label
var code_field: LineEdit
var slots: Label
var ready_button: Button
var invite_field: LineEdit
var prediction_button: CheckButton
var in_room := false

func _ready() -> void:
	super()
	adapter.changed.connect(sync)
	label("Join a room",true)
	label("Enter the room code or a localhost / LAN address.")
	if NetworkManager.instance.steam.available:
		picker("Connection", ["Steam", "LAN / Localhost (ENet)"], int(NetworkManager.instance.use_enet), select_transport)
		action("Create room", create_room)
	label("Room code")
	code_field = entry("Room code or IP:port","",64)
	
	primary = code_field
	code_field.text_submitted.connect(func(value: String) -> void: adapter.open(value,false))
	label("Your name")
	entry("Player",adapter.options.get("name",""),14).text_changed.connect(set_option.bind("name"))
	status = label("")
	target = HBoxContainer.new()
	list.add_child(target)
	action("Back",leave)
	action("Join",join_room)
	target = list

func select_transport(index: int) -> void:
	NetworkManager.instance.use_enet = index == 1

func create_room() -> void:
	adapter.open("", true)

func join_room() -> void:
	adapter.open(code_field.text,false)

func entry(hint: String, value: String, limit: int) -> LineEdit:
	var field := LineEdit.new()
	field.max_length = limit
	field.placeholder_text = hint
	field.add_theme_color_override("font_placeholder_color",Color("c5d9f6"))
	field.text = value
	field.alignment = HORIZONTAL_ALIGNMENT_CENTER
	field.add_theme_stylebox_override("normal",get_theme_stylebox("normal","Button"))
	item(field)
	return field

func set_option(value: Variant, key: String) -> void:
	adapter.set_option(key,value)

func leave() -> void:
	adapter.leave()
	closed.emit()

func copy(value: String) -> void:
	if DisplayServer.has_feature(DisplayServer.FEATURE_CLIPBOARD):
		DisplayServer.clipboard_set(value)
		status.text = "Copied   ·   "+adapter.status
	else:
		status.text = "Clipboard unavailable"

func sync() -> void:
	if adapter.code.is_empty() or NetworkManager.instance.state==NetworkManager.State.CONNECTING:
		status.text = adapter.status
		if is_instance_valid(code_field) and not nav.available(get_viewport().gui_get_focus_owner()):
			code_field.grab_focus()
		return
	if not in_room:
		build_room()
	status.text = adapter.status + "   /   %s   /   Best of %d"%[SettingsManager.OPTIONS.court[int(adapter.options.get("court",0))],int(adapter.options.get("bestOf",5))]
	slots.text = "%s (%s)   /   %s             %s   /   %s"%[adapter.local_name,"Girl" if NetworkManager.instance.rigs[NetworkManager.instance.local_index()] else "Boy","READY" if adapter.ready else "NOT READY",adapter.peer + " (" + ("Girl" if NetworkManager.instance.rigs[1-NetworkManager.instance.local_index()] else "Boy") + ")","READY" if adapter.peer_ready else "NOT READY"]
	ready_button.text = "UNREADY" if adapter.ready else "READY"
	for item: Control in items:
		if item is Button and item.has_meta("setting_key"):
			item.set_pressed_no_signal(item.get_meta("setting_value")==adapter.options.get(item.get_meta("setting_key")))
	if is_instance_valid(prediction_button):
		prediction_button.set_pressed_no_signal(adapter.options.get("prediction",true))
	link_focus()

func cards(key: String, choices: Array, values: Array, selected: Variant) -> void:
	var parent := target
	var group := ButtonGroup.new()
	for i: int in choices.size():
		if i%2==0:
			target = HBoxContainer.new()
			parent.add_child(target)
		var card_button := action(choices[i],set_option.bind(values[i],key))
		card_button.set_meta("nav_row",group)
		card_button.disabled = key in ["court","bestOf"] and not adapter.host
		card_button.alignment = HORIZONTAL_ALIGNMENT_CENTER
		card_button.toggle_mode = true
		card_button.button_group = group
		card_button.set_meta("setting_key",key)
		card_button.set_meta("setting_value",values[i])
		card_button.button_pressed = values[i]==selected
		card_button.add_theme_font_size_override("font_size",17)
		card_button.add_theme_stylebox_override("pressed",get_theme_stylebox("normal","Primary"))
	target = parent

func build_room() -> void:
	in_room = true
	items.clear()
	for child: Node in list.get_children():
		list.remove_child(child)
		child.queue_free()
	var v := adapter.options
	target = HBoxContainer.new()
	list.add_child(target)
	label("Room   "+adapter.code,true).size_flags_horizontal = SIZE_EXPAND_FILL
	action("Copy code",copy.bind(adapter.code))
	target = list
	status = label("")
	status.modulate = Color("69edff")
	var pill := StyleBoxFlat.new()
	pill.bg_color = Color("071336e6")
	pill.skew.x = -.16
	pill.content_margin_left = 16
	pill.content_margin_right = 16
	status.size_flags_horizontal = SIZE_EXPAND_FILL
	status.add_theme_stylebox_override("normal",pill)
	slots = label("")
	if adapter.host and adapter.steam_mode:
		action("Invite friend", NetworkManager.instance.invite_friend)
	elif adapter.host:
		target = HBoxContainer.new()
		list.add_child(target)
		label("Local address   ·   Share the code or your LAN IP").size_flags_horizontal = SIZE_EXPAND_FILL
		invite_field = entry("",adapter.invite,0)
		invite_field.editable = false
		action("Copy",copy.bind(adapter.invite))
		target = list
	var line := columns()
	column(line,"YOUR PLAYER")
	cards("female",["Male","Female"],[false,true],v.get("female",false))
	label("Your name")
	var name_field: LineEdit = entry("Player",adapter.local_name if adapter.steam_mode else v.get("name",""),14)
	name_field.editable = not adapter.steam_mode
	name_field.text_changed.connect(set_option.bind("name"))
	picker("Rally aiming",["Swipe aiming","Precision aiming"],v.get("aimMode",0),set_option.bind("aimMode"))
	for key: String in ["power","legs"]:
		endpoints("Accuracy" if key=="power" else "Endurance","Strength" if key=="power" else "Speed")
		var slider := HSlider.new()
		slider.max_value = 1
		slider.step = .01
		slider.value = v.get(key,.5)
		slider.value_changed.connect(set_option.bind(key))
		item(slider)
	column(line,"MATCH COURT")
	cards("court",SettingsManager.OPTIONS.court,[0,1,2,3],v.get("court",0))
	label("SHARED RULES")
	var prediction := CheckButton.new()
	prediction_button = prediction
	prediction.text = "Ball prediction line"
	prediction.button_pressed = v.get("prediction",true)
	prediction.disabled = not adapter.host
	prediction.toggled.connect(set_option.bind("prediction"))
	item(prediction)
	if adapter.host:
		label("MATCH LENGTH")
		cards("bestOf",["Best of 3 · First to 2","Best of 5 · First to 3"],[3,5],5 if v.get("bestOf",5)==5 else 3)
		label("The host’s game is the referee and sets the match length and game speed for both players.")
	target = HBoxContainer.new()
	list.add_child(target)
	action("Leave room",leave)
	ready_button = action("Ready",adapter.toggle_ready)
	
	target = list
	primary = ready_button
	ready_button.grab_focus()
	link_focus()



func _exit_tree() -> void:
	if NetworkManager.instance and NetworkManager.instance.changed.is_connected(adapter.sync):
		NetworkManager.instance.changed.disconnect(adapter.sync)

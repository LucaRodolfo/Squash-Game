extends SceneTree
const App = preload("res://scripts/Main.gd")

func _initialize() -> void:
	run.call_deferred()

func gamepad_hint() -> InputEventJoypadButton:
	var e := InputEventJoypadButton.new()
	e.button_index = JOY_BUTTON_DPAD_UP
	e.pressed = true
	return e

func run() -> void:
	var app := preload("res://scenes/Main.tscn").instantiate()
	app.settings.path = "user://test_lobby_capture.cfg"
	root.add_child(app)
	print(OS.get_user_data_dir())
	if DisplayServer.get_name()!="headless":
		while not app.waiting.is_empty():
			await process_frame
		app.menu()
		root.mode = Window.MODE_WINDOWED
		app.music.now_playing("Club Privé")
		for width: int in [1920,2560,3840]:
			root.size = Vector2i(width,width*9/16)
			await create_timer(.4).timeout
			await RenderingServer.frame_post_draw
			var image := root.get_texture().get_image()
			image.save_png("user://screenshot_port_home_%d.png"%width)
			if width==3840:
				image.save_png("user://screenshot_port_home.png")
	app.settings.values.merge({"court":0,"bestOf":5,"power":.5,"legs":.5,"aimMode":0},true)
	app.select_mode(0)
	app._input(gamepad_hint())
	var screen: PanelScreen = app.panel
	var failures := 0
	for width: int in [1920,2560,3840]:
		root.size = Vector2i(width,width*9/16)
		await create_timer(.3).timeout
		for frame: int in 5:
			await process_frame
		print("Choose Sides ",root.size," card=",screen.card.size," content=",screen.list.size," scroll=",screen.scroll.size)
		if not screen.card.get_global_rect().grow(2).encloses(screen.scroll.get_global_rect()):
			push_error("Content exceeds panel")
			failures += 1
		for control: Control in screen.items:
			if control!=screen.items[0] and not screen.scroll.get_global_rect().grow(2).encloses(control.get_global_rect()):
				push_error("Overflow "+str(control.get_path())+" "+str(control.get_global_rect()))
				failures += 1
			if control is BaseButton and control.disabled:
				continue
			control.grab_focus()
			if not control.has_focus():
				push_error("Focus "+str(control.get_path()))
				failures += 1
		if screen.scroll.get_v_scroll_bar().visible:
			push_error("Unexpected scrollbar")
			failures += 1
		if DisplayServer.get_name()!="headless":
			screen.primary.grab_focus()
			await process_frame
			await RenderingServer.frame_post_draw
			var image := root.get_texture().get_image()
			image.save_png("user://screenshot_port_setup_%d.png"%width)
			if width==3840:
				image.save_png("user://screenshot_port_setup.png")
	var lobby := screen as App.Lobby
	lobby.cycle_mode()
	await create_timer(.2).timeout
	if lobby.ai_group.visible or not screen.card.get_global_rect().grow(2).encloses(screen.scroll.get_global_rect()):
		push_error("Two-human setup state or bounds")
		failures += 1
	app.process_mode = Node.PROCESS_MODE_DISABLED
	app.soundtrack.stop()
	app.sound.set_process(false)
	for audio: Node in app.sound.get_children():
		if audio is AudioStreamPlayer:
			audio.stop()
	await create_timer(.35,true,false,true).timeout
	app.free()
	await create_timer(.35,true,false,true).timeout
	print("Choose Sides failures ",failures)
	quit(int(failures>0))

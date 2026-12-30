extends SceneTree

const App = preload("res://scripts/Main.gd")
var failures := 0

func check(ok: bool, context: String) -> void:
	if not ok:
		push_error(context)
		failures += 1

func _initialize() -> void:
	run.call_deferred()

func assert_focus(app: App, context: String) -> void:
	var owner := root.gui_get_focus_owner()
	check(owner in app.panel.items and PanelScreen.Focus.available(owner),context+" focus")
	if app.panel.nav.native_columns:
		return
	for control: Control in app.panel.nav.active:
		for path: NodePath in [control.focus_neighbor_top,control.focus_neighbor_bottom,control.focus_neighbor_left,control.focus_neighbor_right,control.focus_next,control.focus_previous]:
			check(not path.is_empty() and control.get_node_or_null(path) in app.panel.nav.active,context+" explicit links")

func opened(app: App, screen: String) -> void:
	for frame: int in 6:
		await process_frame
	check(app.panel.name==screen,screen+" opened")
	assert_focus(app,screen)
	check(app.panel.frame.get_global_rect().end.y<=app.panel.prompt.global_position.y,screen+" prompt clear")
	check(not app.panel.scroll.get_v_scroll_bar().visible,screen+" content fits "+str(app.panel.list.size)+" mode "+str(app.mode))

func cancel(app: App) -> void:
	var event := InputEventAction.new()
	event.action = "ui_cancel"
	event.pressed = true
	app._input(event)

func pad(button: JoyButton) -> InputEventJoypadButton:
	var event := InputEventJoypadButton.new()
	event.button_index = button
	event.pressed = true
	return event

func navigation(app: App) -> void:
	check(pad(JOY_BUTTON_A).is_action_pressed("ui_accept") and pad(JOY_BUTTON_B).is_action_pressed("ui_cancel"),"face bindings")
	app.menu()
	await opened(app,"MainMenu")
	var first := root.gui_get_focus_owner()
	first.release_focus()
	app._input(pad(JOY_BUTTON_DPAD_DOWN))
	check(first.has_focus(),"empty click recovery")
	var stick := InputEventJoypadMotion.new()
	stick.axis = JOY_AXIS_LEFT_Y
	stick.axis_value = 1.0
	app._input(stick)
	app._input(stick)
	check(app.panel.items[1].has_focus(),"left stick moves once")
	app.panel.items[8].grab_focus()
	var accept := pad(JOY_BUTTON_A)
	root.push_input(accept)
	accept.pressed = false
	root.push_input(accept)
	await opened(app,"ConfirmDialog")
	check(app.panel.items[0].has_focus(),"safe modal default")
	app._input(pad(JOY_BUTTON_B))
	await opened(app,"MainMenu")
	check(app.panel.items[8].has_focus(),"modal restores Quit")
	app.panel.items[5].grab_focus()
	app.preferences()
	await opened(app,"SettingsMenu")
	cancel(app)
	await opened(app,"MainMenu")
	check(app.panel.items[5].has_focus(),"restore home Settings")
	app.panel.items[9].grab_focus()
	(app.panel.items[9] as Button).pressed.emit()
	await opened(app,"MatchLobby")
	check(app.ranked_match,"ranked setup")
	cancel(app)
	await opened(app,"MainMenu")
	check(app.panel.items[9].has_focus(),"restore Ranked")
	app.panel.items[12].grab_focus()
	app.online(false)
	await opened(app,"OnlineOverlay")
	cancel(app)
	await opened(app,"MainMenu")
	check(app.panel.items[12].has_focus(),"restore Join")
	app.panel.items[0].grab_focus()
	(app.panel.items[0] as Button).pressed.emit()
	await opened(app,"MatchLobby")
	check(app.panel.primary.has_focus(),"court focus")
	var first_lobby := app.panel as App.Lobby
	first_lobby.side.grab_focus()
	var join := InputEventKey.new()
	join.keycode = KEY_ENTER
	join.pressed = true
	if Input.get_connected_joypads().size()<2:
		app._input(join)
		check(app.mode==1 and not first_lobby.ai_group.visible and app.seats.has(-1),"second keyboard joins")
	var escape := InputEventKey.new()
	escape.keycode = KEY_ESCAPE
	escape.pressed = true
	app._input(escape)
	await opened(app,"MainMenu")
	check(app.panel.items[0].has_focus(),"Esc restores Local Match")
	check(not is_instance_valid(first_lobby),"back releases lobby")
	app.select_mode(0)
	await opened(app,"MatchLobby")
	var lobby := app.panel as App.Lobby
	var order := ["ChooseSide","court","bestOf","difficulty","aimMode","power","legs","StartMatch"]
	for kind: int in 3:
		check(lobby.mode==kind and lobby.ai_group.visible==(kind==0),"mode visibility")
		check(lobby.stage.actors.size()==(1 if kind==2 else 2),"athlete count")
		var expected := order.duplicate()
		if kind!=0:
			expected.erase("difficulty")
		lobby.side.grab_focus()
		for direction: String in ["ui_down","ui_up"]:
			for i: int in expected.size():
				var index := i if direction=="ui_down" else -i
				check(root.gui_get_focus_owner().name==expected[index],"focus order "+direction+" "+str(index))
				action(app,direction)
			check(lobby.side.has_focus(),"focus wraps")
		lobby.primary.grab_focus()
		lobby.primary.release_focus()
		action(app,"ui_right")
		check(lobby.primary.has_focus(),"recover court")
		if kind==0:
			var initial := lobby.stage.court
			for step: int in range(1,5):
				var court := (initial+step)%4
				action(app,"ui_right")
				check(lobby.stage.court==court and lobby.stage.find_children("*","WorldEnvironment",true,false).size()==1,"swap court "+str(court))
			lobby.choices.difficulty.grab_focus()
		app._input(pad(JOY_BUTTON_Y))
		assert_focus(app,"mode switch")
	await opened(app,"MatchLobby")
	check(lobby.mode==3 and lobby.court_grid.get_child(lobby.stage.court)==root.gui_get_focus_owner(),"Tutorial selected court")
	check(lobby.start.text=="A    START TUTORIAL","controller tutorial prompt")
	var original := app.girls[0]
	app._input(pad(JOY_BUTTON_RIGHT_SHOULDER))
	check(app.girls[0]!=original and lobby.primary.has_focus(),"tutorial rig switch")
	var key := InputEventKey.new()
	key.pressed = true
	key.keycode = KEY_Q
	app._input(key)
	check(app.girls[0]==original and lobby.start.text=="Enter    START TUTORIAL","keyboard tutorial prompt")
	lobby.items[0].grab_focus()
	action(app,"ui_right")
	check(lobby.track==1 and lobby.tracks[1].has_focus(),"rules selector")
	check(lobby.summary.text.contains("scoring") and not lobby.summary.text.contains("soon"),"live rules description")
	action(app,"ui_left")
	check(lobby.track==0,"gameplay selector")
	action(app,"ui_down")
	var directions := ["ui_right","ui_down","ui_down","ui_up","ui_left","ui_up","ui_down","ui_down","ui_down"]
	var destinations := [3,5,6,4,5,3,5,6,0]
	for i: int in directions.size():
		action(app,directions[i])
		var index: int = destinations[i]
		assert_focus(app,directions[i])
		check(lobby.items[index].has_focus(),"grid destination "+str(index))
		if index in [2,3,4,5]:
			check(lobby.stage.court==index-2 and lobby.stage.find_children("*","WorldEnvironment",true,false).size()==1,"tutorial preview "+str(index))
	for step: int in 3:
		app._input(pad(JOY_BUTTON_DPAD_DOWN))
	check(lobby.start.has_focus(),"left column to start")
	key.keycode = KEY_TAB
	app._input(key)
	await opened(app,"MatchLobby")
	check(app.mode==0 and lobby.primary.has_focus() and lobby.side.is_visible_in_tree(),"Tab restores AI focus")
	check(lobby.court_grid.columns==4 and lobby.court_header.text=="MATCH COURT" and lobby.start.text=="Enter    START MATCH","restored match strip")
	for group: Control in lobby.match_groups:
		check(group.is_visible_in_tree(),"restored "+str(group.get_path()))
	action(app,"ui_down")
	check(lobby.choices.bestOf.has_focus(),"restored match length navigation")
	cancel(app)
	await opened(app,"MainMenu")

func action(app: App,id: String) -> void:
	var e := InputEventAction.new()
	e.action = id
	e.pressed = true
	app._input(e)

func tutorial_layout(lobby: App.Lobby) -> void:
	var grid := lobby.court_grid
	check(lobby.tracks.size()==2 and lobby.track_group.get_global_rect().end.y<=lobby.court_header.global_position.y,"tracks above court")
	check(grid.columns==2 and grid.get_child_count()==4 and lobby.nav.active.size()==7,"two by two")
	check(lobby.court_header.text=="SELECT COURT" and lobby.start.text.ends_with("    START TUTORIAL"),"tutorial captions")
	check(not lobby.side.is_visible_in_tree() and lobby.stage.actors.size()==1,"single athlete")
	for group: Control in lobby.match_groups:
		check(not group.is_visible_in_tree(),"hidden "+str(group.get_path()))
	var bounds := lobby.frame.get_global_rect()
	print("Tutorial panel ",bounds)
	check(absf(bounds.get_center().y-lobby.size.y*.5)<4 and bounds.size.y<lobby.size.y*.66,"compact centered panel")
	check(bounds.end.y-lobby.start.get_global_rect().end.y<=20 and bounds.encloses(lobby.start.get_global_rect()),"start fits")
	var first := grid.get_child(0) as Button
	var right := grid.get_child(1) as Button
	var lower := grid.get_child(2) as Button
	check(right.position.x>first.size.x and lower.position.y>first.size.y and lower.position.x==first.position.x,"grid spacing")
	check(lobby.start.global_position.y>grid.get_global_rect().end.y,"start below court grid")
	for button: Button in grid.get_children():
		check(button.is_visible_in_tree() and button.size==first.size and bounds.encloses(button.get_global_rect()),"equal visible courts")

func run() -> void:
	var app := preload("res://scenes/Main.tscn").instantiate() as App
	app.settings.path = "user://test_c3_ui.cfg"
	root.add_child(app)
	root.mode = Window.MODE_WINDOWED
	if not app.title_active:
		app.title()
	while not app.waiting.is_empty():
		await process_frame
	for screen: String in ["title","home","lobby","tutorial","settings"]:
		match screen:
			"home": app.menu()
			"lobby": app.select_mode(0)
			"tutorial":
				app.settings.values.court = 1
				app.select_mode(3)
				await opened(app,"MatchLobby")
				check(app.panel.items[3].has_focus(),"opens on Club Court")
			"settings": app.preferences()
		var panel := app.panel
		var views := panel.find_children("*","SubViewport",true,false)
		check(views.size()==(0 if screen=="settings" else 1),screen)
		for view: SubViewport in views:
			check(view.own_world_3d and (panel is App.Lobby or view.transparent_bg) and view.get_camera_3d()!=null,screen+" camera")
			for kind: String in ["WorldEnvironment","DirectionalLight3D","MeshInstance3D"]:
				check(not view.find_children("*",kind,true,false).is_empty(),kind)
			if screen!="title":
				check(not view.find_children("*","BoneAttachment3D",true,false).is_empty(),"racket")
		for width: int in [1920,2560,3840]:
			var requested := Vector2i(width,width*9/16)
			# Windows can deliver a delayed size change after switching fullscreen.
			for attempt: int in 5:
				root.size = requested
				for frame: int in 8:
					await process_frame
				await create_timer(.3).timeout
				if root.size == requested:
					break
			check(root.size==requested,"resolution "+str(requested))
			print(screen," ",root.size," ",panel.size," ",panel.list.size," ",panel.scroll.size)
			check(not panel.scroll.get_v_scroll_bar().visible,screen+" scroll")
			check(panel.background.size==panel.size,screen+" bleed")
			if screen=="tutorial":
				tutorial_layout(panel as App.Lobby)
			for item: Control in panel.items:
				check((screen=="lobby" and item==panel.items[0]) or panel.scroll.get_global_rect().grow(1).encloses(item.get_global_rect()),str(item.get_path()))
				check(item.get_parent().get_global_rect().grow(1).encloses(item.get_global_rect()),"parent "+str(item.get_path()))
				item.grab_focus()
				check(item.has_focus() and item.find_next_valid_focus()!=null and item.find_prev_valid_focus()!=null,"focus")
			var reachable: Array[Control] = [panel.items[0]]
			var cursor := 0
			while cursor < reachable.size():
				var source := reachable[cursor]
				cursor += 1
				for direction: Side in [SIDE_TOP,SIDE_BOTTOM,SIDE_LEFT,SIDE_RIGHT]:
					if source is HSlider and direction in [SIDE_LEFT,SIDE_RIGHT]:
						continue
					var neighbor := source.find_valid_focus_neighbor(direction)
					if neighbor in panel.items and neighbor not in reachable:
						reachable.append(neighbor)
			check(reachable.size()==panel.items.size(),screen+" directional focus "+str(reachable.size()))
			panel.items[0].grab_focus()
			if DisplayServer.get_name()!="headless":
				await RenderingServer.frame_post_draw
				var picture := root.get_texture().get_image()
				picture.resize(640,360)
				picture.save_png("user://"+screen+str(width)+".png")
				print(OS.get_user_data_dir())

	await navigation(app)
	check(SettingsManager.new().values.difficulty==1,"default Morgan")
	app.settings.values.merge({"court":0,"bestOf":5,"difficulty":1,"aimMode":0,"power":.5,"legs":.5,"female":false},true)
	app.select_mode(0)
	await opened(app,"MatchLobby")
	var lobby := app.panel as App.Lobby
	var captions: Array[String] = []
	for l: Label in lobby.find_children("*","Label",true,false):
		captions.append(l.text)
	check("YOUR STATS" in captions and not "HUMAN PLAYER STATS" in captions,"stats heading")
	var slider := lobby.items[5] as HSlider
	slider.grab_focus()
	Input.action_press("ui_right")
	app._input(pad(JOY_BUTTON_DPAD_RIGHT))
	lobby.nav.repeat_slider(.32)
	Input.action_release("ui_right")
	lobby.nav.repeat_slider(.1)
	check(is_equal_approx(slider.value,.52) and slider.has_focus(),"held slider and release")
	slider.value = .5
	lobby.side.grab_focus()
	action(app,"ui_right")
	check(app.seats[0]==-3 and lobby.side.has_focus(),"swap sides")
	action(app,"ui_left")
	app._input(pad(JOY_BUTTON_LEFT_SHOULDER))
	check((lobby.stage.actors[0].get_node("Rig") as CharacterRig).girl,"live bumper rig")
	for key: String in ["court","bestOf","difficulty","aimMode","power","legs"]:
		action(app,"ui_down")
		var owner := root.gui_get_focus_owner()
		var old: Variant = app.settings.values[key]
		check(owner.name==key,"entered "+key)
		action(app,"ui_right")
		check(app.settings.values[key]!=old and owner.has_focus(),"adjust "+key)
		action(app,"ui_left")
		check(is_equal_approx(app.settings.values[key],old) and owner.has_focus(),"reverse "+key)
		action(app,"ui_right")
		if owner is HSlider:
			var readout := owner.get_parent().get_child(-1).get_child(-1) as Label
			check(readout.text==("110.3 km/h drives" if key=="power" else "5.22 m/s sprint"),"readout "+key)
	check(lobby.aim.text.contains("Precision") and lobby.plates[1].text.contains("CASEY"),"aim and tier captions")
	check(lobby.stage.court==1 and lobby.stage.find_children("*","WorldEnvironment",true,false).size()==1,"live court")
	app.settings.values.performanceStats = true
	app.settings.values.courtIntro = false
	action(app,"ui_down")
	action(app,"ui_accept")
	check(app.manager.cpu[1].level==2,"Casey spawned")
	check(app.world.court==1 and app.manager.rules.best_of==3,"match format")
	var human := app.manager.players[0]
	check(human.controls.precision and (human.get_node("CharacterRig") as CharacterRig).girl,"aim and rig passed")
	check(is_equal_approx(human.drive_speed,30.65) and is_equal_approx(human.speed,5.224),"stats passed")
	check(not is_instance_valid(lobby.stage),"stage removed on start")
	for width: int in [1920,2560,3840]:
		root.size = Vector2i(width,width*9/16)
		for frame: int in 8:
			await process_frame
		var hud := app.hud
		check(hud.fps.visible and hud.fps.text.ends_with("FPS"),"performance counter")
		check(hud.get_global_rect().encloses(hud.fps.get_global_rect()) and not hud.fps.get_global_rect().intersects(hud.sides[0].get_global_rect()),"FPS clear of scores")
		check(is_equal_approx(hud.board.get_rect().get_center().x,hud.size.x*.5),"centered rally")
		for label: Node in hud.find_children("*","Label",true,false):
			check(not (label as Label).text.contains("BALL HEAT"),"no heat HUD")
	app.play()
	check(app.manager.cpu[1].level==2,"rematch retains Casey")
	app.pause_menu()
	await opened(app,"PauseMenu")
	app.panel.items[2].grab_focus()
	(app.panel.items[2] as Button).disabled = true
	await process_frame
	await process_frame
	assert_focus(app,"disabled recording")
	app.panel.items[3].grab_focus()
	app.preferences()
	await opened(app,"SettingsMenu")
	cancel(app)
	await opened(app,"PauseMenu")
	check(app.panel.items[3].has_focus(),"restore pause Settings")
	cancel(app)
	check(app.panel==null and not paused and Engine.time_scale==1.0,"cancel resumes at full speed")
	app.manager.change(MatchManager.State.MATCH_OVER)
	app.results(0)
	await opened(app,"PostMatchScreen")
	app.guard = 0
	cancel(app)
	await opened(app,"MatchLobby")
	app.select_mode(2)
	check(not (app.panel as App.Lobby).ai_group.visible,"solo has no AI")
	app.process_mode = Node.PROCESS_MODE_DISABLED
	app.soundtrack.stop()
	app.sound.set_process(false)
	for audio: Node in app.sound.get_children():
		if audio is AudioStreamPlayer:
			audio.stop()
	await create_timer(.35,true,false,true).timeout
	app.free()
	await create_timer(.35,true,false,true).timeout
	print("Stage 4.5B failures ",failures)
	quit(int(failures>0))




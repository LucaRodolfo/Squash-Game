extends SceneTree
## Local presets and trained opponents share one picker. No training or live settings.
const App = preload("res://scripts/Main.gd")
var failures := 0

func _initialize() -> void:
	run.call_deferred()

func check(valid: bool, label: String) -> void:
	if not valid:
		failures += 1
		printerr("FAIL ",label)

func action(app: App, key: String) -> void:
	var event := InputEventAction.new()
	event.action = key
	event.pressed = true
	app._input(event)

func run() -> void:
	var app := (load("res://scenes/Main.tscn") as PackedScene).instantiate() as App
	root.add_child(app)
	app.settings.path = "user://test-opponent-%d.cfg"%OS.get_process_id()
	while not app.waiting.is_empty():
		await process_frame
	app.settings.values.courtIntro = false
	app.settings.values.replay = false
	app.settings.values.celebrations = false
	app.settings.values.difficulty = 1
	app.menu()
	(app.panel.items[0] as Button).pressed.emit()
	await process_frame
	var lobby := app.panel as App.Lobby
	var field := CPURosterRegistry.new().get_cpus_by_seed()
	var button := lobby.opponent
	check(button.item_count==18 and button.selected==1,"15 CPUs and 3 presets")
	button.grab_focus()
	action(app,"ui_accept")
	await process_frame
	check(button.get_popup().visible,"open dropdown")
	button.get_popup().hide()
	await process_frame
	button.grab_focus()
	action(app,"ui_right")
	check(button.selected==2 and app.settings.values.difficulty==2,"classic difficulty")
	action(app,"ui_right")
	check(lobby.selected_cpu().id==field[0].id and app.settings.values.difficulty==2,"cycle to #1")
	for cpu: CPUProfile in field:
		var index := 2+cpu.seed
		button.select(index)
		button.item_selected.emit(index)
		var seat := app.seats.find(App.AI)
		var rig := lobby.stage.actors[seat].get_node("Rig") as CharacterRig
		check(lobby.selected_cpu().id==cpu.id and button.text.contains(cpu.name.to_upper()),"entry "+cpu.id)
		check(rig.girl==(cpu.rig=="girl") and rig.get_meta("kit")==cpu.id,"preview "+cpu.id)
		lobby.start.pressed.emit()
		var actor := app.manager.players[seat]
		var bot := app.manager.cpu[seat] as MLPolicyController
		check(bot!=null and bot.tactics.rank==cpu.seed and actor.get_meta("cpu_id")==cpu.id,"controller "+cpu.id)
		check(app.names[seat]==cpu.name and actor.get_meta("kit_color")==cpu.kit_color,"appearance "+cpu.id)
		if cpu.seed==1:
			app.swap()
			check(app.manager.players[1-seat].get_meta("cpu_id")==cpu.id,"swap sides")
			app.play()
			check(app.manager.players[1-seat].get_meta("cpu_id")==cpu.id,"rematch")
		app.lobby()
		await process_frame
		lobby = app.panel as App.Lobby
		button = lobby.opponent
		check(button.selected==index,"return to lobby "+cpu.id)
	for i: int in 3:
		lobby.cycle_mode()
		check(not lobby.ai_group.visible and not lobby.selected_cpu(),"non-AI mode")
	lobby.cycle_mode()
	check(lobby.ai_group.visible and lobby.selected_cpu().id==field[14].id,"return to 1 vs AI")
	button.grab_focus()
	action(app,"ui_right")
	check(button.selected==0 and not lobby.selected_cpu(),"wrap to Easy")
	lobby.start.pressed.emit()
	var ai := app.manager.cpu[app.seats.find(App.AI)]
	check(not ai is MLPolicyController and ai.level==0 and app.roster_cpu_id=="","classic match restored")
	app.menu()
	await create_timer(.35,true,false,true).timeout
	# Give the audio thread time to release the preview and menu streams.
	app.process_mode = Node.PROCESS_MODE_DISABLED
	app.soundtrack.stop()
	app.sound.set_process(false)
	for audio: Node in app.sound.get_children():
		if audio is AudioStreamPlayer:
			audio.stop()
	await create_timer(.4,true,false,true).timeout
	DirAccess.remove_absolute(ProjectSettings.globalize_path(app.settings.path))
	app.free()
	await create_timer(.4,true,false,true).timeout
	print("LOCAL_OPPONENTS ",field.size()," failures=",failures)
	quit(int(failures>0))


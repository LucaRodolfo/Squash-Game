extends SceneTree

const App = preload("res://scripts/Main.gd")
var failures := 0

func check(condition: bool,context: String) -> void:
	if not condition:
		failures += 1
		printerr("FAIL ",context)

func _initialize() -> void:
	run.call_deferred()

func run() -> void:
	var app := (load("res://scenes/Main.tscn") as PackedScene).instantiate() as App
	root.add_child(app)
	await process_frame
	check(not NetworkManager.instance.steam.available and app.panel.home,"offline home")
	app.select_mode(1)
	await process_frame
	app.play()
	await process_frame
	check(app.manager.cpu[0]==null and app.manager.cpu[1]==null,"two human seats")
	var p: SquashPlayer = app.manager.players[0]
	app.settings.values.comicLabels = true
	p.wall_pressure = .9
	p.contact_display.emit(.56,Vector3(3.14,.8,6),Vector3(0,0,-20))
	check(app.hud.burst.text=="FAIR!" and app.hud.burst.detail=="TOO CLOSE!","wall warning alongside grade")
	p.wall_pressure = 0
	p.volley_boost = .15
	p.contact_display.emit(.99,Vector3(0,.8,6),Vector3(0,0,-20))
	check(app.hud.burst.text=="PERFECT!" and app.hud.burst.detail=="VOLLEY","wall tag clears")
	p.plant_time = .13
	app.hud.project(app.manager,0,app.names)
	check(app.hud.cues[0].text=="PLANTED","plant feedback")
	var e := InputEventKey.new()
	e.keycode = KEY_F6
	e.pressed = true
	app._input(e)
	check(SquashPlayer.plant_ms()==200 and not p.planted,"F6 switches and resets")
	app.pause_menu()
	app.plant_button.pressed.emit()
	check(SquashPlayer.plant_ms()==0 and app.plant_button.text.contains("Off"),"pause changes timing")
	app.resume()
	check(not paused,"resume")
	app.menu()
	await process_frame
	app.process_mode = Node.PROCESS_MODE_DISABLED
	app.soundtrack.stop()
	app.soundtrack.stream = null
	app.sound.set_process(false)
	for voice: Node in app.sound.get_children():
		if voice is AudioStreamPlayer:
			voice.stop()
			voice.stream = null
	app.sound.fx = null
	app.sound.ui = null
	await create_timer(.45,true,false,true).timeout
	app.free()
	for i: int in 6:
		await process_frame
	print("Offline UI checks complete, failures ",failures)
	quit(1 if failures else 0)

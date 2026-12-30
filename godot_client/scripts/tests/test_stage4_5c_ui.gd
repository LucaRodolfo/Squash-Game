extends SceneTree

const App = preload("res://scripts/Main.gd")
var failed := false

func check(ok: bool, context: String) -> void:
	if not ok:
		failed = true
		push_error(context)

func _initialize() -> void:
	run.call_deferred()

func inspect(view: Control) -> void:
	var panel := view as PanelScreen
	for width: int in [1920,2560,3840]:
		var resolution := Vector2i(width,width*9/16)
		root.size = resolution
		await create_timer(.24,true,false,true).timeout
		for frame: int in 6:
			await process_frame
		check(root.size==resolution,str(resolution))
		var bounds := Rect2(Vector2.ZERO,view.size).grow(2)
		var nodes: Array[Node] = view.find_children("*","Control",true,false)
		nodes.append(view)
		for node: Control in nodes:
			if not panel:
				check(node.mouse_filter==Control.MOUSE_FILTER_IGNORE and node.focus_mode==Control.FOCUS_NONE,str(node.get_path()))
			elif node.is_visible_in_tree() and node!=view:
				check(bounds.encloses(node.get_global_rect()),str(node.get_path())+str(node.get_global_rect()))
		if panel:
			check(not panel.scroll.get_v_scroll_bar().visible and not panel.scroll.get_h_scroll_bar().visible,str(view.name)+" scroll "+str(panel.list.size))
			check(not panel.items.is_empty() and root.gui_get_focus_owner() in panel.items,str(view.name)+" focus")
			for item: Control in panel.items:
				if item is BaseButton and item.disabled:
					continue
				check(item.focus_mode==Control.FOCUS_ALL and panel.scroll.get_global_rect().grow(2).encloses(item.get_global_rect()),str(item.get_path()))
				item.grab_focus()
				check(item.has_focus(),str(item.get_path()))
	print(view.name," checked at all three resolutions")

func run() -> void:
	var app := preload("res://scenes/Main.tscn").instantiate() as App
	root.add_child(app)
	root.mode = Window.MODE_WINDOWED
	app.music.now_playing("Silk & Soda")
	await inspect(app.music)
	app.replay.show_replay("Replay",10)
	await inspect(app.replay)
	app.replay.hide_replay()
	app.online(false)
	var join := app.panel as App.Online
	await inspect(join)
	join.adapter.open("1234",false)
	check(not join.in_room,"invalid code")
	join.adapter.open("BCDF",false)
	check(NetworkManager.instance.state==NetworkManager.State.CONNECTING,"connect in progress")
	await inspect(join)
	app.online(true)
	var host := app.panel as App.Online
	host.adapter.toggle_ready()
	check(host.adapter.ready and not host.adapter.peer_ready and NetworkManager.instance.state==NetworkManager.State.HOSTING,"host waiting")
	await inspect(host)
	app.select_mode(0)
	app.play()
	var m := app.manager
	m.process_mode = Node.PROCESS_MODE_DISABLED
	app.hud.banner("ROLLING NICK")
	m.players[0].contact_display.emit(.98,m.ball.position,Vector3.FORWARD)
	check(app.hud.burst.text=="PERFECT!","contact popup")
	await inspect(app.hud)
	app.replay.show_replay("Replay",2)
	await process_frame
	await process_frame
	check(not app.hud.hint.visible and app.hud.board.visible,"replay filter")
	app.replay.hide_replay()
	m.rules.history.append(Vector2i(11,0))
	m.rules.games[0] = 1
	m.change(MatchManager.State.GAME_OVER)
	app.interval_update()
	await inspect(app.panel)
	(app.panel as App.Interval).next.pressed.emit()
	check(m.skips[0],"advance")
	m.change(MatchManager.State.MATCH_OVER)
	app.results(0)
	await inspect(app.panel)
	app.process_mode = Node.PROCESS_MODE_DISABLED
	app.soundtrack.stop()
	app.sound.set_process(false)
	for audio: Node in app.sound.get_children():
		if audio is AudioStreamPlayer:
			audio.stop()
	await create_timer(.35,true,false,true).timeout
	app.free()
	await create_timer(.35,true,false,true).timeout
	for id: String in ["4_match","4_5b_ui"]:
		var script := "res://scripts/tests/test_stage"+id+".gd"
		if ResourceLoader.exists(script):
			var log: Array = []
			var code := OS.execute(OS.get_executable_path(),["--headless","--quit","--quit-after","0","--path",ProjectSettings.globalize_path("res://"),"--script",script],log,true)
			var output := str(log[0]) if log.size() else ""
			print(output)
			check(code==0 and ("PASS" in output or "failures 0" in output) and not "ERROR" in output and not "WARNING" in output and not "Parse Error" in output,id)
	print("Stage 4.5C FAILED" if failed else "Stage 4.5C PASS")
	quit(1 if failed else 0)





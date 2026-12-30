extends SceneTree
const App = preload("res://scripts/Main.gd")
const State = MatchManager.State
const DT := 1.0/240
var failed: bool

func check(ok: bool,what: String) -> void:
	if not ok:
		failed = true
		printerr("FAIL ",what)

func _initialize() -> void:
	run.call_deferred()

func check_service_lanes(m: MatchManager) -> void:
	var ball := m.ball
	var server := m.server
	var solver := server.solver
	var original_heat := ball.heat
	solver.ball = ball
	for box: int in [-1,1]:
		m.rules.box = box
		m.setup()
		solver.origin = server.serve_contact()
		for heat: float in [0.0,.5,1.0]:
			ball.heat = heat
			for kind: int in [SquashPlayer.Shot.DRIVE,SquashPlayer.Shot.DROP,SquashPlayer.Shot.LOB]:
				for lane: float in [-.4,0.0,.5]:
					var v := solver.serve(box,kind==SquashPlayer.Shot.LOB,kind==SquashPlayer.Shot.DRIVE,lane)
					check(v.is_finite() and solver.good_service(v,box),"legal generated serve box %d heat %s shot %d lane %s"%[box,heat,kind,lane])
	ball.heat = original_heat

func tap_serve(m: MatchManager, target: Vector3 = Vector3.INF) -> void:
	var p := m.server
	p.controls.target = target
	p.controls.shot_type = PlayerInputChannel.Shot.DRIVE
	p.controls.swing_released = true
	m.service(p,DT)
	p.controls.swing_released = false
	check(m.serve_phase==SquashPlayer.ServePhase.SERVE_WINDUP and not m.ball.active,"queued quick tap")
	for tick: int in 300:
		m.service(p,DT)
		if m.ball.active:
			break
	check(m.ball.position.distance_to(p.serve_contact())<.001,"launch from actual contact")

func check_serve_accuracy(app: App) -> void:
	var m := app.manager
	var b := m.ball
	var impacts: Array[Vector3] = [Vector3.INF,Vector3.INF]
	var wall := func(pos: Vector3,_speed: float) -> void: impacts[0] = pos
	var floor_hit := func(pos: Vector3,_count: int,_speed: float) -> void: impacts[1] = pos
	b.hit_front_wall.connect(wall)
	b.bounced_floor.connect(floor_hit)
	var worst := Vector2.ZERO
	var cases := 0
	for ratio: float in [1.0,.25,0.0]:
		for heat: float in [0.0,.5,.9]:
			for box: int in [-1,1]:
				for rig: int in 2:
					for hold: int in [1,66,132]:
						for power: bool in [false,true]:
							var delta := check_serve_case(app,impacts,ratio,heat,box,rig,hold,power)
							worst = worst.max(delta)
							cases += 1
	b.hit_front_wall.disconnect(wall)
	b.bounced_floor.disconnect(floor_hit)
	print("Serve accuracy ",cases," cases, max wall and floor error (m) ",worst)

func check_serve_case(app: App,impacts: Array[Vector3],ratio: float,heat: float,
		box: int,rig: int,hold: int,power: bool) -> Vector2:
	var m := app.manager
	var b := m.ball
	var guides := app.world.guides
	m.rules.reset(rig,3)
	m.rules.box = box
	b.heat = heat
	m.setup()
	var p := m.server
	var c := p.controls
	p.stamina = p.bars*ratio
	c.swing_held = true
	c.shot_type = PlayerInputChannel.Shot.DRIVE
	c.aim_dir = Vector2(-.4 if hold==1 else .5,0)
	c.target = Vector3(0,2.285,.02) if power else Vector3.INF
	m.power = power
	for tick: int in hold:
		m.service(p,DT)
	guides._process(DT)
	var expected := m.serve_launch()
	var label := "stamina %s heat %s box %d rig %d hold %d power %s"%[ratio,heat,box,rig,hold,power]
	check(guides.samples[0]==expected.p and guides.ribbon.visible,label+" preview")
	c.swing_held = false
	c.swing_released = true
	m.service(p,DT)
	c.swing_released = false
	c.target = Vector3(2,.1,.02)
	c.aim_dir = Vector2.RIGHT
	c.shot_type = PlayerInputChannel.Shot.LOB
	for tick: int in 300:
		if b.active:
			break
		if m.toss>=0:
			b._flight.v = Vector3.DOWN*4
			b.angular_velocity = Vector3.UP
		m.service(p,DT)
	check(b.active and b.position.distance_to(expected.p)<.005 and b.velocity==expected.v
		and b.angular_velocity==Vector3.ZERO and b.heat==expected.heat,label+" launch")
	impacts.fill(Vector3.INF)
	for tick: int in 960:
		b._physics_process(DT)
		if b.bounce_count>0 or not m.live():
			break
	var delta := Vector2(impacts[0].distance_to(guides.serve_front),impacts[1].distance_to(guides.serve_landing))
	check(m.live() and m.landed and delta.is_finite() and delta.x<.02 and delta.y<.02,label+" impacts "+str(delta))
	return delta

func run() -> void:
	seed(1245)
	var ref := SquashReferee.new()
	check(ref.judge(true,0,0,2,false,true,true,false)=="STROKE  8.11.1","direct obstruction")
	check(ref.judge(true,1,0,0,false,true,true,false)=="NO LET  8.6.4","minimal interference")
	check(ref.judge(true,2,0,0,false,true,true,false)=="LET  8.6.6","clearing")
	ref.turned = true
	check(ref.judge(true,0,2,0,false,true,true,false)=="STROKE  8.13.1","turning")
	var r := ScoringRules.new()
	r.reset(0,3)
	r.award(0)
	check(r.box==-1 and not r.choice,"retained serve")
	r.award(1)
	check(r.box==1 and r.server==1 and r.choice,"handout")
	for i: int in 9:
		r.award(0)
		r.award(1)
	check(not r.game_ball(0),"deuce")
	check(not r.award(0) and r.game_ball(0),"advantage")
	check(r.award(0) and r.history[0]==Vector2i(12,10),"12-10")
	r.award(1)
	check(r.points[1]==10 and r.score_call()=="12–10","score locked through interval")
	r.next_game()
	for i: int in 10:
		r.award(0)
	check(r.match_ball(0) and r.award(0) and r.finished and r.games[0]==2,"best of three")
	r.reset(1,1,7)
	for i: int in 7:
		r.award(1)
	check(r.finished and r.history[0]==Vector2i(0,7),"custom game")
	var cfg := SettingsManager.new()
	cfg.path = "user://test_stage4_%d.cfg"%OS.get_process_id()
	cfg.values.volume = .45
	check(cfg.save()==OK,"save")
	cfg.values.volume = 0.0
	cfg.restore()
	check(is_equal_approx(cfg.values.volume,.45),"restore")
	DirAccess.remove_absolute(ProjectSettings.globalize_path(cfg.path))
	for id: String in ["MainMenu","MatchLobby","PauseMenu","PostMatchScreen","MatchHUD","SettingsMenu"]:
		var node := (load("res://scenes/ui/"+id+".tscn") as PackedScene).instantiate() as Control
		root.add_child(node)
		check(node.get_child_count()>0,id)
		node.free()
	var app := preload("res://scenes/Main.tscn").instantiate() as App
	app.settings.path = cfg.path
	root.add_child(app)
	app.title()
	for i: int in 300:
		app.update_title(.05)
		if app.waiting.is_empty():
			break
		OS.delay_msec(5)
	check(app.loaded.size()==3 and not app.load_bar.visible,"startup")
	app.menu()
	app.log_screen()
	app.feedback()
	var send := app.panel.items[-1] as Button
	send.pressed.emit()
	check(not send.disabled and (app.panel.list.get_child(-2) as Label).text.contains("required"),"empty feedback blocked")
	app.select_mode(1)
	app.seats = [-2,-1]
	var sides := SideSelect.new()
	sides.act(-2,"left")
	sides.act(-1,"left")
	check(sides.seats==[-2,-4],"occupied seat protected")
	sides.act(-1,"right")
	sides.act(-2,"ready")
	sides.sync(PackedInt32Array([2,4]))
	check(sides.seats==[2,4] and not sides.ready.has(true),"two pad override")
	sides.sync(PackedInt32Array([2]))
	check(sides.seats==[2,-4],"disconnect")
	app.lobby()
	var lobby := app.panel as App.Lobby
	check(lobby.stage.find_children("*","WorldEnvironment",true,false).size()==1,"one preview environment")
	lobby.begin(0)
	check(not app.manager,"local needs both")
	app.girls.assign([false,true])
	app.settings.values.prediction = true
	app.settings.values.courtIntro = false
	lobby.begin(1)
	check(not is_instance_valid(lobby.stage),"preview removed synchronously")
	check(app.world.find_children("*","WorldEnvironment",true,false).size()==1,"one live environment")
	check_serve_accuracy(app)
	check(Engine.time_scale==1.0 and not app.manager.tutorial,"local full speed")
	check(app.manager.cpu==[null,null],"two local players")
	app.lobby()
	app.select_mode(0)
	app.seats = [-2,-3]
	app.play()
	var m := app.manager
	var b := m.ball
	var ai := m.cpu[1]
	check(b.heat==0,"cold match")
	b.heat = .8
	ai.rng.seed = 42
	m.rules.reset(0,3)
	m.setup()
	m.change(State.SERVE_LIVE)
	b.hit_tin.emit(Vector3.ZERO)
	check(m.rules.points==[0,1],"tin")
	check(not m.tutorial and m.rules.choice and m.rules.server==1,"hand-out outside lessons")
	m._physics_process(1.91)
	check(m.state==State.SERVE_SETUP and m.last==1,"reset")
	check(b.heat==.8,"point carries heat")
	m.change(State.RALLY)
	b.went_out.emit(Vector3.ZERO,"left")
	check(m.rules.points==[1,1],"out")
	m.setup()
	m.change(State.SERVE_LIVE)
	b.hit_front_wall.emit(Vector3(0,2,0),10)
	b.bounced_floor.emit(Vector3(-2,0,7),1,5)
	b.double_bounced.emit(Vector3.ZERO)
	check(m.rules.points==[2,1],"legal winner")
	m.setup()
	m.change(State.SERVE_LIVE)
	b.hit_front_wall.emit(Vector3(0,1.8,0),10)
	check(m.rules.points==[2,2],"service line")
	m.rules.reset(0,3)
	m.setup()
	check_service_lanes(m)
	check(m.legal_foot(m.players[0]),"default foot")
	m.players[0].position.z = 5.4
	check(not m.legal_foot(m.players[0]),"foot fault")
	tap_serve(m)
	check(m.rules.points==[0,1] and m.state==State.POINT_OVER,"foot fault award")
	for wall_point: Vector3 in [Vector3(0,1.83,.02),Vector3(3.176,2.2,.02)]:
		m.rules.reset(0,3)
		m.setup()
		m.change(State.SERVE_LIVE)
		b.hit_front_wall.emit(wall_point,10)
		check(m.rules.points==[0,1],"serve wall boundary")
	for landing: Vector3 in [Vector3(-.025,.02,7),Vector3(-2,.02,5.49),Vector3(1,.02,7)]:
		m.rules.reset(0,3)
		m.setup()
		m.change(State.SERVE_LIVE)
		b.hit_front_wall.emit(Vector3(0,2.2,.02),10)
		b.bounced_floor.emit(landing,1,8)
		check(m.rules.points==[0,1],"serve quarter boundary")
	m.rules.reset(0,3)
	m.setup()
	m.switch_box()
	m.change(State.RALLY)
	m.finish(-1,"LET")
	m._physics_process(1.91)
	check(m.rules.box==-1 and m.rules.server==0 and m.rules.points==[0,0],"let repeats box")
	m.change(State.RALLY)
	m.finish(0,"WINNER")
	check(m.players[0].state!=SquashPlayer.State.CELEBRATE,"Stage 5C celebration preserves player physics")
	m._physics_process(1.91)
	check(m.players[0].state==SquashPlayer.State.IDLE and m.players[0].swing<0,"celebration cleared")
	m.rules.reset(0,3)
	m.setup()
	var p := m.players[1]
	p.position = Vector3(-1.2,0,5.9)
	var origin := p.position
	b.launch(Vector3(.72,1.65,.1),Vector3(0,1.7,-15))
	m.change(State.RALLY)
	m.strike(0,0,15,false)
	m.serve = false
	for k: int in 600:
		b._physics_process(DT)
		m._physics_process(DT)
		check(absf(p.position.x)<=2.91 and p.position.z>=.39 and p.position.z<=9.46 and p.stamina>=0 and p.stamina<=p.bars,"AI bounds")
		if m.last==1 or not m.live():
			break
	check(ai.predictions>0 and origin.distance_to(p.position)>.1,"prediction and movement")
	check(m.last==1 and b.velocity.z<0 and m.hits==2,"legal AI strike")
	m.rules.reset(1,3)
	m.setup()
	const Phase = SquashPlayer.ServePhase
	var phases: Array[int] = []
	var windup := 0.0
	var flight := 0.0
	for k: int in 1100:
		b._physics_process(DT)
		m._physics_process(DT)
		if phases.is_empty() or phases.back()!=m.serve_phase:
			phases.append(m.serve_phase)
		if m.serve_phase==Phase.SERVE_WINDUP:
			windup += DT
			check(not b.active and b.position.distance_to(p.serve_socket.global_position)<.05,"CPU held ball")
		if m.serve_phase==Phase.SERVE_TOSS:
			flight += DT
			check(not b.active and b.held_socket==null and b.position.is_finite(),"CPU detached")
			if flight==DT:
				check(b.release_point.is_equal_approx(b.position),"no release snap")
		if m.serve_phase==Phase.SERVE_STRIKE and p.serve_progress==0:
			check(b.active and b.position.is_equal_approx(b.contact_point) and b.velocity.is_finite(),"clean contact")
		if b.bounce_count>0 or m.state==State.POINT_OVER:
			break
	check(phases==[Phase.SERVE_READY,Phase.SERVE_WINDUP,Phase.SERVE_TOSS,Phase.SERVE_STRIKE,Phase.SERVE_RECOVERY,Phase.NONE],"ordered AI serve "+str(phases))
	check(windup>=ai.ai_serve_windup_min and windup<=ai.ai_serve_windup_max+DT and absf(flight-b.serve_toss_duration)<=DT,"readable AI preparation")
	print("CPU windup ",windup," toss ",flight," box ",m.rules.box," shot ",m.delivery," at ",b.contact_point," landed ",b.position," front ",m.front," bounces ",b.bounce_count," state ",m.state)
	check(m.front and m.live() and b.bounce_count==1,"CPU legal serve")
	app.pause_menu()
	check(paused and m.state==State.PAUSED,"pause")
	app.preferences()
	app.back()
	app.resume()
	check(not paused and m.live() and Engine.time_scale==1.0,"AI resume at full speed")
	m.rules.reset(0,3)
	m.rules.points = [10,0]
	m.change(State.RALLY)
	m.finish(0,"WINNER")
	var end_heat := b.heat
	m._physics_process(2)
	m.skips.fill(true)
	m._physics_process(DT)
	check(end_heat>0 and is_equal_approx(b.heat,end_heat*.33),"Game 2 cooldown")
	app.results(1)
	app.swap()
	check(app.manager.cpu[0]!=null and app.manager.ball.heat==0,"cold swapped rematch")
	app.lobby()
	app.select_mode(3)
	app.seats = [-2,-3]
	lobby = app.panel as App.Lobby
	var chosen := (lobby.stage.court+1)%4
	(lobby.court_grid.get_child(chosen) as Button).grab_focus()
	check(lobby.stage.court==chosen,"tutorial preview follows focus")
	lobby.start.grab_focus()
	var accept := InputEventAction.new()
	accept.action = "ui_accept"
	accept.pressed = true
	app._input(accept)
	check(not is_instance_valid(lobby.stage) and app.world.court==chosen,"tutorial launches on selected court")
	m = app.manager
	var t := m.tutorial
	check(t.MODULES.size()==5 and not m.ball.visible and m.solo,"tutorial setup")
	m.finish(0,"WINNER")
	check(m.live() and m.rallies==0 and t.delay>0,"tutorial retries without scoring")
	app.lobby()
	app.select_mode(2)
	app.play()
	m = app.manager
	check(m.solo and not m.players[1].visible and not m.tutorial and Engine.time_scale==1.0,"solo after tutorial")
	var heat := m.ball.heat
	tap_serve(m,Vector3(0,2.285,.02))
	check(is_equal_approx(m.ball.heat,heat+m.ball.heat_gain_good),"graded serve")
	for tick: int in 480:
		m.ball._physics_process(DT)
		if m.ball.bounce_count>0 or not m.live():
			break
	check(m.live() and m.front and m.ball.bounce_count==1,"human centre serve")
	for node: Control in app.hud.get_children():
		check(node.focus_mode==Control.FOCUS_NONE and node.mouse_filter==Control.MOUSE_FILTER_IGNORE,"inert HUD")
	app.mode = 0
	app.seats = [-3,-3]
	app.settings.values.bestOf = 1
	app.play()
	m = app.manager
	m.rules.reset(0,1)
	for i: int in 2:
		m.cpu[i].rng.seed = 301+i
		m.cpu[i].level = i*2
		m.players[i].speed = m.cpu[i].speeds[i*2]
		m.players[i].sigma = m.cpu[i].errors[i*2]
	m.setup()
	for step: int in 150000:
		m.ball._physics_process(DT)
		m._physics_process(DT)
		if m.state==State.MATCH_OVER:
			break
	print("Seeded match ",m.rules.history," rallies ",m.rallies," longest ",m.longest)
	check(not m.tutorial and m.rules.target==11,"regular PAR after lessons")
	check(m.rules.finished and m.longest>1 and m.state==State.MATCH_OVER,"complete CPU match")
	# Keep the dummy audio mixer running while retiring queued playback resources.
	paused = false
	Engine.time_scale = 1.0
	app.set_process(false)
	app.set_physics_process(false)
	if is_instance_valid(app.world):
		app.world.process_mode = Node.PROCESS_MODE_DISABLED
	app.sound.set_process(false)
	app.soundtrack.stream_paused = false
	app.soundtrack.stop()
	app.soundtrack.stream = null
	for audio: Node in app.sound.get_children():
		if audio is AudioStreamPlayer:
			audio.stream_paused = false
			audio.stop()
			audio.stream = null
	app.sound.fx = null
	app.sound.ui = null
	await create_timer(1.0,true,false,true).timeout
	app.free()
	await create_timer(.35,true,false,true).timeout
	print("Stage 4 FAILED" if failed else "Stage 4 PASS")
	quit(1 if failed else 0)




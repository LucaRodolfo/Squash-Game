extends SceneTree

const App = preload("res://scripts/Main.gd")
const T = TutorialDirector.Task
const Shot = PlayerInputChannel.Shot
const Phase = SquashPlayer.ServePhase
const DT := 1.0/240
var failed: bool
var phases: Array[int] = []
var coach: App.Coach

func _initialize() -> void:
	run.call_deferred()

func check(ok: bool,what: String) -> void:
	if not ok:
		printerr("FAIL ",what)
		failed = true

func step(m: MatchManager) -> void:
	var dt := DT*Engine.time_scale
	m.ball._physics_process(dt)
	m._physics_process(dt)

func hit_feed(t: TutorialDirector,kind: int,early: bool = false) -> void:
	var m := t.game
	var p := m.players[0]
	var c := p.controls
	c.bind(PlayerInputChannel.Channel.NONE)
	coach.render()
	var before := t.progress
	var swung := false
	var contact_scale := 1.0
	var active_task := t.task
	for tick: int in 2400:
		c.swing_released = false
		if not swung and m.ball.active and m.ball.position.z>p.position.z-(1.36 if early else .69):
			c.shot_type = kind
			c.swing_released = true
			swung = true
			contact_scale = Engine.time_scale
		step(m)
		if t.delay>0:
			break
	check(t.progress==before+1,"live shot %d grade %.3f %s"%[kind,t.stroke.quality if t.stroke else -1.0,t.feedback])
	check(contact_scale<.50,"approach slowdown")
	check(Engine.time_scale==1.0,"feedback at full speed")
	var record := t.stroke
	check(record!=null and record.player==0 and record.shot_type==kind and record.speed>0 and record.landing.is_finite(),"recorded legal shot")
	if record:
		if active_task==T.BOAST:
			check(record.walls.slice(0,2)==[&"side",&"front"],"side before front")
		if active_task==T.PERFECT:
			check(record.stamina_ratio<.5 and record.quality>=.96,"low stamina Perfect")
		if active_task==T.HEAT:
			check(record.heat_delta>0,"heat gain")
	t.tick(m,2)
	coach.render()

func pacing(t: TutorialDirector) -> void:
	for module_index: int in t.MODULES.size():
		t.index = module_index
		for i: int in t.tasks.size():
			t.progress = i
			t.reset_feed()
			t.tick(t.game,DT)
			var slow := t.task not in [T.RUN,T.SHUFFLE,T.EFFORT,T.CORNER,T.REST,T.BOX]
			check(Engine.time_scale<1.0 if slow else Engine.time_scale==1.0,"pace "+str(t.task))
	# A back wall is indirect but cannot count as the side of a boast.
	t.index = 2
	t.progress = 3
	t.reset_feed()
	var m := t.game
	var p := m.players[0]
	p.tutorial_strike.emit(0,Shot.BOAST,.99,.8,20,.12,false)
	p.ball_struck.emit(0,Shot.BOAST,20,true)
	m.ball.hit_back_wall.emit(Vector3(0,1,9.73),10)
	m.ball.hit_front_wall.emit(Vector3(0,1,.02),10)
	m.ball.bounced_floor.emit(Vector3(0,.02,3),1,4)
	coach.render()
	check(t.progress==3 and not t.passed and coach.tip.text.contains("side wall"),"wrong wall hint")
	t.tick(m,2)
	check(not t.stroke and t.progress==3 and not m.ball.active,"clean re-feed")
	t.index = 0
	t.progress = 0
	t.reset_feed()

func drills(app: App) -> void:
	var m := app.manager
	coach = app.coach
	phases.clear()
	var t := m.tutorial
	pacing(t)
	var p := m.players[0]
	var c := p.controls
	p.sigma = 0
	c.bind(PlayerInputChannel.Channel.NONE)
	c.move_dir = Vector2.LEFT
	c.sprint_held = true
	for i: int in 120:
		step(m)
	check(t.progress==1,"run")
	t.tick(m,2)
	coach.render()
	c.move_dir = Vector2.RIGHT
	c.shuffle = true
	for i: int in 15:
		step(m)
	check(t.progress==2,"shuffle")
	t.tick(m,2)
	coach.render()
	c.move_dir = Vector2.RIGHT
	c.shuffle = false
	c.extra_effort_triggered = true
	step(m)
	step(m)
	check(t.progress==3,"effort")
	t.tick(m,2)
	coach.render()
	for i: int in 1300:
		step(m)
		if t.delay>0:
			break
	check(not t.passed and t.delay>0 and m.rallies==0,"miss and retry")
	t.tick(m,2)
	coach.render()
	t.feed()
	c.lunge_triggered = true
	step(m)
	step(m)
	check(t.progress==4,"lunge")
	t.tick(m,2)
	coach.render()
	t.feed()
	c.move_dir = Vector2.RIGHT
	c.dive_triggered = true
	step(m)
	step(m)
	check(t.progress==5,"dive")
	t.tick(m,2)
	coach.render()
	c.sprint_held = true
	c.move_dir = Vector2.ONE.normalized()
	for i: int in 300:
		step(m)
		if t.delay>0:
			break
	check(t.progress==1 and t.zone.visible,"corner")
	t.tick(m,2)
	coach.render()
	c.move_dir = Vector2.ZERO
	p.position = Vector3(0,0,5.49)
	for i: int in 500:
		step(m)
		if t.delay>0:
			break
	check(t.progress==2 and p.stamina==p.bars,"T recovery")
	t.tick(m,2)
	coach.render()
	hit_feed(t,Shot.DRIVE,true)
	hit_feed(t,Shot.DRIVE)
	check(t.index==2,"shot module")
	c.precision = true
	app.coach.render()
	check(app.coach.heading.text.contains("PRECISION"),"precision prompt")
	c.precision = false
	for kind: int in [Shot.DRIVE,Shot.DROP,Shot.LOB,Shot.BOAST]:
		hit_feed(t,kind)
	check(t.index==3,"serve module")
	m.switch_box()
	step(m)
	t.tick(m,2)
	coach.render()
	c.swing_held = true
	c.target = Vector3(0,2.285,.02)
	for i: int in 100:
		t.tick(m,DT)
		m.service(p,DT)
	check(t.task==T.SERVE,"windup preview")
	c.shot_type = Shot.DRIVE
	var preview := m.serve_launch()
	for i: int in 960:
		m.ball._step(preview,DT,false)
		if preview.bounces>0 or preview.ended:
			break
	c.swing_held = false
	c.swing_released = true
	c.shot_type = Shot.DRIVE
	m.service(p,DT)
	c.swing_released = false
	for i: int in 1500:
		step(m)
		if t.delay>0:
			break
	check(t.stroke and t.stroke.serving and t.stroke.landing.is_finite(),"serve record")
	if t.stroke:
		check(t.stroke.landing.distance_to(preview.first_bounce)<.001,"slow-motion serve prediction")
	check(t.passed and t.progress==3,"legal serve "+t.feedback)
	m.serve_phase_changed.connect(func(phase: int) -> void: phases.append(phase))
	t.tick(m,2)
	coach.render()
	check(p.on_t() and m.players[1].visible,"receiver on T")
	for i: int in 2500:
		step(m)
		if m.front:
			break
	check(phases.has(Phase.SERVE_WINDUP) and phases.has(Phase.SERVE_TOSS) and phases.has(Phase.SERVE_STRIKE) and m.front,"AI telegraph")
	# Place the receiver within reach of the actual incoming serve.
	for i: int in 950:
		if m.ball.position.z>4 and m.ball.position.y<1.65:
			break
		step(m)
	p.position = Vector3(m.ball.position.x-.7*signf(m.ball.position.x),0,m.ball.position.z+.25)
	p.swing = .065
	p.struck = false
	p.kind = Shot.DRIVE
	p.eligible = true
	p.contact()
	for i: int in 500:
		step(m)
		if t.delay>0:
			break
	check(t.stroke and not t.stroke.serving and t.stroke.front.is_finite(),"return record")
	check(t.passed,"return "+t.feedback)
	t.tick(m,2)
	coach.render()
	check(t.index==4 and m.ball.heat==0,"cold heat drill")
	hit_feed(t,Shot.DRIVE)
	t.feed()
	c.swing_released = true
	step(m)
	c.swing_released = false
	for i: int in 220:
		step(m)
	coach.render()
	check(t.delay>0 and not t.passed and coach.tip.text.contains("Good"),"swing miss hint")
	t.tick(m,2)
	check(t.progress==1 and m.ball.heat>0,"heat stays latched after miss")
	t.retry()
	check(t.progress==1 and not t.stroke,"retry preserves completed checks")
	for i: int in 2:
		var heat := m.ball.heat
		hit_feed(t,Shot.DRIVE)
		check(m.ball.heat>heat,"growing flame")

const Cue = RulesTutorial.Cue

func press_space(app: App) -> void:
	var space := InputEventKey.new()
	space.keycode = KEY_SPACE
	space.pressed = true
	app._input(space)

func run_rules(app: App) -> void:
	var m := app.manager
	var t := m.tutorial as RulesTutorial
	var p := m.players[0]
	var c := p.controls
	p.sigma = 0
	m.cpu[1].rng.seed = 22
	check(t.index==0 and t.cue==Cue.TIN,"rules entry")
	check(app.find_children("*","WorldEnvironment",true,false).size()==1,"one rules environment")
	for id: CourtHighlightOverlay.Mark in t.overlay.groups:
		for surface: MeshInstance3D in t.overlay.groups[id].get_children():
			var pos := surface.position
			check(is_equal_approx(pos.y,.02) or is_equal_approx(absf(pos.x),3.18) or is_equal_approx(pos.z,.02) or is_equal_approx(pos.z,9.73),"surface offset")
			check(surface.mesh.surface_get_material(0).render_priority<30,"below Pass B markers")
			check(surface.material_override==null and surface.mesh.surface_get_material(0) is StandardMaterial3D,"native material")
	var expected := {Cue.TIN:"TIN",Cue.OUT:"OUT",Cue.SIDE:"OUT",Cue.BACK:"OUT",Cue.LOW:"FAULT",Cue.SHORT:"FAULT",Cue.WRONG:"FAULT",Cue.TWO:"WINNER",Cue.DOWN:"DOWN",Cue.NICK:"ROLLING NICK",Cue.CLEAR:"PLAY ON",Cue.BODY:"BODY  9.1.2",Cue.LET:"LET  9.2.1",Cue.STROKE:"STROKE"}
	for module: int in t.SEQUENCE.size():
		for id: int in t.SEQUENCE[module]:
			check(t.cue==id and t.index==module,"ordered rules cue")
			var before := t.progress
			t.tick(m,60)
			app.coach.render()
			check(t.waiting and t.progress==before and not t.launched and not m.ball.active,"wait for input "+str(id))
			check(app.coach.advance_hint.visible,"advance prompt")
			var echo := InputEventKey.new()
			echo.keycode = KEY_SPACE
			echo.pressed = true
			echo.echo = true
			app._input(echo)
			check(t.reading and t.cue==id,"ignore held Space")
			if id==Cue.GAME:
				check(m.rules.points==[12,10] and m.rules.games==[1,0],"deuce")
			if id==Cue.SWITCH:
				check(m.rules.box==-1 and not m.rules.choice and m.rules.server==0,"now in left box")
			var info := t.info_only
			if id==Cue.TIN:
				var confirm := InputEventJoypadButton.new()
				confirm.button_index = JOY_BUTTON_A
				confirm.pressed = true
				confirm.device = 0
				app._input(confirm)
			else:
				press_space(app)
			if info:
				check(t.cue!=id and t.reading,"one press per score or box card")
				continue
			check(not t.waiting and c.lunge_held and not c.lunge_triggered,"start without lunge")
			c.bind(PlayerInputChannel.Channel.NONE)
			var swung := false
			for frame: int in 8000:
				if id==Cue.PLAY and t.reading:
					t.tick(m,60)
					check(m.state==MatchManager.State.POINT_OVER,"hold first rally result")
					press_space(app)
					c.bind(PlayerInputChannel.Channel.NONE)
				c.swing_released = false
				if id in [Cue.HIT,Cue.RETURN] and m.ball.active and not swung and m.ball.position.z>p.position.z-.69:
					c.shot_type = Shot.DRIVE
					c.swing_released = true
					swung = true
				if id in [Cue.SERVE,Cue.PLAY] and m.state==MatchManager.State.SERVE_SETUP and m.rules.server==0 and not m.release_queued:
					c.target = Vector3(0,2.285,.02)
					c.shot_type = Shot.DRIVE
					c.swing_released = true
				if id==Cue.STROKE:
					var appeal := InputEventJoypadButton.new()
					appeal.button_index = JOY_BUTTON_Y
					appeal.pressed = true
					appeal.device = 0
					app.guard = 0
					app._input(appeal)
				step(m)
				if t.delay>0:
					break
			check(t.passed and t.feedback.begins_with(expected.get(id,"")),"cue %d %s at %s"%[id,t.feedback,m.ball.position])
			if id in [Cue.SHORT,Cue.WRONG]:
				var landing := m.ball._flight.first_bounce
				check(landing.is_finite() and (landing.z<=5.49 if id==Cue.SHORT else landing.z>5.49 and landing.x>0),"serve landing "+str(landing))
			if id==Cue.BODY:
				check(m.rules.points==[1,0],"direct chest point")
			if id==Cue.LET:
				check(m.rules.points==[0,0] and not m.rules.choice,"let repeats")
			if id==Cue.STROKE:
				check(m.rules.points==[1,0],"stroke to receiver")
			if id==Cue.PLAY:
				check(t.points_played==2 and m.cpu[1].predictions>0,"two points against Easy")
			if failed:
				return
			t.tick(m,60)
			check(t.waiting and t.passed and t.cue==id,"hold result until Space")
			press_space(app)
	check(t.finished and not t.skipped and t.hooks.is_empty(),"rules complete")

func run() -> void:
	var app := preload("res://scenes/Main.tscn").instantiate() as App
	app.settings.path = "user://test_tutorial_%d.cfg"%OS.get_process_id()
	root.add_child(app)
	app.settings.values.comicLabels = false
	app.settings.values.prediction = false
	app.settings.values.landing = false
	for court: int in 4:
		app.settings.values.court = court
		app.select_mode(3)
		var lobby := app.panel as App.Lobby
		check(lobby.track==0,"default track")
		if court>0:
			check(lobby.tracks[0].text.contains("✓"),"completion check")
		lobby.begin(0)
		await process_frame
		await process_frame
		var m := app.manager
		var t := m.tutorial
		check(app.world.court==court and t.index==0 and t.progress==0,"launch")
		check(app.find_children("*","WorldEnvironment",true,false).size()==1,"one environment")
		check(app.hud.settings.values.landing and not app.settings.values.landing,"local bounce rings")
		check(app.hud.settings.values.comicLabels and not app.settings.values.comicLabels,"local settings")
		var pad := InputEventJoypadButton.new()
		pad.button_index = JOY_BUTTON_RIGHT_STICK
		pad.pressed = true
		app._input(pad)
		app.coach.render()
		check(app.coach.strip.text.contains("R3") and app.coach.objective.text.contains("stick"),"pad prompts")
		var key := InputEventKey.new()
		key.keycode = KEY_F3
		key.pressed = true
		app._input(key)
		app.coach.render()
		check(app.coach.strip.text.contains("F3") and app.coach.objective.text.contains("WASD"),"keyboard prompts")
		m.cpu[1].rng.seed = 22
		drills(app)
		if failed:
			break
		await process_frame
		await process_frame
		check(Engine.time_scale==1.0 and t.hooks.is_empty() and not t.stroke,"completed cleanup")
		check(t.finished and app.panel.items.size()==3 and app.panel.items[0].has_focus(),"completion focus")
		var down := InputEventAction.new()
		down.action = "ui_down"
		down.pressed = true
		app._input(down)
		check(app.panel.items[1].has_focus(),"completion AI focus")
		app._input(down)
		check(app.panel.items[2].has_focus(),"completion menu focus")
		var saved := SettingsManager.new()
		saved.path = app.settings.path
		saved.restore()
		check(saved.values.gameplayComplete and not saved.values.rulesComplete,"saved completion")
		(app.panel.items[2] as Button).pressed.emit()
		await process_frame
		check(app.manager==null and app.panel.home,"menu exit")
		print("Tutorial court ",court," complete")
	app.select_mode(3)
	(app.panel as App.Lobby).begin(0)
	var skip := InputEventKey.new()
	skip.pressed = true
	skip.keycode = KEY_F2
	app._input(skip)
	check(app.manager.tutorial.index==1,"skip shortcut")
	var active := app.manager.tutorial
	active.skip()
	active.tick(app.manager,.2)
	check(Engine.time_scale<1,"active before pause")
	app.pause_menu()
	check(Engine.time_scale==1.0,"pause reset")
	app.resume()
	active.tick(app.manager,.2)
	check(Engine.time_scale<1,"resumed slowdown")
	app._input(skip)
	check(Engine.time_scale==1.0 and active.task==T.BOX,"skip into movement")
	active.skip()
	active.tick(app.manager,.2)
	app.menu()
	check(Engine.time_scale==1.0 and active.hooks.is_empty() and not active.game.players[0].tutorial_strike.has_connections(),"mid-drill exit")
	app.select_mode(3)
	(app.panel as App.Lobby).begin(0)
	app.pause_menu()
	(app.panel.items[1] as Button).pressed.emit()
	check(not paused and app.manager==null,"pause exit")
	app.select_mode(3)
	(app.panel as App.Lobby).begin(0)
	for i: int in 5:
		app.manager.tutorial.skip()
	await process_frame
	await process_frame
	(app.panel.items[0] as Button).pressed.emit()
	check(app.manager.tutorial is RulesTutorial,"next track")
	app.menu()
	for court: int in 4:
		app.settings.values.court = court
		app.settings.values.female = court%2==1
		app.select_mode(3)
		var rules := app.panel as App.Lobby
		rules.select_track(1)
		if court>0:
			check(rules.tracks[1].text.contains("✓"),"rules badge")
		rules.begin(0)
		await process_frame
		await process_frame
		check(app.world.court==court,"rules court")
		run_rules(app)
		if failed:
			break
		await process_frame
		await process_frame
		var saved := SettingsManager.new()
		saved.path = app.settings.path
		saved.restore()
		check(saved.values.rulesComplete and saved.values.gameplayComplete,"saved both tracks")
		check(app.panel.items.size()==3 and app.panel.items[0].has_focus(),"rules completion focus")
		(app.panel.items[1] as Button).pressed.emit()
		check(not (app.manager.tutorial is RulesTutorial),"replay controls")
		app.menu()
		print("Rules court ",court," complete")
	for mode: int in [0,1]:
		app.select_mode(mode)
		app.play()
		var regular := app.manager
		check(not regular.tutorial and not regular.solo and regular.rules.target==11,"regular match after rules")
		check((regular.cpu[1]!=null)==(mode==0),"opponent after rules")
		regular.rules.reset(0,3)
		regular.setup()
		regular.change(MatchManager.State.RALLY)
		regular.finish(0,"WINNER")
		check(regular.rules.points==[1,0] and regular.rules.box==-1,"regular serve retained")
		regular.setup()
		regular.change(MatchManager.State.RALLY)
		regular.finish(1,"WINNER")
		check(regular.rules.points==[1,1] and regular.rules.choice and regular.rules.server==1,"regular hand-out")
		app.menu()
	app.menu()
	app.soundtrack.stop()
	app.sound.set_process(false)
	for audio: Node in app.sound.get_children():
		if audio is AudioStreamPlayer:
			audio.stop()
	await create_timer(.6,true,false,true).timeout
	DirAccess.remove_absolute(ProjectSettings.globalize_path(app.settings.path))
	app.free()
	await create_timer(.35,true,false,true).timeout
	print("Tutorial FAILED" if failed else "Tutorial PASS")
	quit(int(failed))

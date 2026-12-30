extends SceneTree

const SceneVisuals = preload("res://scripts/BallVisuals.gd")
const App = preload("res://scripts/Main.gd")
const AudioListener = preload("res://scripts/audio/MatchAudio.gd")
const Effects = preload("res://scripts/vfx/MatchVFXManager.gd")
const Replay = preload("res://scripts/replay/ReplaySystem.gd")
var failed := false

func _initialize() -> void:
	run.call_deferred()

func check(ok: bool,description: String) -> void:
	if not ok:
		push_error(description)
		failed = true

func check_footwork(game: MatchManager,phase: String) -> void:
	game.setup()
	for p: SquashPlayer in game.players:
		var rig := p.get_node("CharacterRig") as CharacterRig
		var skeleton := rig.modifier.get_skeleton()
		var thigh := skeleton.find_bone("Bone_007")
		p.shuffled = p.player_id!=game.rules.server
		p.velocity = Vector2.RIGHT*2 if p.shuffled else Vector2.UP*5
		# Let the gait blend settle, then sample several poses across a step.
		for frame: int in 24:
			rig._process(1.0/60)
			rig.tree.advance(1.0/60)
		var pose := skeleton.get_bone_pose_rotation(thigh)
		var motion := 0.0
		for frame: int in 12:
			rig.tree.advance(1.0/60)
			motion = maxf(motion,pose.angle_to(skeleton.get_bone_pose_rotation(thigh)))
		var label := "%s player %d"%[phase,p.player_id]
		check(not rig.replay_pose and not rig.modifier.replaying,label+" released replay pose")
		check(rig.tree.active and rig.playback.get_current_node()==&"Move",label+" movement state")
		check(motion>.05,label+" leg animation")
		p.velocity = Vector2.ZERO
		p.shuffled = false

func check_pose_replay(replay: Replay) -> void:
	var game := replay.game
	var p := game.players[0]
	var rig := replay.rigs[0]
	var m := rig.modifier
	var s := m.get_skeleton()
	var original := Replay.Frame.new()
	var ready := Replay.Frame.new()
	var strike := Replay.Frame.new()
	for frame: Replay.Frame in [original,ready,strike]:
		replay.size_pose(frame)
	replay.capture(original)
	var active := game.ball.active
	check_dive_replay(replay)
	replay.apply_frame(original,original,0)
	check_zone_replay(replay)
	p.position = Vector3(0,0,5)
	p.face = 0
	p.velocity = Vector2.ZERO
	game.ball.active = true
	game.ball.position = p.position+Vector3(.35,.4,-1.1)
	for frame: int in range(-90,9):
		p.swing = frame/120.0 if frame>=0 else -1.0
		rig._process(1.0/120)
		rig.tree.advance(1.0/120)
		m._process_modification_with_delta(1.0/120)
		if frame==-1:
			replay.capture(ready)
	replay.capture(strike)
	check(m.extension>.65,"record extended shot")
	rig.replay_pose = true
	rig.tree.active = false
	m.replaying = true
	for fraction: float in [0.0,.5,1.0]:
		replay.apply_frame(ready,strike,fraction)
		m._process_modification_with_delta(.016)
		for id: int in [0,3,2,1,21,20,15,14,13,12,6,10]:
			var idx := m.bones[id]
			var a := ready.poses[0].bones[idx]
			var b := strike.poses[0].bones[idx]
			var expected := a.interpolate_with(b,fraction)
			# The grip stays fixed relative to the forearm throughout the stroke.
			check(a.is_equal_approx(b)==(id==12),"replay motion and grip %d"%id)
			check(expected.is_finite() and s.get_bone_pose(idx).is_equal_approx(expected),"replay bone %d at %.1f"%[id,fraction])
	replay.apply_frame(original,original,0)
	game.ball.active = active
	m.replaying = false
	rig.tree.active = true
	rig.replay_pose = false
	print("Ready to extended shot replay verified for ","Girl" if rig.girl else "Boy")

# Hold ball height, handedness and shot constant to isolate the court bias.
# Compare the actual rotations saved by replay, relative to the idle clip.
func check_zone_replay(replay: Replay) -> void:
	var rig := replay.rigs[0]
	var m := rig.modifier
	var s := m.get_skeleton()
	var p := replay.game.players[0]
	var ball := replay.game.ball
	var original_kind := p.kind
	var original_queue := p.controls.shot_type
	var held := p.controls.swing_held
	p.controls.swing_held = false
	p.face = 0
	p.velocity = Vector2.ZERO
	p.position = Vector3(0,0,CourtBounds.SHORT_Z)
	p.swing = -1
	ball.active = false
	var dt := 1.0/120
	var hip := m.bones[0]
	var lowest := INF
	var highest := -INF
	for i: int in 220:
		rig._process(dt)
		rig.tree.advance(dt)
		m._process_modification_with_delta(dt)
		if i>=110:
			lowest = minf(lowest,m.rendered[hip].origin.y)
			highest = maxf(highest,m.rendered[hip].origin.y)
	var spring := (highest-lowest)*m.meters_per_unit
	check(p.position.y==0 and spring>.012 and spring<.017,"bounded T spring in replay")
	var shots: Array[Replay.Frame] = []
	p.kind = SquashPlayer.Shot.DROP
	ball.active = true
	for z: float in [1.4,CourtBounds.SHORT_Z,8.8]:
		p.position = Vector3(2.2,0,z)
		ball.position = p.position+Vector3(.78,.7,-.62)
		var sample := Replay.Frame.new()
		replay.size_pose(sample)
		for frame: int in range(-60,9):
			p.swing = frame*dt if frame>=0 else -1.0
			p.controls.swing_held = frame<0
			p.controls.shot_type = p.kind
			rig._process(dt)
			rig.tree.advance(dt)
			m._process_modification_with_delta(dt)
		replay.capture(sample)
		shots.append(sample)
		for bone: Transform3D in sample.poses[0].bones:
			check(bone.is_finite(),"finite ghosting replay")
	for id: int in [3,2,1]:
		var idx := m.bones[id]
		var turns := PackedVector3Array()
		for sample: Replay.Frame in shots:
			var bones := sample.poses[0].bones
			var parent := bones[hip].basis
			for ancestor: int in range(3,id,-1):
				parent *= bones[m.bones[ancestor]].basis
			var base := parent*s.get_bone_rest(idx).basis
			turns.append((parent*bones[idx].basis*base.inverse()).get_euler(EULER_ORDER_YZX))
		check(turns[0].x>turns[1].x+.02 and turns[0].z>turns[1].z+.01 and
			turns[2].y<turns[1].y-.04,"replay front pitch, bank and rear coil %d"%id)
	check(shots[0].poses[0].bones[hip].origin.y<shots[1].poses[0].bones[hip].origin.y-.03,"front hips lower")
	p.kind = original_kind
	p.controls.shot_type = original_queue
	p.controls.swing_held = held
	p.swing = -1
	print("Replay court bias and T stance verified for ","Girl" if rig.girl else "Boy")

func check_kits(game: MatchManager, girl: bool) -> void:
	var kits: Array[ShaderMaterial] = []
	for p: SquashPlayer in game.players:
		var rig := p.get_node("CharacterRig") as CharacterRig
		var body := rig.find_child("Mesh_0",true,false) as MeshInstance3D
		check(rig.girl==girl and body.skin!=null and body.mesh.get_surface_count()==1,"same skinned rig")
		var kit := body.get_surface_override_material(0) as ShaderMaterial
		kits.append(kit)
		check(kit.get_shader_parameter("albedo_texture")!=null,"painted kit texture")
		check(kit.get_shader_parameter("kit_swap")==(p.player_id==1),"seat selects texture swap")
		check(body.cast_shadow!=GeometryInstance3D.SHADOW_CASTING_SETTING_OFF,"body casts shadow")
		for mesh: MeshInstance3D in rig.flash_meshes:
			if mesh!=body:
				check((mesh.get_surface_override_material(0) as ShaderMaterial).get_shader_parameter("kit_swap")!=true,"racket excluded")
	check(kits[0]!=kits[1],"unique kit overrides")
	var opponent := game.players[1].get_node("CharacterRig") as CharacterRig
	var skin := opponent.find_child("Mesh_0",true,false) as MeshInstance3D
	opponent.flash()
	check(opponent.flash_strength==1,"P2 flash active")
	game.players[1].effort = .2
	opponent._process(.12)
	game.players[1].effort = 0
	check(opponent.flash_strength==0 and skin.get_surface_override_material(0)==kits[1] and bool(kits[1].get_shader_parameter("kit_swap")) and not bool(kits[0].get_shader_parameter("kit_swap")),"red kit after flash and effort")
	print("Isolated kits and flash verified for ", "Girl" if girl else "Boy")

# The headless driver cannot validate pixels. On Forward+ sample both
# jerseys in court space so the assertion follows the current camera.
func check_pixels(game: MatchManager) -> void:
	var frame := root.get_texture().get_image()
	var cam := root.get_camera_3d()
	var scale := Vector2(frame.get_size())/root.get_visible_rect().size
	for p: SquashPlayer in game.players:
		var center := Vector2i(cam.unproject_position(p.global_position+Vector3.UP*1.27)*scale)
		var radius := maxi(4,roundi(frame.get_height()*.02))
		var red := 0
		var blue := 0
		for x: int in range(center.x-radius,center.x+radius):
			for y: int in range(center.y-radius,center.y+radius):
				var pixel := frame.get_pixel(x,y)
				if pixel.r>maxf(pixel.g,pixel.b)+.2:
					red += 1
				if pixel.b>maxf(pixel.g,pixel.r)+.2:
					blue += 1
		check((red>blue if p.player_id==1 else blue>red),"rendered P%d kit red=%d blue=%d"%[p.player_id+1,red,blue])

func check_court(app: App,court: int,tier: int) -> void:
	var world := app.world
	var cam := world.get_node("MatchCam") as Camera3D
	var env := world.get_node("World") as WorldEnvironment
	var key := world.get_node("Key") as DirectionalLight3D
	var active := 0
	for node: WorldEnvironment in root.find_children("*","WorldEnvironment",true,false):
		if node.environment and node.get_viewport().find_world_3d()==cam.get_world_3d():
			active += 1
	check(active==1 and cam.get_world_3d().environment==env.environment and cam.environment==null,"single active environment")
	check(env.environment.tonemap_mode==Environment.TONE_MAPPER_ACES and env.environment.ambient_light_energy>0,"tone mapping and ambient")
	check(key.shadow_enabled and key.light_energy>0 and key.is_visible_in_tree() and key.global_basis.z.dot(world.Graphics.DIRECTIONS[court].normalized())>.999,"shadow key direction")
	var game := app.manager
	game.rules.server = 0
	game.setup()
	var guides := world.guides
	var markers := guides.indicators
	var human := game.players[0]
	var c := human.controls
	guides._process(.016)
	check(markers.feet[0].is_visible_in_tree() and markers.feet[1].visible and not markers.bands.visible,"human serve stance")
	app.settings.values.prediction = false
	app.settings.values.landing = false
	c.swing_held = true
	c.target = Vector3(0,2.3,.02)
	guides._process(.016)
	check(markers.feet[0].global_position.y>=.015 and markers.feet[1].global_position.y<=.025,"serve marker heights")
	check(markers.reticle.visible and markers.landing.visible and not guides.ribbon.visible,"forced serve landing without prediction")
	c.swing_held = false
	c.target = Vector3.INF
	game.rules.server = 1
	game.setup()
	guides._process(.016)
	check(not markers.feet[0].visible and not markers.landing.visible,"no AI serve markers")
	var b := game.ball
	var trail := b.get_node("Visuals/Trail") as BallRibbon
	var visual := b.get_node("Visuals") as SceneVisuals
	b.heat = .8
	trail.sample(Vector3.ZERO)
	game.rules.choice = true
	game.switch_box()
	var p := game.server
	p.controls.swing_held = true
	game.service(p,.1)
	check(b.held_socket==p.serve_socket and trail.count==0 and not trail.visible,"box change clears flame")
	p.controls.swing_released = true
	game.service(p,1)
	p.controls.swing_held = false
	p.controls.swing_released = false
	game.service(p,b.serve_toss_duration*.4)
	world._process(.016)
	visual._process(.016)
	check(world.toss_glint.is_visible_in_tree() and cam.is_position_in_frustum(b.global_position),"visible release glint")
	check(trail.count==0 and not trail.visible and not b.active and b.held_socket==null,"no toss streak")
	game.service(p,b.serve_toss_duration*.6+.0001)
	world._process(.016)
	check(not world.toss_glint.visible and b.active and trail.count<=1,"clean launch")
	check(b.position.is_equal_approx(b.contact_point) and b.velocity.is_finite(),"toss to strings")
	game.change(MatchManager.State.RALLY)
	game.front = true
	game.serve = false
	human.position = Vector3(-1,0,6.9)
	game.players[1].position = Vector3(1.25,0,5)
	game.ball.launch(Vector3(-.4,1,6.6),Vector3(2,-1,-4))
	game.ball._flight.front = true
	game.ball._physics_process(SquashBall.DT)
	app.settings.values.indicatorOpacity = 100
	guides._process(.04)
	check(markers.bands.visible and not markers.landing.visible,"landing preference independent of reach")
	check(float(markers.band_material.get_shader_parameter("ready_hit"))==1 and float(markers.band_material.get_shader_parameter("available"))==1,"ready and lunge feedback")
	app.settings.values.landing = true
	guides._process(.016)
	for mesh: MeshInstance3D in [markers.bands,markers.landing]:
		check(mesh.is_visible_in_tree() and mesh.global_transform.is_finite() and mesh.global_basis.determinant()>0 and mesh.global_position.y>=.015 and mesh.global_position.y<=.025,"visible floor marker above floor")
		check(cam.current and cam.cull_mask & mesh.layers != 0 and cam.is_position_in_frustum(mesh.global_position),"marker in camera")
		check(mesh.material_override.render_priority>20,"marker after glass")
	check(not guides.ribbon.visible and markers.landing.visible,"landing independent of prediction")
	game.ball._flight.bounces = 1
	guides._process(.016)
	check(not markers.landing.visible,"landing cleared after bounce")
	game.ball._flight.bounces = 0
	game.last = 0
	guides._process(.016)
	check(markers.bands.visible and not markers.landing.visible and float(markers.band_material.get_shader_parameter("ready_hit"))==0,"AI turn keeps human bands neutral")
	app.settings.values.indicatorOpacity = 0
	guides._process(.016)
	check(not markers.bands.visible,"zero opacity")
	app.settings.values.indicatorOpacity = 100
	app.settings.values.prediction = true
	game.last = 1
	game.ball.launch(Vector3(.3,1.45,.1),Vector3(-1,2,8))
	game.ball._flight.front = true
	guides._process(.016)
	check(guides.ribbon.visible and markers.landing.visible and markers.bands.visible,"live guides restored")
	print("Court ",world.COURTS[court]," / ",world.Graphics.LABELS[tier]," checked")

func check_stage3() -> void:
	const Sandbox = preload("res://scripts/Stage3PlayerTest.gd")
	var stage := preload("res://scenes/Stage3PlayerTest.tscn").instantiate() as Sandbox
	root.add_child(stage)
	stage.guides.prefs.values.indicatorOpacity = 100
	stage.guides.prefs.values.landing = true
	for court: int in 4:
		stage._load_court(court)
		stage.feed()
		stage.guides._process(.016)
		check(stage.guides.indicators.bands.is_visible_in_tree() and stage.guides.indicators.landing.is_visible_in_tree(),"Stage 3 feed %d"%court)
		stage.ball.reset_ball(ShotPresets.T)
		check(not stage.guides.indicators.bands.visible and not stage.guides.indicators.landing.visible,"Stage 3 clear")
	stage.free()

func run() -> void:
	var app := preload("res://scenes/Main.tscn").instantiate() as App
	root.add_child(app)
	while not app.waiting.is_empty():
		await process_frame
	app.menu()
	app.settings.values.voice = false
	app.settings.values.replay = true
	app.settings.values.courtIntro = true
	app.settings.values.celebrations = true
	app.settings.values.pace = 1.0
	app.mode = 0
	app.girls.assign([false,false])
	app.play()
	app.settings.set_level(&"Master",1,false)
	app.settings.set_level(&"SFX",.8,false)
	var game := app.manager
	check(app.cinematics.mode==app.cinematics.Mode.INTRO and app.cinematics.camera.current,"venue intro entered")
	var intro_skip := InputEventKey.new()
	intro_skip.keycode = KEY_SPACE
	intro_skip.pressed = true
	app._input(intro_skip)
	check(app.cinematics.court_camera.current and game.is_physics_processing() and Engine.time_scale==1.0,"intro skip restores")
	check_kits(game,false)
	var ball := game.ball
	var fx: Effects = app.replay_system.vfx
	var listener: AudioListener
	for node: Node in game.get_children():
		if node is AudioListener:
			listener = node
	check(listener!=null,"impact listener")
	game.set_physics_process(false)
	game.change(MatchManager.State.RALLY)
	check_pose_replay(app.replay_system)
	ball.active = false
	for i: int in 4:
		var sound_before := app.sound.impact_cursor
		var visuals_before := fx.spawn_count
		match i:
			0: ball.hit_front_wall.emit(Vector3(0,2,0),30)
			1: ball.hit_side_wall.emit(Vector3(-3,2,3),-1,30)
			2: ball.hit_back_wall.emit(Vector3(0,2,9.75),30)
			3: ball.hit_tin.emit(Vector3(0,.2,0))
		listener.flush_wall()
		check(app.sound.impact_cursor!=sound_before,"impact audio %d"%i)
		var voice := app.sound.impact_players[sound_before]
		check(voice.playing and voice.bus==&"SFX" and voice.volume_db>-80,"audible voice %d"%i)
		check(fx.spawn_count>visuals_before,"impact VFX %d"%i)
	var mark_index := fx.next_mark
	fx.floor_hit(Vector3(0,.02,5),1,8)
	var floor_ring := fx.marks[mark_index].mesh
	check(floor_ring.is_visible_in_tree() and is_equal_approx(floor_ring.global_position.y,.020) and floor_ring.get_aabb().size.y<.001,"flat floor impact")
	var replay := app.replay_system
	check_footwork(game,"before replay")
	game.change(MatchManager.State.RALLY)
	var first_player := game.players[0]
	var rig := first_player.get_node("CharacterRig") as CharacterRig
	var ribbon := ball.get_node("Visuals/Trail") as BallRibbon
	app.settings.values.graphics = 3
	ball.position = first_player.position+Vector3(.7,1,-.25)
	ribbon.update_ribbon(.016,ball.global_position,0,true)
	check(not ribbon.visible and ribbon.flame_length==0 and ribbon.flame_radius==0,"cold hidden")
	ball.heat = .25
	first_player.contact_display.emit(.98,ball.position,Vector3(0,0,-30))
	first_player.ball_struck.emit(0,2,30,true)
	check(ribbon.count>0 and ribbon.style==1,"strike anchors ribbon")
	check(fx.arcs[0].mesh.visible and fx.arcs[1].mesh.visible,"swing arc and Ultra echo")
	check(is_equal_approx(rig.flash_strength,1.0),"perfect hitter flash")
	ribbon.update_ribbon(.016,ball.global_position+Vector3(0,0,-.3),ball.heat,true)
	var warm := Vector2(ribbon.flame_length,ribbon.flame_radius)
	ball.heat = 1
	ribbon.update_ribbon(.016,ball.global_position+Vector3(0,0,-.6),ball.heat,true)
	check(warm.x>0 and warm.y>0 and ribbon.flame_length>warm.x and ribbon.flame_radius>warm.y,"hotter flame grows")
	check(ribbon.visible and ribbon.count>=2,"layered ball ribbon")
	if DisplayServer.get_name()!="headless":
		ball.active = true
		ball.set_physics_process(false)
		await RenderingServer.frame_post_draw
		ball.set_physics_process(true)
	ball.reset_ball(ball.position)
	check(ribbon.count==0 and not ribbon.visible,"teleport clears ribbon")
	for i: int in 12:
		replay.clock += 1.0/60
		ball.position = Vector3(0,1,2+i*.1)
		replay.record()
	check(replay.count>2 and replay.at(0).ball_heat==.25 and replay.at(1).ball_heat==1,"replay frames include heat")
	ball.heat = .6
	var pose := replay.at(0).poses[0]
	check(not pose.clip.is_empty() and not pose.bones.is_empty(),"replay records clip and evaluated bones")
	check(pose.flash>0 and is_finite(pose.normalized_time) and is_finite(pose.height),"replay records flash and procedural target")
	game.finish(0,"WINNER")
	check(replay.start(),"replay starts covered transition")
	check(replay.active and replay.court_camera.current,"replay holds outgoing frame")
	replay._process(.14)
	check(replay.active and app.replay.visible and replay.replay_camera.current,"replay entered")
	replay.apply_frame(replay.at(0),replay.at(1),0.0)
	check(ball.heat==.25,"replay applies strike heat")
	replay.apply_frame(replay.at(0),replay.at(1),1.0)
	check(ball.heat==1,"replay applies next heat")
	replay.apply_frame(replay.at(0),replay.at(1),0.0)
	check(rig.replay_pose and rig.modifier.replaying and rig.modifier.rendered[0].is_equal_approx(pose.bones[0]),"replay applies evaluated pose")
	replay.request_stop()
	replay._process(.14)
	check(not replay.active and not app.replay.visible and replay.court_camera.current and Engine.time_scale==1.0,"skip restores")
	check(is_equal_approx(ball.heat,.6),"restore live heat")
	check_footwork(game,"after replay skip")
	game.change(MatchManager.State.RALLY)
	game.players[0].ball_struck.emit(0,0,30,true)
	for i: int in 12:
		replay.clock += 1.0/60
		replay.record()
	game.finish(0,"WINNER")
	await process_frame
	await process_frame
	check(replay.active,"second replay")
	replay._process(.14)
	replay._process(replay.duration)
	replay._process(.14)
	check(not replay.active and replay.court_camera.current and Engine.time_scale==1.0,"completion restores")
	check_footwork(game,"after replay completion")
	app.settings.values.replay = false
	for move: int in 4:
		game.setup()
		game.change(MatchManager.State.RALLY)
		game.hits = 2
		game.last = move%2
		game.finish(move%2,"WINNER")
		await process_frame
		await process_frame
		check(app.cinematics.mode==app.cinematics.Mode.CELEBRATION and app.cinematics.move==move,"celebration move %d"%move)
		app.cinematics._process(.14)
		app.cinematics.frame_celebration(.9)
		var winning_rig := game.players[move%2].get_node("CharacterRig") as CharacterRig
		check(winning_rig.cinematic_pose and app.cinematics.camera.current,"celebration camera %d"%move)
		await process_frame
		if move==3:
			game.setup()
		else:
			var pad_skip := InputEventJoypadButton.new()
			pad_skip.button_index = JOY_BUTTON_A
			pad_skip.pressed = true
			app._input(pad_skip)
		check(app.cinematics.court_camera.current and not winning_rig.cinematic_pose and Engine.time_scale==1.0,"celebration restore %d"%move)
	for is_match: bool in [false,true]:
		game.rules.reset(0,3)
		game.rules.points[0] = game.rules.target-1
		if is_match:
			game.rules.games[0] = 1
		game.change(MatchManager.State.RALLY)
		game.hits = 4
		game.last = 1
		game.finish(0,"WINNER")
		await process_frame
		await process_frame
		check(game.game and game.rules.finished==is_match and app.cinematics.mode==app.cinematics.Mode.CELEBRATION,"clincher camera %s"%["match" if is_match else "game"])
		app.cinematics._process(.14)
		app.cinematics.skip()
		check(app.cinematics.court_camera.current and not rig.cinematic_pose,"clincher restores")
		game.rules.reset(0,3)
		game.setup()
	game.change(MatchManager.State.POINT_OVER)
	game.elapsed = 1.8
	app.cinematics._process(.14)
	check(app.cinematics.fade.color.a>.9,"point transition covers reset")
	var click_skip := InputEventMouseButton.new()
	click_skip.button_index = MOUSE_BUTTON_LEFT
	click_skip.pressed = true
	app._input(click_skip)
	check(app.cinematics.fade.color.a==0,"point transition skip")
	game.setup()
	game.change(MatchManager.State.POINT_OVER)
	game.elapsed = 1.8
	app.cinematics._process(.14)
	game.setup()
	app.cinematics._process(.16)
	check(app.cinematics.fade.color.a<.01,"point transition reveals serve")
	ball.set_physics_process(false)
	for court: int in 4:
		app.settings.values.court = court
		app.world.configure(app.settings)
		app.cinematics.court = court
		app.cinematics.begin_intro()
		app.cinematics.frame_intro(.5)
		check(app.cinematics.camera.current and app.cinematics.camera.position.is_finite(),"venue sweep %d"%court)
		if court==3:
			app.cinematics._process(3.6)
		else:
			app.cinematics.skip()
		check(app.cinematics.court_camera.current and Engine.time_scale==1.0,"venue restore %d"%court)
		for tier: int in 4:
			app.settings.values.graphics = tier
			app.settings.apply(app.world)
			check_court(app,court,tier)
			check(app.world.atmosphere.dust.multimesh.instance_count==[0,64,240,560][tier],"court atmosphere %d/%d"%[court,tier])
			check(app.world.atmosphere.shafts.multimesh.instance_count==(4 if tier==3 else 0),"Ultra shafts %d/%d"%[court,tier])
			check((app.world.arena.get_node("CourtReflection") as ReflectionProbe).visible==(tier==3),"reflection tier %d/%d"%[court,tier])
			check(app.world.get_node("World").environment.ssr_enabled==(tier==3),"SSR tier %d/%d"%[court,tier])
			var floor_count := 0
			var glass_count := 0
			for node: Node in app.world.arena.find_children("*","MeshInstance3D",true,false):
				var mesh := node as MeshInstance3D
				for surface: int in mesh.mesh.get_surface_count():
					var mat := mesh.get_surface_override_material(surface) as ShaderMaterial
					if not mat:
						continue
					if mesh.name.begins_with("COURT_Floor"):
						floor_count += 1
						check(is_equal_approx(float(mat.get_shader_parameter("studio_strength")),.21 if tier>=2 else 0.0),"floor Fresnel %d/%d"%[court,tier])
					elif mat.shader.resource_path.ends_with("court_glass.gdshader"):
						glass_count += 1
						check(is_equal_approx(float(mat.get_shader_parameter("studio_strength")),1.2 if tier>0 else 0.0),"glass Fresnel %d/%d"%[court,tier])
						check(mat.render_priority in [10,20],"glass render priority")
			check(floor_count>0 and glass_count>0,"arena reflection surfaces %d"%court)
			await process_frame
			if DisplayServer.get_name()!="headless":
				await RenderingServer.frame_post_draw
				check_pixels(game)
			game.change(MatchManager.State.POINT_OVER)
			check(not app.world.guides.indicators.bands.visible,"point clears indicators")
			game.setup()
	app.settings.values.courtIntro = false
	app.girls.assign([true,true])
	app.mode = 1
	app.seats.assign([App.KB1,App.KB2])
	app.play()
	var current_env := app.world.get_node("World") as WorldEnvironment
	check(app.world.get_world_3d().environment==current_env.environment,"immediate rematch activates new environment")
	check(app.world.get_node("MatchCam")==root.get_camera_3d(),"rematch owns current camera")
	check_kits(app.manager,true)
	app.manager.set_physics_process(false)
	app.manager.change(MatchManager.State.RALLY)
	check_pose_replay(app.replay_system)
	app.manager.last = 0
	app.world.ball.launch(Vector3(0,1,4),Vector3(1,1,3))
	app.world.ball._flight.front = true
	app.world.guides._process(.016)
	check(app.world.guides.indicators.bands.position.x==app.manager.players[1].position.x,"local P2 indicators")
	if DisplayServer.get_name()!="headless":
		# Let the previous world leave the render queue before sampling the new one.
		await process_frame
		await RenderingServer.frame_post_draw
		await RenderingServer.frame_post_draw
		check_pixels(app.manager)
	app.soundtrack.stop()
	for player: AudioStreamPlayer in app.sound.impact_players:
		player.stop()
	await create_timer(.4).timeout
	app.free()
	await create_timer(.4).timeout
	check_stage3()
	print("Stage 5B verification ", "FAILED" if failed else "passed")
	quit(1 if failed else 0)


func check_dive_replay(replay: Replay) -> void:
	var p := replay.game.players[0]
	var rig := replay.rigs[0]
	var m := rig.modifier
	var s := m.get_skeleton()
	var a := Replay.Frame.new()
	var b := Replay.Frame.new()
	replay.size_pose(a)
	replay.size_pose(b)
	for direction: Vector2 in [Vector2.RIGHT,Vector2.LEFT]:
		p.heading = direction
		p.position = Vector3(0,0,5)
		for t: float in [.075,.29,.435,.54,.675,.89,1.14]:
			for sample: Replay.Frame in [a,b]:
				p.dive = t if sample==a else t+.016
				p.state = p.dive_phase()
				rig._process(.016)
				rig.tree.advance(.016)
				m._process_modification_with_delta(.016)
				replay.capture(sample)
			p.heading = Vector2.ZERO
			replay.apply_frame(a,b,.5)
			check(p.heading==direction and is_equal_approx(p.dive,t+.008) and p.state==p.dive_phase(),"replay dive phase")
			check(is_equal_approx(a.poses[0].normalized_time,t/p.finish),"dive clock")
			for id: int in [0,1,2,3,12,16,20]:
				var i := m.bones[id]
				var expected := a.poses[0].bones[i].interpolate_with(b.poses[0].bones[i],.5)
				check(s.get_bone_pose(i).basis.is_equal_approx(expected.basis),"dive replay rotation")
			check(m.dive_bounds(s).position.y>=-.00001,"replay clearance")
	p.dive = -1
	p.state = SquashPlayer.State.IDLE
	rig._process(.016)
	rig.tree.advance(.1)
	print("Dive replay verified girl=",rig.girl)

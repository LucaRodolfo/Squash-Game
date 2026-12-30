extends Node
const Replay = preload("res://scripts/replay/ReplaySystem.gd")

const INTRO_PATHS: Array[Vector3] = [
	Vector3(-2.15,.36,5.1),Vector3(1.6,.55,8.5),Vector3(.75,5.8,13.3),
	Vector3(2.1,1.1,7),Vector3(-1,1.8,8),Vector3(-1.5,4,12),
	Vector3(-3.85,4.08,8.85),Vector3(-3.24,3.75,11.6),Vector3(2.2,1.4,14.1),
	Vector3(4.6,.18,10.6),Vector3(6.8,.65,12.8),Vector3(4.5,6.7,15.7)]
const INTRO_TARGETS: Array[Vector3] = [Vector3(.6,.32,.6),Vector3(.6,1.65,4.3),Vector3(.65,2.6,3.4),Vector3(.6,1.65,4.3)]
enum Mode { NONE, INTRO, CELEBRATION }
var mode: Mode = Mode.NONE
var game: MatchManager
var settings: SettingsManager
var court_camera: Camera3D
var camera := Camera3D.new()
var replay: Replay
var court: int
var elapsed: float
var original: Transform3D
var winner: int
var next_move: int
var move: int
var last_long_point: int = -1000
var rig: CharacterRig
var rig_home: Transform3D
var focus: Vector3
var loser_visible: bool
var ball_visible: bool
var manager_processing: bool
var ball_processing: bool
var previous_scale: float
var fade := ColorRect.new()
var fade_level: float
var transition_skipped: bool
var entering: bool
var venue := Control.new()
var venue_title := Label.new()
var venue_info := Label.new()
var progress_line := ColorRect.new()

func attach(manager: MatchManager,prefs: SettingsManager,cam: Camera3D,replay_system: Replay,index: int) -> void:
	game = manager
	settings = prefs
	court_camera = cam
	replay = replay_system
	court = index
	cam.get_parent().add_child(camera)
	camera.near = cam.near
	camera.far = cam.far
	var layer := CanvasLayer.new()
	layer.layer = 20
	add_child(layer)
	layer.add_child(fade)
	fade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	fade.mouse_filter = Control.MOUSE_FILTER_IGNORE
	fade.color = Color(0,0,0,0)
	layer.add_child(venue)
	venue.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	venue.mouse_filter = Control.MOUSE_FILTER_IGNORE
	for top: bool in [true,false]:
		var bar := ColorRect.new()
		venue.add_child(bar)
		bar.set_anchors_and_offsets_preset(Control.PRESET_TOP_WIDE if top else Control.PRESET_BOTTOM_WIDE)
		bar.offset_top = 0 if top else -36
		bar.offset_bottom = 36 if top else 0
		bar.color = Color("050a1c")
		bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
	venue.add_child(venue_title)
	venue_title.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_LEFT)
	venue_title.offset_left = 64
	venue_title.offset_top = -143
	venue_title.add_theme_font_override("font",preload("res://assets/ui/fonts/barlow-condensed-latin-900-italic.woff2"))
	venue_title.add_theme_font_size_override("font_size",54)
	venue.add_child(venue_info)
	venue_info.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_LEFT)
	venue_info.offset_left = 64
	venue_info.offset_top = -173
	venue_info.add_theme_font_override("font",preload("res://assets/ui/fonts/barlow-latin-700-normal.woff2"))
	venue_info.add_theme_font_size_override("font_size",18)
	var prompt := Label.new()
	venue.add_child(prompt)
	prompt.text = "SPACE / A / CLICK TO SKIP"
	prompt.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_RIGHT)
	prompt.offset_left = -300
	prompt.offset_top = -92
	prompt.add_theme_font_override("font",preload("res://assets/ui/fonts/barlow-condensed-latin-800-italic.woff2"))
	prompt.add_theme_font_size_override("font_size",22)
	venue.add_child(progress_line)
	progress_line.anchor_top = 1
	progress_line.anchor_bottom = 1
	progress_line.offset_top = -39
	progress_line.offset_bottom = -36
	progress_line.mouse_filter = Control.MOUSE_FILTER_IGNORE
	venue.hide()
	game.score_changed.connect(on_score)
	game.state_changed.connect(on_state)

func begin_intro() -> void:
	if not settings.values.courtIntro or game.solo or game.tutorial:
		return
	mode = Mode.INTRO
	var labels: Array[String] = ["PRO GLASS","CLUB","ROOFTOP","OPEN MEADOW"]
	var accent := Color("ff77c2") if court==2 else Color("c6fa6d") if court==3 else Color("ffea39")
	venue_title.text = labels[court]
	venue_info.text = "COURT 0%d   /   BEST OF %d"%[court+1,game.rules.best_of]
	venue_info.modulate = accent
	progress_line.color = accent
	venue.show()
	elapsed = 0
	previous_scale = Engine.time_scale
	manager_processing = game.is_physics_processing()
	ball_processing = game.ball.is_physics_processing()
	game.set_physics_process(false)
	game.ball.set_physics_process(false)
	Engine.time_scale = 1.0
	ball_visible = game.ball.visible
	game.ball.hide()
	activate_camera()
	frame_intro(0)

func activate_camera() -> void:
	original = court_camera.global_transform
	camera.global_transform = original
	camera.fov = court_camera.fov
	camera.make_current()

func frame_intro(progress: float) -> void:
	venue.modulate.a = minf(1,(1-progress)*7)
	progress_line.anchor_right = progress
	var t := progress*(1+progress*(1-progress))
	var u := 1-t
	var k := court*3
	camera.global_position = INTRO_PATHS[k]*u*u*u+INTRO_PATHS[k+1]*3*u*u*t+INTRO_PATHS[k+2]*3*u*t*t+original.origin*t*t*t
	var target := original.origin-original.basis.z*13.5
	camera.look_at(INTRO_TARGETS[court].lerp(target,smoothstep(0,1,t)))

func on_score(_points: Array[int],_games: Array[int]) -> void:
	begin_celebration.call_deferred(game.rules.server)

func begin_celebration(i: int) -> void:
	if mode!=Mode.NONE or replay.active or game.state!=MatchManager.State.POINT_OVER:
		return
	if replay.pending:
		# Let the replay validate its sample window first. A failed replay
		# leaves the original point eligible for the winner camera.
		begin_celebration.call_deferred(i)
		return
	if not settings.values.celebrations or game.solo or game.tutorial or Engine.time_scale>4:
		return
	var clinched := game.game
	var point := game.rallies-game.lets
	if game.hits>20:
		if not clinched and point-last_long_point<3:
			return
		last_long_point = point
	elif not clinched and (game.hits not in [1,2] or i!=game.last):
		return
	mode = Mode.CELEBRATION
	winner = i
	move = next_move
	next_move = (next_move+1)%4
	elapsed = 0
	rig = game.players[i].get_node("CharacterRig") as CharacterRig
	rig_home = rig.transform
	focus = game.players[i].global_position
	focus.x = clampf(focus.x,-1.65,1.65)
	focus.z = clampf(focus.z,2,5.5)
	loser_visible = game.players[1-i].visible
	ball_visible = game.ball.visible
	entering = true
	fade_level = 0

func cut_to_winner() -> void:
	entering = false
	game.players[1-winner].hide()
	game.ball.hide()
	rig.cinematic_pose = true
	rig.playback.start(&"FistPump" if move==0 else &"Move")
	activate_camera()
	frame_celebration(game.elapsed)

func frame_celebration(t: float) -> void:
	var push := smoothstep(0,1.9,t)
	var trick := move==1 or move==2
	var aspect := camera.get_viewport().get_visible_rect().size.aspect()
	var offset := (.58 if trick else .4)*minf(aspect/1.5,1)
	var distance := maxf((3.76 if move==2 else 3.48 if trick else 3.05)-.28*push,(2.34 if trick else 1.66)/aspect)
	camera.global_position = focus+Vector3(-1.05+.62*push,1.15-.16*push,distance)
	camera.look_at(focus+Vector3(-offset,1.35 if move==2 else 1.18 if trick else 1.06,0))
	rig.global_position = focus
	rig.rotation = Vector3.ZERO
	rig.modifier.celebration_move = move
	rig.modifier.celebration_time = t

func on_state(state: MatchManager.State) -> void:
	if state==MatchManager.State.SERVE_SETUP:
		transition_skipped = false
		if mode==Mode.CELEBRATION:
			stop()
		fade_level = 1.0 if fade_level>.01 else 0.0
	elif state==MatchManager.State.POINT_OVER and mode==Mode.NONE:
		fade_level = 0
	elif state in [MatchManager.State.GAME_OVER,MatchManager.State.MATCH_OVER]:
		skip()

func _process(dt: float) -> void:
	var real_dt := dt/maxf(.001,Engine.time_scale)
	if mode==Mode.INTRO:
		elapsed += real_dt
		if elapsed>=3.6 or not settings.values.courtIntro:
			stop()
		else:
			frame_intro(elapsed/3.6)
	elif mode==Mode.CELEBRATION:
		elapsed = game.elapsed
		if elapsed>=1.9 or not settings.values.celebrations or replay.active:
			stop()
		elif entering:
			fade_level = minf(1,fade_level+real_dt/.14)
			if fade_level>=1:
				cut_to_winner()
			fade.color.a = smoothstep(0,1,fade_level)
			return
		else:
			frame_celebration(elapsed)
	if game.state==MatchManager.State.POINT_OVER and not replay.active and not transition_skipped and game.elapsed>=1.7:
		fade_level = minf(1,fade_level+real_dt/.14)
	else:
		fade_level = maxf(0,fade_level-real_dt/.16)
	fade.color.a = smoothstep(0,1,fade_level)

func stop() -> void:
	if mode==Mode.NONE:
		return
	if mode==Mode.INTRO:
		venue.hide()
		game.set_physics_process(manager_processing)
		game.ball.set_physics_process(ball_processing)
		Engine.time_scale = previous_scale
	else:
		rig.cinematic_pose = false
		rig.modifier.clear_celebration()
		rig.transform = rig_home
		rig.playback.start(&"Move")
		rig.celebrating = false
		game.players[1-winner].visible = loser_visible
		if game.players[winner].state==SquashPlayer.State.CELEBRATE:
			game.players[winner].state = SquashPlayer.State.IDLE
	game.ball.visible = ball_visible
	court_camera.make_current()
	for p: SquashPlayer in game.players:
		p.controls.bind(p.controls.channel,p.controls.device_id)
	mode = Mode.NONE
	entering = false

func can_skip() -> bool:
	return mode!=Mode.NONE or (game.state==MatchManager.State.POINT_OVER and fade_level>0)

func skip() -> void:
	transition_skipped = true
	stop()
	fade_level = 0
	fade.color.a = 0





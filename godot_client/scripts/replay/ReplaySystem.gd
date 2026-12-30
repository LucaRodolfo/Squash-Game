extends Node

const Overlay = preload("res://scripts/ui/ReplayOverlay.gd")
const Effects = preload("res://scripts/vfx/MatchVFXManager.gd")
const Visuals = preload("res://scripts/BallVisuals.gd")
const CAPACITY := 300
const SPEED := .38
const SAMPLE_INTERVAL := 1.0/60.0

class Pose:
	var clip: StringName = &"Move"
	var normalized_time := 0.0
	var yaw := 0.0
	var aim := Vector2.ZERO
	var height := 1.0
	var flash := 0.0
	var bones: Array[Transform3D] = []

class Frame:
	var time := 0.0
	var ball_position := Vector3.ZERO
	var ball_heat := 0.0
	var ball_velocity := Vector3.ZERO
	var positions: Array[Vector3] = [Vector3.ZERO,Vector3.ZERO]
	var velocities: Array[Vector2] = [Vector2.ZERO,Vector2.ZERO]
	var faces: Array[float] = [0.,0.]
	var headings: Array[Vector2] = [Vector2.ZERO,Vector2.ZERO]
	var dives: Array[float] = [-1.,-1.]
	var swings: Array[float] = [-1.,-1.]
	var poses: Array[Pose] = [Pose.new(),Pose.new()]
	var states: Array[SquashPlayer.State] = [SquashPlayer.State.IDLE,SquashPlayer.State.IDLE]

var frames: Array[Frame] = []
var saved := Frame.new()
var first := 0
var count := 0
var clock := 0.0
var impact := -1.0
var elapsed := 0.0
var duration := 0.0
var cursor := 0
signal playback_started
signal playback_finished
signal skip_requested
var skip_sent: bool
var network_guest: bool
var active := false
enum Cut { NONE, ENTER, EXIT }
var cut: Cut = Cut.NONE
var fade_level := 0.0
var fade := ColorRect.new()
var rendered_replay := false
var pending := false
var game: MatchManager
var settings: SettingsManager
var overlay: Overlay
var court_camera: Camera3D
var replay_camera: Camera3D
var camera_pose: Transform3D
var previous_scale := 1.0
var game_process := true
var ball_process := true
var shot_player := 0
var shot_kind := 0
var shot_speed := 0.0
var shot_quality := .8
var shot_hand := true
var shot_serve := false
var rigs: Array[CharacterRig] = []
var shown_contact := false
var vfx: Effects

func attach(manager: MatchManager,prefs: SettingsManager,cam: Camera3D,ui: Overlay,effects: Effects) -> void:
	game = manager
	settings = prefs
	court_camera = cam
	overlay = ui
	vfx = effects
	process_physics_priority = 110
	for player: SquashPlayer in game.players:
		rigs.append(player.get_node("CharacterRig") as CharacterRig)
	for i: int in CAPACITY:
		var frame := Frame.new()
		size_pose(frame)
		frames.append(frame)
	size_pose(saved)
	replay_camera = Camera3D.new()
	replay_camera.near = cam.near
	replay_camera.far = cam.far
	cam.get_parent().add_child(replay_camera)
	for player: SquashPlayer in game.players:
		player.ball_struck.connect(hit)
	game.rally_callout.connect(point)
	game.server_changed.connect(reset)
	overlay.finished.connect(request_stop)
	var layer := CanvasLayer.new()
	layer.layer = 21
	add_child(layer)
	layer.add_child(fade)
	fade.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	fade.mouse_filter = Control.MOUSE_FILTER_IGNORE
	fade.color = Color(0,0,0,0)

func size_pose(frame: Frame) -> void:
	for i: int in 2:
		frame.poses[i].bones.resize(rigs[i].modifier.rendered.size())

func reset(_server: int,_box: int) -> void:
	first = 0
	count = 0
	clock = 0
	impact = -1

func at(index: int) -> Frame:
	return frames[(first+index)%CAPACITY]

func capture(frame: Frame) -> void:
	frame.time = clock
	frame.ball_position = game.ball.position
	frame.ball_heat = game.ball.heat
	frame.ball_velocity = game.ball.velocity
	for i: int in 2:
		var p := game.players[i]
		frame.positions[i] = p.position
		frame.velocities[i] = p.velocity
		frame.faces[i] = p.face
		frame.headings[i] = p.heading
		frame.dives[i] = p.dive
		frame.swings[i] = p.swing
		frame.states[i] = p.state
		var rig := rigs[i]
		var pose := frame.poses[i]
		pose.clip = rig.playback.get_current_node()
		pose.normalized_time = rig.playback.get_current_play_position()/maxf(.0001,rig.playback.get_current_length())
		if p.dive>=0:
			pose.normalized_time = p.dive/p.finish
		pose.yaw = rig.rotation.y
		pose.aim = rig.modifier.reach
		pose.height = rig.modifier.height
		pose.flash = rig.flash_strength
		for j: int in pose.bones.size():
			pose.bones[j] = rig.modifier.rendered[j]

func record(force: bool = false) -> void:
	if count>0 and clock-at(count-1).time<SAMPLE_INTERVAL-.000001 and not force:
		return
	if count>0 and is_equal_approx(clock,at(count-1).time):
		count -= 1
	if count==CAPACITY:
		first = (first+1)%CAPACITY
		count -= 1
	capture(at(count))
	count += 1

func hit(i: int,kind: int,speed: float,hand: bool) -> void:
	if not enabled() or active:
		return
	impact = clock
	shot_player = i
	shot_kind = kind
	shot_speed = speed
	shot_quality = vfx.last_hit_quality
	shot_hand = hand
	shot_serve = game.state==MatchManager.State.SERVE_LIVE
	var lead := .4 if game.serve else .18
	while count>0 and at(0).time<clock-lead:
		first = (first+1)%CAPACITY
		count -= 1
	record(true)

func enabled() -> bool:
	return settings.values.replay and not game.solo and game.tutorial==null and Engine.time_scale<=4

func _physics_process(dt: float) -> void:
	if active or not enabled():
		return
	clock += dt
	if game.live() or (game.state==MatchManager.State.SERVE_SETUP and game.toss>=0):
		record()

func point(message: String) -> void:
	if network_guest or not enabled() or active or pending or game.state!=MatchManager.State.POINT_OVER or message.begins_with("LET"):
		return
	pending = true
	start.call_deferred()

func start() -> bool:
	pending = false
	if active or not enabled() or game.state!=MatchManager.State.POINT_OVER or impact<0 or clock-impact<.06:
		return false
	record(true)
	if count<2 or at(0).time>impact:
		return false
	duration = (at(count-1).time-at(0).time)/SPEED
	if duration<=0:
		return false
	capture(saved)
	previous_scale = Engine.time_scale
	game_process = game.is_physics_processing()
	ball_process = game.ball.is_physics_processing()
	game.set_physics_process(false)
	game.ball.set_physics_process(false)
	Engine.time_scale = 1.0
	camera_pose = court_camera.global_transform
	replay_camera.global_transform = camera_pose
	replay_camera.fov = court_camera.fov
	vfx.camera_tracking = false
	vfx.clear()
	elapsed = 0
	cursor = 0
	shown_contact = false
	active = true
	skip_sent = false
	cut = Cut.ENTER
	fade_level = 0
	rendered_replay = false
	playback_started.emit()
	return true

func cut_to_replay() -> void:
	replay_camera.make_current()
	rendered_replay = true
	var visual := game.ball.get_node("Visuals") as Visuals
	visual.trail.clear()
	visual.replaying = true
	for rig: CharacterRig in rigs:
		rig.replay_pose = true
		rig.tree.active = false
		rig.modifier.replaying = true
	overlay.show_replay("Replay",duration)
	apply_frame(at(0),at(1),0)

func apply_frame(a: Frame,b: Frame,u: float) -> void:
	game.ball.heat = b.ball_heat if u>=1 else a.ball_heat
	game.ball.position = a.ball_position.lerp(b.ball_position,u)
	(game.ball.get_node("Visuals") as Visuals).replay_velocity = a.ball_velocity
	for i: int in 2:
		var p := game.players[i]
		p.position = a.positions[i].lerp(b.positions[i],u)
		p.velocity = a.velocities[i].lerp(b.velocities[i],u)
		p.face = lerp_angle(a.faces[i],b.faces[i],u)
		p.dive = lerpf(a.dives[i],b.dives[i],u) if a.dives[i]>=0 and b.dives[i]>=0 else (b.dives[i] if u>=1 else a.dives[i])
		p.swing = lerpf(a.swings[i],b.swings[i],u) if a.swings[i]>=0 and b.swings[i]>=0 else a.swings[i]
		p.heading = b.headings[i] if u>=1 else a.headings[i]
		p.state = p.dive_phase() if p.dive>=0 else (b.states[i] if u>=1 else a.states[i])
		var rig := rigs[i]
		var from := a.poses[i]
		var to := b.poses[i]
		rig.rotation.y = lerp_angle(from.yaw,to.yaw,u)
		rig.flash_strength = lerpf(from.flash,to.flash,u)
		rig.update_flash()
		for j: int in from.bones.size():
			rig.modifier.rendered[j] = from.bones[j].interpolate_with(to.bones[j],u)
		rig.modifier.apply_cached()
		if p.dive>=0 and u>0 and u<1:
			# Interpolated local rotations can dip below recorded contacts.
			rig.modifier.clear_dive(rig.modifier.get_skeleton())
			rig.modifier.cache_pose(rig.modifier.get_skeleton())

func _process(dt: float) -> void:
	var real_dt := dt/maxf(.001,Engine.time_scale)
	if cut!=Cut.NONE:
		fade_level = minf(1,fade_level+real_dt/.14)
		fade.color.a = smoothstep(0,1,fade_level)
		if fade_level>=1:
			var exit := cut==Cut.EXIT
			cut = Cut.NONE
			if exit:
				stop(true)
			else:
				cut_to_replay()
		return
	fade_level = maxf(0,fade_level-real_dt/.16)
	fade.color.a = smoothstep(0,1,fade_level)
	if not active:
		return
	if not settings.values.replay:
		request_stop()
		return
	elapsed = minf(duration,elapsed+dt)
	var time := minf(at(count-1).time,at(0).time+elapsed*SPEED)
	while cursor+2<count and at(cursor+1).time<=time:
		cursor += 1
	var a := at(cursor)
	var b := at(cursor+1)
	var u := clampf((time-a.time)/maxf(.000001,b.time-a.time),0,1)
	apply_frame(a,b,u)
	if not shown_contact and time>=impact:
		shown_contact = true
		vfx.hit_quality = shot_quality
		vfx.replay_serve = shot_serve
		vfx.strike(shot_player,shot_kind,shot_speed,shot_hand,game.players[shot_player])
	var centre := (game.players[0].position+game.players[1].position)*.5
	var pan := (centre.x*.82+game.ball.position.x*.18)*.13
	var deep := maxf(maxf(game.players[0].position.z,game.players[1].position.z),minf(game.ball.position.z+maxf(0,a.ball_velocity.z)*.22,CourtBounds.LENGTH-.8))
	var travel := 1.55*(1-smoothstep(3.3,6.7,deep))-.78*smoothstep(7.1,CourtBounds.LENGTH,deep)
	var desired := camera_pose.origin+Vector3(pan,0,0)-camera_pose.basis.z*travel
	replay_camera.global_position = replay_camera.global_position.lerp(desired,1-exp(-4.5*dt))
	if elapsed>=duration:
		request_stop()

func request_stop() -> void:
	if active:
		if network_guest:
			if not skip_sent:
				skip_sent = true
				skip_requested.emit()
		else:
			cut = Cut.EXIT

func stop(covered: bool = false) -> void:
	cut = Cut.NONE
	if not covered:
		fade_level = 0
		fade.color.a = 0
	if not active:
		return
	active = false
	if rendered_replay:
		apply_frame(saved,saved,0)
	rendered_replay = false
	var visual := game.ball.get_node("Visuals") as Visuals
	visual.replaying = false
	visual.trail.clear()
	for rig: CharacterRig in rigs:
		rig.modifier.replaying = false
		rig.tree.active = true
		rig.replay_pose = false
	court_camera.make_current()
	vfx.clear()
	vfx.camera_tracking = true
	game.set_physics_process(game_process)
	game.ball.set_physics_process(ball_process)
	Engine.time_scale = previous_scale
	for p: SquashPlayer in game.players:
		p.controls.bind(p.controls.channel,p.controls.device_id)
	overlay.hide_replay()
	reset(0,0)
	playback_finished.emit()

func _exit_tree() -> void:
	if active and is_instance_valid(game) and is_instance_valid(overlay):
		stop()




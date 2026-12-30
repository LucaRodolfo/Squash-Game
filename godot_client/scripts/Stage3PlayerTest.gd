extends Node3D

const Graphics = preload("res://scripts/GraphicsPresets.gd")
const Converter = preload("res://scripts/MaterialConverter.gd")
const Camera = preload("res://scripts/CourtCamera.gd")
const Visuals = preload("res://scripts/BallVisuals.gd")
const COURTS: Array[String] = ["pro_glass", "club", "rooftop", "meadow"]
const LABELS: Array[String] = ["Pro Glass", "Club", "Rooftop", "Open Meadow"]
@export_enum("Performance", "Balanced", "Cinematic", "+Ultra") var tier: int = 2

const Channel = PlayerInputChannel.Channel
const State = SquashPlayer.State
const PLAYER = preload("res://scenes/player/SquashPlayer.tscn")
const RIG = preload("res://scenes/characters/CharacterRig.tscn")
@onready var ball: SquashBall = $SquashBall
@onready var camera: Camera = $MatchCam
@onready var hud: Label = $Overlay/HUD
var arena: Node3D
var court: int
var one: SquashPlayer
var two: SquashPlayer
var hits: int
var mph: float
var side: float = -1
var old_rate: int
var pads := Input.get_connected_joypads()
var last_axis: Dictionary[int,Vector2] = {}
var was_flying: bool
var impact_audio := preload("res://scripts/audio/AudioManager.gd").new()
const Effects = preload("res://scripts/vfx/MatchVFXManager.gd")
var effects: Effects
var guides := preload("res://scripts/BallGuides.gd").new()

func _ready() -> void:
	old_rate = Engine.physics_ticks_per_second
	Engine.physics_ticks_per_second = 240
	hud.mouse_filter = Control.MOUSE_FILTER_IGNORE
	hud.focus_mode = Control.FOCUS_NONE
	_load_court(0)
	one = spawn(0)
	var settings := SettingsManager.new()
	settings.restore()
	settings.values.graphics = tier
	settings.set_level(&"Master",settings.values.masterVolume,settings.values.masterMuted)
	settings.set_level(&"SFX",settings.values.volume,settings.values.sfxMuted)
	add_child(impact_audio)
	impact_audio.start_impacts()
	var listener := preload("res://scripts/audio/MatchAudio.gd").new()
	add_child(listener)
	listener.attach_impacts(ball,impact_audio)
	effects = preload("res://scripts/vfx/MatchVFXManager.gd").new()
	add_child(effects)
	effects.attach(ball,settings,camera)
	effects.attach_player(one)
	add_child(guides)
	guides.setup(ball,settings)
	ball.double_bounced.connect(dead)
	ball.down_before_front.connect(dead)
	ball.hit_tin.connect(dead)
	ball.went_out.connect(dead)
	Input.joy_connection_changed.connect(pad_change)
	feed()

func spawn(id: int) -> SquashPlayer:
	var p := PLAYER.instantiate() as SquashPlayer
	p.player_id = id
	p.position = Vector3(-1 if id else 0,0,CourtBounds.SHORT_Z)
	p.ball = ball
	if id:
		p.speed = 4.4
		p.sigma = .025
		(p.get_node("CharacterRig") as CharacterRig).girl = true
	p.controls.bind(Channel.KB_2 if id else Channel.KB_1)
	p.ball_struck.connect(hit)
	add_child(p)
	coverage(p)
	return p

func pad_change(_id: int,_connected: bool) -> void:
	pads = Input.get_connected_joypads()
	if one.controls.channel==Channel.GAMEPAD and not pads.has(one.controls.device_id):
		one.controls.bind(Channel.KB_1)
	if two and two.controls.channel==Channel.GAMEPAD and not pads.has(two.controls.device_id):
		two.controls.bind(Channel.KB_2)

func hit(_id: int,_shot: int,speed: float,_forehand: bool) -> void:
	hits += 1
	mph = speed/.44704
	impact_audio.hit(speed)

func dead(_p: Vector3,_wall: String = "") -> void:
	if ball.active:
		ball.active = false
		guides.clear()
		feed.call_deferred()

func feed() -> void:
	hits = 0
	side *= -1
	ball.launch(Vector3(side*.68,1.85,.06),Vector3(0,1.65,-12))

func _process(_dt: float) -> void:
	if was_flying!=camera.flying:
		was_flying = camera.flying
		one.set_physics_process(not camera.flying)
		one.set_process_input(not camera.flying)
		if not camera.flying:
			one.controls.bind(one.controls.channel,one.controls.device_id)
	hud.text = "%s   •   %s   •   %d FPS   %.2f×\n%s\n%d hits   %.1f mph   R feed   F1 camera   F3 local"%[LABELS[court],Graphics.LABELS[tier],Engine.get_frames_per_second(),Engine.time_scale,status(one),hits,mph]
	if two:
		hud.text += "\n"+status(two)

func status(p: SquashPlayer) -> String:
	var c := p.controls
	var device := "PAD %d"%c.device_id if c.channel==Channel.GAMEPAD else Channel.keys()[c.channel] as String
	var full := floori(p.stamina)
	return "%s   %s   %s   %s%s %.1f"%[device,State.keys()[p.state],PlayerInputChannel.Shot.keys()[p.kind if p.swing>=0 else c.shot_type],"▰".repeat(full),"▱".repeat(int(p.bars)-full),p.stamina]

func _input(e: InputEvent) -> void:
	if not one:
		return
	if e is InputEventJoypadButton or e is InputEventJoypadMotion:
		var p := two if two and pads.size()>0 and e.device==pads[0] else one
		if p.controls.channel==Channel.GAMEPAD and p.controls.device_id==e.device:
			return
		if e is InputEventJoypadMotion:
			var axis := int(e.axis)
			if axis<4:
				var key := e.device*2+int(axis/2.0)
				var v := Vector2(Input.get_joy_axis(e.device,axis & ~1),Input.get_joy_axis(e.device,axis | 1))
				v = v.normalized()*clampf((v.length()-.15)/.85,0,1)
				var prev: Vector2 = last_axis.get(key,Vector2.ZERO)
				last_axis[key] = v
				if v.length()<=.08 or prev.distance_to(v)<=.025:
					return
			elif e.axis_value<=.5:
				return
		elif not e.pressed:
			return
		p.controls.bind(Channel.GAMEPAD,e.device)
	if e is InputEventMouseButton and e.pressed and one.controls.channel!=Channel.KB_1:
		one.controls.bind(Channel.KB_1)
		one.controls.event(e)
	if not e is InputEventKey or not e.pressed or e.echo:
		return
	match e.keycode:
		KEY_1,KEY_2,KEY_3,KEY_4:
			_load_court(e.keycode-KEY_1)
		KEY_R:
			feed()
		KEY_C:
			var old := one.get_node("CharacterRig") as CharacterRig
			var rig := RIG.instantiate() as CharacterRig
			rig.girl = not old.girl
			old.free()
			one.add_child(rig)
			coverage(one)
		KEY_G:
			tier = (tier+1)%4
			guides.prefs.values.graphics = tier
			Graphics.apply($World,$Key,$Spot,tier,court)
			Graphics.arena_finish(arena,tier,court)
		KEY_T,KEY_F2:
			Engine.time_scale = .25 if Engine.time_scale==1 else 1
		KEY_F3:
			if two:
				two.queue_free()
				two = null
			else:
				two = spawn(1)
				if pads.size()>0:
					if one.controls.channel==Channel.GAMEPAD and one.controls.device_id==pads[0]:
						one.controls.bind(Channel.KB_1)
					two.controls.bind(Channel.GAMEPAD,pads[0])
		KEY_F4:
			if one.dive<0 and one.swing<0 and not one.lunging:
				one.state = State.CELEBRATE
		KEY_SHIFT,KEY_CTRL,KEY_A,KEY_D,KEY_W,KEY_S,KEY_Q,KEY_E,KEY_F,KEY_SPACE,KEY_LEFT,KEY_RIGHT,KEY_UP,KEY_DOWN,KEY_ENTER,KEY_SLASH,KEY_COMMA,KEY_PERIOD:
			var right: bool = e.location==KEY_LOCATION_RIGHT or e.keycode in [KEY_LEFT,KEY_RIGHT,KEY_UP,KEY_DOWN,KEY_ENTER,KEY_SLASH,KEY_COMMA,KEY_PERIOD]
			var p := two if right else one
			if p and p.controls.channel==Channel.GAMEPAD:
				p.controls.bind(Channel.KB_2 if right else Channel.KB_1)
				p.controls.event(e)

func _exit_tree() -> void:
	Engine.physics_ticks_per_second = old_rate
	Engine.time_scale = 1
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
func _load_court(index: int) -> void:
	if arena:
		arena.free()
	court = index
	coverage(one)
	coverage(two)
	var packed := load("res://assets/courts/court_%s.glb" % COURTS[index]) as PackedScene
	arena = packed.instantiate() as Node3D
	arena.position.z = CourtBounds.LENGTH / 2
	$CourtWrapper.add_child(arena)
	Converter.convert(arena, court >= 2, false, false)
	(ball.get_node("Visuals") as Visuals).set_court(court)
	(ball.get_node("Visuals/Trail") as BallRibbon).tier = tier
	Graphics.apply($World, $Key, $Spot, tier, court)
	Graphics.arena_finish(arena,tier,court)


func coverage(p: SquashPlayer) -> void:
	if p:
		for node: Node in p.find_children("*","MeshInstance3D",true,false):
			var mesh := node as MeshInstance3D
			mesh.set_instance_shader_parameter("meadow",court==3)
			mesh.set_instance_shader_parameter("rooftop",court==2)

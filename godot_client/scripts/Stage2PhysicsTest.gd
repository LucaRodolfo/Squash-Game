extends Node3D

const Graphics = preload("res://scripts/GraphicsPresets.gd")
const Converter = preload("res://scripts/MaterialConverter.gd")
const Camera = preload("res://scripts/CourtCamera.gd")
const Visuals = preload("res://scripts/BallVisuals.gd")
const COURTS: Array[String] = ["pro_glass", "club", "rooftop", "meadow"]
const LABELS: Array[String] = ["Pro Glass", "Club", "Rooftop", "Open Meadow"]
@export_enum("Performance", "Balanced", "Cinematic", "+Ultra") var tier: int = 2
@onready var ball: SquashBall = $SquashBall
@onready var camera: Camera = $MatchCam
@onready var hud: Label = $Overlay/HUD
@onready var preview: MeshInstance3D = $Preview
var arena: Node3D
var court: int
var last := "READY"
var arc := ImmediateMesh.new()
var ink := StandardMaterial3D.new()

func _ready() -> void:
	ink.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	ink.albedo_color = Color("ff962c")
	preview.mesh = arc
	preview.hide()
	ball.hit_front_wall.connect(func(_p: Vector3, _n: float) -> void: last = "FRONT WALL")
	ball.hit_side_wall.connect(func(_p: Vector3, side: int, _n: float) -> void: last = "LEFT WALL" if side < 0 else "RIGHT WALL")
	ball.hit_back_wall.connect(func(_p: Vector3, _n: float) -> void: last = "BACK WALL")
	ball.hit_tin.connect(func(_p: Vector3) -> void: last = "TIN")
	ball.bounced_floor.connect(func(_p: Vector3, _i: int, _n: float) -> void: last = "FLOOR")
	ball.went_out.connect(func(_p: Vector3, wall: String) -> void: last = "OUT / " + wall.to_upper())
	ball.rolling_nick_triggered.connect(func(_p: Vector3) -> void: last = "ROLLING NICK")
	ball.double_bounced.connect(func(_p: Vector3) -> void: last = "DOUBLE BOUNCE")
	ball.down_before_front.connect(func(_p: Vector3) -> void: last = "DOWN BEFORE FRONT")
	ball.reset_ball(ShotPresets.T)
	_load_court(0)
	if "--verify-stage2" in OS.get_cmdline_user_args():
		for i: int in range(1, 4):
			_load_court(i)
		preview.show()
		_fire(ShotPresets.NICK)
		print("Stage 2 loaded all four courts and preview")

func _load_court(index: int) -> void:
	if arena:
		arena.free()
	court = index
	var packed := load("res://assets/courts/court_%s.glb" % COURTS[index]) as PackedScene
	arena = packed.instantiate() as Node3D
	arena.position.z = CourtBounds.LENGTH / 2
	$CourtWrapper.add_child(arena)
	Converter.convert(arena, court >= 2, false, false)
	(ball.get_node("Visuals") as Visuals).set_court(court)
	Graphics.apply($World, $Key, $Spot, tier, court)
	Graphics.arena_finish(arena,tier,court)

func _process(_delta: float) -> void:
	var speed := ball.velocity.length()
	hud.text = "%s   /   %.2fx   /   %s\n%.1f mph    %.2f m/s    %.2f m\n%d bounces    %s\n1–4 courts   V arc   B / Space speed\nF1 camera   Backspace reset" % [
		LABELS[court], Engine.time_scale, "FLY" if camera.flying else "MATCH",
		speed / 0.44704, speed, ball.position.y, ball.bounce_count, last]

func _draw_arc() -> void:
	arc.clear_surfaces()
	if preview.visible and ball.active:
		arc.surface_begin(Mesh.PRIMITIVE_LINE_STRIP, ink)
		arc.surface_add_vertex(ball.position)
		for p: Vector3 in ball.predict_trajectory(720, SquashBall.DT):
			arc.surface_add_vertex(p)
		arc.surface_end()

func _fire(v: Vector3, origin: Vector3 = ShotPresets.T) -> void:
	ball.launch(origin, v)
	last = "LAUNCH"
	_draw_arc()

func _click(pixel: Vector2) -> void:
	var eye := camera.project_ray_origin(pixel)
	var ray := camera.project_ray_normal(pixel)
	var closest := INF
	for plane: Plane in [Plane(Vector3.BACK, 0), Plane(Vector3.RIGHT, 3.2), Plane(Vector3.LEFT, 3.2)]:
		var hit: Variant = plane.intersects_ray(eye, ray)
		if hit == null:
			continue
		var point: Vector3 = hit
		if absf(point.x) <= 3.2001 and point.z >= -0.0001 and point.z <= CourtBounds.LENGTH and point.y >= 0 and point.y <= CourtBounds.CEILING:
			closest = minf(closest, eye.distance_to(point))
	if closest < INF:
		_fire(ball.aim_at_point(ShotPresets.T, eye + ray * closest, 29))

func _input(event: InputEvent) -> void:
	if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT and not camera.flying:
		_click(event.position)
	if not event is InputEventKey or not event.pressed or event.echo:
		return
	var key := event as InputEventKey
	if camera.flying and key.keycode in [KEY_Q, KEY_W, KEY_E]:
		return
	match key.keycode:
		KEY_1, KEY_2, KEY_3, KEY_4: _load_court(key.keycode - KEY_1)
		KEY_Q: _fire(ShotPresets.DRIVE, ShotPresets.RAIL)
		KEY_W: _fire(ShotPresets.CROSS)
		KEY_E: _fire(ShotPresets.BOAST)
		KEY_R: _fire(ShotPresets.LOB)
		KEY_T:
			if key.shift_pressed:
				_fire(ball.aim_at_point(ShotPresets.T, Vector3(0, 0.25, 0), 15))
			else:
				_fire(ShotPresets.DROP)
		KEY_Y: _fire(ShotPresets.NICK)
		KEY_V:
			preview.visible = not preview.visible
			_draw_arc()
		KEY_B, KEY_SPACE:
			Engine.time_scale = 0.25 if Engine.time_scale == 1 else 1.0
			get_viewport().set_input_as_handled()
		KEY_BACKSPACE:
			ball.reset_ball(ShotPresets.T)
			last = "READY"
			_draw_arc()

func _exit_tree() -> void:
	Engine.time_scale = 1
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE

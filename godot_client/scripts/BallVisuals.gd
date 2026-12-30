extends Node3D

@onready var ball: SquashBall = get_parent() as SquashBall
@onready var trail: BallRibbon = $Trail
@onready var ring: MeshInstance3D = $Impact
@onready var shadow: MeshInstance3D = $Shadow
var paint := StandardMaterial3D.new()
var shade := ShaderMaterial.new()
var outline := MeshInstance3D.new()
var edge := StandardMaterial3D.new()
var pulse := StandardMaterial3D.new()
var age: float = 1
var external_impacts := false
var replaying := false
var match_manager: MatchManager
var replay_velocity := Vector3.ZERO
var tint := Color("0b0d18")

func _ready() -> void:
	$Ball.material_override = paint
	outline.name = "BallKeyline"
	outline.mesh = $Ball.mesh
	outline.material_override = edge
	outline.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(outline)
	edge.cull_mode = BaseMaterial3D.CULL_FRONT
	edge.render_priority = 39
	paint.render_priority = 40
	pulse.render_priority = 34
	pulse.cull_mode = BaseMaterial3D.CULL_DISABLED
	for mat: StandardMaterial3D in [paint, edge, pulse]:
		mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		mat.depth_draw_mode = BaseMaterial3D.DEPTH_DRAW_DISABLED
	shade.shader = preload("res://shaders/court_marker.gdshader")
	shade.render_priority = 28
	shade.set_shader_parameter("target",false)
	shade.set_shader_parameter("soft_shadow",true)
	shadow.material_override = shade
	ring.material_override = pulse
	ball.cleared.connect(_clear)
	ball.hit_front_wall.connect(func(p: Vector3, _n: float) -> void: _flash(p, Vector3.BACK, Color.CYAN, _n))
	ball.hit_back_wall.connect(func(p: Vector3, _n: float) -> void: _flash(p, Vector3.FORWARD, Color.CYAN, _n))
	ball.hit_side_wall.connect(func(p: Vector3, side: int, _n: float) -> void: _flash(p, Vector3.LEFT * side, Color.CYAN, _n))
	ball.bounced_floor.connect(func(p: Vector3, _i: int, _n: float) -> void: _flash(p, Vector3.UP, Color.CYAN, _n))
	ball.hit_tin.connect(func(p: Vector3) -> void: _flash(p, Vector3.BACK, Color.TOMATO))
	ball.rolling_nick_triggered.connect(func(p: Vector3) -> void: _nick(p))

func set_court(court: int) -> void:
	var meadow := court==3
	tint = Color("0b0d18")
	edge.albedo_color = Color("fff2a8") if court>=2 else Color("daf3ff")
	$Ball.scale = Vector3.ONE*(1.2 if meadow else 1.0)
	outline.scale = $Ball.scale*1.52
	trail.outdoor = court>=2

func _clear() -> void:
	if not ball.continuous_launch:
		trail.clear()
	ring.hide()
	age = 1

func _nick(p: Vector3) -> void:
	trail.nick_until = trail.age+.19
	_flash(p,Vector3.UP,Color.GOLD,0)

func _flash(p: Vector3, normal: Vector3, color: Color = Color.CYAN, _speed: float = -1.0) -> void:
	trail.sample(ball.get_parent_node_3d().to_global(p))
	if external_impacts:
		return
	age = 0
	ring.global_position = ball.get_parent_node_3d().to_global(p)
	ring.quaternion = Quaternion(Vector3.UP, normal)
	pulse.albedo_color = color
	ring.show()

func _process(delta: float) -> void:
	var height := maxf(0, ball.position.y)
	var contact := 1.0-smoothstep(0,.42,height) if trail.tier==3 else 0.0
	shadow.position.y = .016 - height
	shadow.scale = Vector3.ONE * (1 + .55 * height + .45 * contact)
	shade.set_shader_parameter("tint",Color(0,0,0,maxf(.08,.42+.16*contact-height*.1)))
	trail.update_ribbon(delta,ball.global_position,ball.heat,replaying or (ball.active and (match_manager==null or match_manager.live())))
	age += delta / 0.22
	ring.visible = age < 1
	if ring.visible:
		ring.scale = Vector3.ONE * (0.6 + 1.9 * age)
		pulse.albedo_color.a = 1 - age
	paint.albedo_color = tint.lerp(Color.WHITE, maxf(0, 1 - age * 4))

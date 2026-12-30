extends Node3D

const Graphics = preload("res://scripts/GraphicsPresets.gd")
const Converter = preload("res://scripts/MaterialConverter.gd")
const Camera = preload("res://scripts/CourtCamera.gd")
const Visuals = preload("res://scripts/BallVisuals.gd")
const COURTS: Array[String] = ["pro_glass", "club", "rooftop", "meadow"]
const LABELS: Array[String] = ["Pro Glass", "Club", "Rooftop", "Open Meadow"]
@export_enum("Performance", "Balanced", "Cinematic", "+Ultra") var tier: int = 2

var arena: Node3D
var court: int
var one: SquashPlayer
var two: SquashPlayer
@onready var ball: SquashBall = $SquashBall

var atmosphere := preload("res://scripts/vfx/ArenaAtmosphere.gd").new()
var guides := preload("res://scripts/BallGuides.gd").new()

var match_manager: MatchManager
var toss_glint := MeshInstance3D.new()
var glint_material := StandardMaterial3D.new()

func attach_guides(settings: SettingsManager,manager: MatchManager) -> void:
	match_manager = manager
	# A thin, camera-facing glint travels with the toss. Keep the shadow,
	# impact ring and flame independent, including during replay.
	var ring := TorusMesh.new()
	ring.inner_radius = .071
	ring.outer_radius = .087
	ring.rings = 32
	ring.ring_segments = 6
	glint_material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	glint_material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	glint_material.render_priority = 41
	glint_material.no_depth_test = true
	toss_glint.mesh = ring
	toss_glint.material_override = glint_material
	toss_glint.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	toss_glint.hide()
	ball.add_child(toss_glint)
	add_child(guides)
	guides.setup(ball,settings,manager)

func _process(_dt: float) -> void:
	if not match_manager:
		return
	toss_glint.visible = match_manager.state==MatchManager.State.SERVE_SETUP and match_manager.serve_phase==SquashPlayer.ServePhase.SERVE_TOSS
	if toss_glint.visible:
		var t := match_manager.toss
		var cam := get_viewport().get_camera_3d()
		toss_glint.global_basis = cam.global_basis*Basis(Vector3.RIGHT,PI*.5)
		toss_glint.scale = Vector3.ONE*(.78+.84*t)
		glint_material.albedo_color = Color(1.45,1.28,.48,.94*(1.0-smoothstep(.34,.93,t)))

func configure(settings: SettingsManager) -> void:
	$MatchCam.make_current()
	$MatchCam.set_process_input(false)
	tier = settings.values.graphics
	if not atmosphere.is_inside_tree():
		add_child(atmosphere)
	_load_court(settings.values.court)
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
	atmosphere.configure(tier,court)
	Graphics.arena_finish(arena,tier,court)


func coverage(p: SquashPlayer) -> void:
	if p:
		if p.player_id==0:
			one = p
		else:
			two = p
		for node: Node in p.find_children("*","MeshInstance3D",true,false):
			var mesh := node as MeshInstance3D
			mesh.set_instance_shader_parameter("meadow",court==3)
			mesh.set_instance_shader_parameter("rooftop",court==2)

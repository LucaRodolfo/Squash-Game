extends Node3D

const Shot = PlayerInputChannel.Shot
const MARKER: Shader = preload("res://shaders/court_marker.gdshader")
const BANDS: Shader = preload("res://shaders/floor_bands.gdshader")
var bands: MeshInstance3D
var landing: MeshInstance3D
var reticle: MeshInstance3D
var feet: Array[MeshInstance3D] = []
var band_material: ShaderMaterial
var next_check := 0.0
var last_player := -1
var reduce_motion := DisplayServer.accessibility_should_reduce_animation()>0

func _ready() -> void:
	bands = marker("ReachAndLunge",4.12,30,BANDS)
	band_material = bands.material_override as ShaderMaterial
	band_material.set_shader_parameter("bounds",Vector2(CourtBounds.WIDTH*.5,CourtBounds.LENGTH))
	landing = marker("Landing",.63*.84,32)
	color(landing,Color("ffdd44"))
	reticle = marker("WallTarget",.68,33)
	(reticle.material_override as ShaderMaterial).set_shader_parameter("wall_target",true)
	for i: int in 2:
		var foot := marker("ServeFoot%d"%i,.16,31)
		(foot.material_override as ShaderMaterial).set_shader_parameter("target",false)
		feet.append(foot)
	clear()

func marker(label: String, size: float, priority: int, shader: Shader = MARKER) -> MeshInstance3D:
	var mesh := MeshInstance3D.new()
	mesh.name = label
	var plane := PlaneMesh.new()
	plane.size = Vector2.ONE*size
	mesh.mesh = plane
	var mat := ShaderMaterial.new()
	mat.shader = shader
	mat.render_priority = priority
	mesh.material_override = mat
	mesh.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(mesh)
	return mesh

func color(mesh: MeshInstance3D, tint: Color) -> void:
	(mesh.material_override as ShaderMaterial).set_shader_parameter("tint",tint)

func clear() -> void:
	for child: Node in get_children():
		(child as MeshInstance3D).hide()
	next_check = 0
	last_player = -1

func show_landing(p: Vector3) -> void:
	landing.position = Vector3(p.x,.022,p.z)
	landing.show()

func serve_feet(p: SquashPlayer, box: int) -> void:
	var offset := Vector3(cos(p.face),0,sin(p.face))*.2
	for i: int in 2:
		var foot := feet[i]
		var pos := p.position + offset*(2*i-1)
		var x := pos.x*box
		var legal := x-.08>CourtBounds.WIDTH*.5-CourtBounds.BOX and x+.08<=CourtBounds.WIDTH*.5
		legal = legal and pos.z-.08>CourtBounds.SHORT_Z and pos.z+.08<CourtBounds.SHORT_Z+CourtBounds.BOX
		color(foot,Color(Color("38e07b" if legal else "e5484d"),.9))
		foot.position = Vector3(pos.x,.024,pos.z)
		foot.show()

func aim(c: PlayerInputChannel) -> void:
	var point := c.target
	var side := absf(point.x)>=CourtBounds.HIGH.x-.001
	var normal := Vector3.LEFT*signf(point.x) if side else Vector3.BACK if point.z<CourtBounds.LENGTH*.5 else Vector3.FORWARD
	reticle.position = point
	reticle.quaternion = Quaternion(Vector3.UP,normal)
	color(reticle,Color("58ff9a" if c.shot_type==Shot.DROP else "ffdb4d" if c.shot_type==Shot.LOB else "72f4ff"))
	reticle.show()

func rally(p: SquashPlayer, ball: SquashBall, turn: bool, opacity: float, dt: float) -> void:
	bands.visible = opacity>0
	if not bands.visible:
		next_check = 0
		return
	bands.position = Vector3(p.position.x,.018,p.position.z)
	var playable := turn and ball.is_visible_in_tree() and ball.active and ball.bounce_count<2
	var ready_hit := playable and ball.reached_front and ball.position.y>=CourtBounds.LOW.y and ball.position.y<=2.35 and p.flat(p.position-ball.position).length()<=1.3
	band_material.set_shader_parameter("ready_hit",float(ready_hit))
	band_material.set_shader_parameter("intensity",opacity)
	band_material.set_shader_parameter("boost",0.0 if reduce_motion else smoothstep(0,p.cut_duration,p.cut))
	next_check -= dt
	if not playable or p.dive>=0 or p.lunging or p.lunge_cd>0 or p.stamina<p.lunge_cost:
		band_material.set_shader_parameter("available",0.0)
		next_check = 0
	elif next_check<=0 or last_player!=p.player_id:
		band_material.set_shader_parameter("available",float(p.lunge_target(true)!=Vector2.INF))
		next_check = 1.0/30
	last_player = p.player_id

class_name BallRibbon
extends MeshInstance3D

const CAPACITY := 72
const SHOT_STYLES: Array[int] = [0,3,1,2]
const TINTS: Array[Color] = [Color("#429aff"),Color("#54ffe5"),Color("#acdfff"),Color("#b05bff"),Color("#ff5017"),Color("#62c8ff"),Color("#20deff"),Color("#6285ff")]
var points := PackedVector4Array()
@export_range(.1, 5, .05) var flame_max_length: float = 2.4
@export_range(.01, .2, .005) var flame_max_radius: float = .075
var flame_length := 0.0
var flame_radius := 0.0
var count := 0
var age := 0.0
var nick_until := 0.0
var style := 0
var tier := 2
var outdoor := false
var material := ShaderMaterial.new()

func _ready() -> void:
	points.resize(CAPACITY)
	var vertices := PackedVector3Array()
	var uv := PackedVector2Array()
	var indices := PackedInt32Array()
	for i: int in CAPACITY:
		for j: int in 5:
			vertices.append(Vector3.ZERO)
			uv.append(Vector2(i,j))
			if i<CAPACITY-1 and j<4:
				var a := i*5+j
				indices.append_array(PackedInt32Array([a,a+1,a+5,a+1,a+6,a+5]))
	var arrays: Array = []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = vertices
	arrays[Mesh.ARRAY_TEX_UV] = uv
	arrays[Mesh.ARRAY_INDEX] = indices
	var surface := ArrayMesh.new()
	surface.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES,arrays)
	mesh = surface
	material.shader = preload("res://shaders/ball_ribbon.gdshader")
	material.render_priority = 29
	material_override = material
	custom_aabb = AABB(Vector3(-20,-20,-20),Vector3(40,40,40))
	top_level = true
	global_transform = Transform3D.IDENTITY
	cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	hide()

func clear() -> void:
	count = 0
	style = 0
	flame_length = 0
	flame_radius = 0
	nick_until = 0
	hide()

func strike(p: Vector3,v: Vector3,kind: int,serve: bool) -> void:
	var x := p.x+v.x*p.z/maxf(1,-v.z)
	style = 5 if serve else SHOT_STYLES[clampi(kind,0,3)]
	if style==0:
		style = 7 if absf(x-p.x)>2.6 else 6 if absf(x)>2.5 else 0
	nick_until = 0
	sample(p)

# w stores distance behind the head in metres, independent of playback speed.
func sample(p: Vector3) -> void:
	var step := 0.0
	if count>0:
		step = Vector3(points[0].x,points[0].y,points[0].z).distance_to(p)
		if step<.002:
			return
	count = mini(count+1,CAPACITY)
	for i: int in range(count-1,0,-1):
		var previous := points[i-1]
		previous.w += step
		points[i] = previous
	points[0] = Vector4(p.x,p.y,p.z,0)

func update_ribbon(dt: float,p: Vector3,heat: float,live: bool) -> void:
	age += dt
	if not live or heat<=0:
		clear()
		return
	sample(p)
	flame_length = flame_max_length*heat
	flame_radius = flame_max_radius*sqrt(heat)
	while count>2 and points[count-2].w>=flame_length:
		count -= 1
	visible = count>=2
	if not visible:
		return
	material.set_shader_parameter("points",points)
	material.set_shader_parameter("count",count)
	material.set_shader_parameter("clock",age)
	material.set_shader_parameter("flame_length",flame_length)
	material.set_shader_parameter("radius",flame_radius)
	material.set_shader_parameter("heat",heat)
	material.set_shader_parameter("nick",clampf((nick_until-age)/.19,0,1))
	material.set_shader_parameter("contrast",1.22 if outdoor else 1.0)

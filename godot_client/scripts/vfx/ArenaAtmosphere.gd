extends Node3D

const COUNTS: Array[int] = [0,64,240,560]
var dust := MultiMeshInstance3D.new()
var shafts := MultiMeshInstance3D.new()
var time := 0.0
var tier := -1
var court := -1

func _ready() -> void:
	dust.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	shafts.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(dust)
	add_child(shafts)

func configure(rank: int,index: int) -> void:
	if tier==rank and court==index:
		return
	tier = rank
	court = index
	var material := StandardMaterial3D.new()
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	material.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	material.albedo_color = Color("ffeb93") if court==3 else Color("b8deff")
	material.albedo_color.a = .17 if court==3 else .11
	var mesh := QuadMesh.new()
	var size := .018 if court==3 else .012
	mesh.size = Vector2.ONE*size
	mesh.material = material
	var instances := MultiMesh.new()
	instances.transform_format = MultiMesh.TRANSFORM_3D
	instances.mesh = mesh
	instances.instance_count = COUNTS[rank]
	for i: int in instances.instance_count:
		var p := Vector3(11*(fposmod(i*.618034,1)-.5),7*fposmod(i*.414214,1),12*fposmod(i*.73205,1))
		instances.set_instance_transform(i,Transform3D(Basis.IDENTITY,p))
	dust.multimesh = instances
	var beam := CylinderMesh.new()
	beam.top_radius = .52 if court==2 else .14
	beam.bottom_radius = 1.7
	beam.height = 1
	beam.radial_segments = 24
	beam.rings = 1
	beam.cap_top = false
	beam.cap_bottom = false
	var beam_material := ShaderMaterial.new()
	beam_material.shader = preload("res://shaders/court_shaft.gdshader")
	beam_material.set_shader_parameter("beam_color",Color(1,.88,.56) if court in [1,3] else Color(.71,.86,1.0))
	beam_material.set_shader_parameter("source_radius",beam.top_radius)
	beam_material.set_shader_parameter("end_radius",beam.bottom_radius)
	beam_material.set_shader_parameter("strength",.32 if court==2 else .17 if court==0 else .015)
	beam.material = beam_material
	var lights := MultiMesh.new()
	lights.transform_format = MultiMesh.TRANSFORM_3D
	lights.mesh = beam
	lights.instance_count = 4 if rank==3 else 0
	for i: int in lights.instance_count:
		var s := 1.0 if i%2 else -1.0
		var start := Vector3(s*1.62,6.09,1.67 if i<2 else 7.23)
		var end := Vector3(start.x,.0,start.z)
		if court==0:
			start = Vector3(s*3.72,5.86,-.15 if i<2 else 4.37)
			end = start+Vector3(-s*2.8,-5.88,2.55)
		elif court==2:
			start = Vector3(s*5.39,6.01,-1.03 if i<2 else 10.8)
			end = Vector3(s*1.3,0,4.875)
		elif court==3:
			start += Vector3(3,1,1)
		var axis := start-end
		var basis := Basis(Quaternion(Vector3.UP,axis.normalized())).scaled_local(Vector3(1,axis.length(),1))
		lights.set_instance_transform(i,Transform3D(basis,(start+end)*.5))
	shafts.multimesh = lights

func _process(dt: float) -> void:
	time += dt
	dust.position = Vector3(.32*sin(time*.32),.45*sin(time*.23),.23*cos(time*.5))


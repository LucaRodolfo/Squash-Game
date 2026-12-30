extends SceneTree

const LookDev = preload("res://scripts/LookDev.gd")
const SCENE: PackedScene = preload("res://scenes/Stage1LookDev.tscn")
const HALF := CourtBounds.WIDTH/2.0
const SHORT := CourtBounds.SHORT_Z
const BOX := CourtBounds.BOX
const STRIPE := CourtBounds.LINE
const LENGTH := CourtBounds.LENGTH
const EPS := .0002

var errors := 0

func _initialize() -> void:
	call_deferred("run")

func check(valid: bool, message: String) -> void:
	if not valid:
		push_error(message)
		errors += 1

func check_floor_lines(lines: MeshInstance3D) -> void:
	var expected: Array[Rect2] = [
		Rect2(-HALF,SHORT-STRIPE,2*HALF,STRIPE),
		Rect2(-STRIPE/2,SHORT,STRIPE,LENGTH-SHORT),
		Rect2(-HALF+BOX,SHORT,STRIPE,BOX),
		Rect2(HALF-BOX-STRIPE,SHORT,STRIPE,BOX),
		Rect2(-HALF,SHORT+BOX,BOX+STRIPE,STRIPE),
		Rect2(HALF-BOX-STRIPE,SHORT+BOX,BOX+STRIPE,STRIPE)]
	var totals := PackedFloat64Array()
	totals.resize(expected.size())
	var faces := lines.mesh.get_faces()
	for i: int in range(0,faces.size(),3):
		var pts := PackedVector2Array()
		for k: int in 3:
			var point := lines.to_global(faces[i+k])
			if absf(point.y-.002)<EPS:
				pts.append(Vector2(point.x,point.z))
		if pts.is_empty():
			continue
		check(pts.size()==3,"Nonplanar floor marking")
		var matched := false
		for j: int in expected.size():
			var r := expected[j].grow(EPS)
			if r.has_point(pts[0]) and r.has_point(pts[1]) and r.has_point(pts[2]):
				totals[j] += absf((pts[1]-pts[0]).cross(pts[2]-pts[0]))*.5
				matched = true
				break
		check(matched,"Unexpected marking at %s"%[pts])
	for i: int in expected.size():
		check(absf(totals[i]-expected[i].get_area())<.001,"Stripe %d area %.6f m²"%[i,totals[i]])

func run() -> void:
	var stage := SCENE.instantiate() as LookDev
	root.add_child(stage)
	for i: int in LookDev.COURTS.size():
		stage.court = i
		stage.load_court()
		var arena := stage.arena
		var camera := stage.get_node("MatchCam") as Camera3D
		check(camera.position.is_equal_approx(Vector3(0,5,16.05)),"Camera moved")
		check(stage.body.position.is_equal_approx(Vector3(0,0,SHORT)),"Spawn moved")
		check(arena.position==Vector3(0,0,LENGTH/2),"Court origin changed")
		check(arena.find_children("*","CollisionObject3D",true,false).is_empty(),"Unexpected physics geometry")
		var floor_mesh := arena.get_node("COURT_Floor") as MeshInstance3D
		var bounds := floor_mesh.global_transform*floor_mesh.get_aabb()
		check(bounds.position.distance_to(Vector3(-HALF,0,0))<EPS and bounds.end.distance_to(Vector3(HALF,0,LENGTH))<EPS,"Floor bounds")
		for label: String in ["COURT_SideWalls","COURT_FrontWall","COURT_GlassBack"]:
			var m := arena.get_node(label) as MeshInstance3D
			for v: Vector3 in m.mesh.get_faces():
				var p := m.to_global(v)
				if label=="COURT_SideWalls":
					check(absf(absf(p.x)-HALF)<EPS,"Side wall moved")
				else:
					check(absf(p.z-(LENGTH if label=="COURT_GlassBack" else 0.0))<EPS,"End wall moved")
		var floor_mat := floor_mesh.get_surface_override_material(0) as ShaderMaterial
		check(floor_mat.get_shader_parameter("normal_texture") is Texture2D,"Missing normals")
		check(floor_mat.get_shader_parameter("orm") is Texture2D,"Missing packed surface map")
		check_floor_lines(arena.get_node("COURT_Lines") as MeshInstance3D)
		print(LookDev.COURTS[i]," bounds, lines, materials and transforms checked")
	print("Court asset failures ",errors)
	quit(1 if errors else 0)

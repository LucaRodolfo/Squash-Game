@tool
extends RefCounted

# Author the planting once at import. Four opaque batches, no CPU updates,
# transparent cards, per-plant nodes, shadow passes or gameplay collisions.
const FLOWERS: Shader = preload("res://shaders/meadow/wildflowers.gdshader")
const MeadowBatch = preload("res://scripts/meadow/MeadowBatch.gd")
enum Shape { GRASS, POPPY, DAISY, LUPINE }
enum Species { RED, GOLD, WHITE, PINK, VIOLET, BLUE }
const SHAPES: Array[int] = [Shape.POPPY, Shape.DAISY, Shape.DAISY, Shape.POPPY, Shape.LUPINE, Shape.LUPINE]
const COLORS: Array[Color] = [
	Color("eb5134"), Color("ffbf1f"), Color("fffde0"),
	Color("fa82a5"), Color("aa59ce"), Color("6672c9")
]
# Ellipses in front-wall coordinates (x, z, half-width, half-depth).
# The first row of each bed can spill into the next as the grade changes.
const BEDS: Array[Vector4] = [
	Vector4(-7.4,6.99,1.65,1.05), Vector4(8.2,4.12,2.29,1.28), Vector4(-11.35,-3.36,4.52,1.72),
	Vector4(-8.1,2.2,2.55,1.48), Vector4(-6.9,-4.6,3.54,1.69), Vector4(5.3,-6.5,5.8,1.95),
	Vector4(-6.32,8.9,1.3,1.23), Vector4(6.8,6.96,1.62,1.54), Vector4(7.91,-.81,2.36,1.42),
	Vector4(2.74,-2.38,2.72,1.34), Vector4(-10.38,-.17,2.47,1.04), Vector4(-3.4,-7.75,3.89,1.61),
	Vector4(-2.79,-2.23,2.67,1.03), Vector4(11.26,1.69,2.34,1.38), Vector4(13.78,-7.85,4.26,1.29),
	Vector4(-7.1,4.95,1.77,1.08), Vector4(10.68,-3.23,4.17,1.57), Vector4(-14.,2.13,2.38,1.52),
	Vector4(-6.71,-.35,1.32,1.21), Vector4(2.2,-5.5,1.98,1.21), Vector4(16.3,-1.21,1.82,1.91),
	Vector4(-12.23,6.32,3.39,1.14), Vector4(10.25,8.25,3.18,1.56), Vector4(3.14,13.68,5.18,1.92),
	Vector4(-5.19,13.5,3.19,1.72), Vector4(-12.56,-8.69,3.82,1.49), Vector4(10.86,11.73,2.9,1.6),
]
const SPECIES: Array[int] = [
	Species.RED, Species.RED, Species.RED,
	Species.GOLD, Species.GOLD, Species.GOLD,
	Species.WHITE, Species.WHITE, Species.WHITE,
	Species.WHITE, Species.WHITE, Species.WHITE,
	Species.PINK, Species.PINK, Species.PINK,
	Species.VIOLET, Species.VIOLET, Species.VIOLET,
	Species.BLUE, Species.BLUE, Species.BLUE,
	Species.GOLD, Species.PINK, Species.WHITE,
	Species.VIOLET, Species.GOLD, Species.BLUE
]
var _rng: RandomNumberGenerator = RandomNumberGenerator.new()


class Batch:
	var vertices: PackedVector3Array = PackedVector3Array()
	var colors: PackedColorArray = PackedColorArray()
	var placements: PackedFloat32Array = PackedFloat32Array()

	func tri(a: Vector3, b: Vector3, c: Vector3, color: Color) -> void:
		vertices.append_array(PackedVector3Array([a,b,c]))
		colors.append_array(PackedColorArray([color,color,color]))

	func emit(scene: Node, label: String, material: ShaderMaterial) -> void:
		var arrays: Array = []
		arrays.resize(Mesh.ARRAY_MAX)
		arrays[Mesh.ARRAY_VERTEX] = vertices
		arrays[Mesh.ARRAY_COLOR] = colors
		var mesh: ArrayMesh = ArrayMesh.new()
		mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
		mesh.surface_set_material(0, material)
		var plants: MultiMesh = MultiMesh.new()
		plants.transform_format = MultiMesh.TRANSFORM_3D
		plants.use_custom_data = true
		plants.mesh = mesh
		var group: MeadowBatch = MeadowBatch.new()
		group.placements = placements
		group.name = label
		group.multimesh = plants
		group.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		group.extra_cull_margin = 0.12
		scene.add_child(group)
		group.owner = scene


var _batches: Array[Batch] = [Batch.new(),Batch.new(),Batch.new(),Batch.new()]


func plant(scene: Node) -> void:
	_rng.seed = 640975
	_tuft(_batches[Shape.GRASS])
	_bloom(_batches[Shape.POPPY], false)
	_bloom(_batches[Shape.DAISY], true)
	_spike(_batches[Shape.LUPINE])
	var ground: MeshInstance3D = scene.get_node("ARENA_Hills") as MeshInstance3D
	var faces: PackedVector3Array = ground.mesh.get_faces()
	for i: int in range(0,faces.size(),3):
		var a: Vector3 = faces[i]
		if absf(a.x) < 19.0 and absf(a.z) < 16.0:
			_scatter(a, faces[i+1]-a, faces[i+2]-a)
	var material: ShaderMaterial = ShaderMaterial.new()
	material.shader = FLOWERS
	for i: int in _batches.size():
		var label: String = String(Shape.keys()[i]).capitalize()
		_batches[i].emit(scene, label, material)


func _scatter(a: Vector3, ab: Vector3, ac: Vector3) -> void:
	var area: float = absf(ab.cross(ac).y)*0.5
	var samples: int = int(area*52.0 + _rng.randf())
	for i: int in samples:
		var u: float = _rng.randf()
		var v: float = _rng.randf()
		if u+v > 1.0:
			u = 1.0-u
			v = 1.0-v
		var p: Vector3 = a + u*ab + v*ac
		var x: float = p.x
		var z: float = p.z + 4.875
		if absf(x) < 5.29 and z > -1.19 and z < 10.96:
			continue
		var reach: float = maxf(absf(x)*0.62,maxf(-z,z-6.0))
		if _rng.randf() < smoothstep(6.0,10.8,reach):
			continue
		p.y -= 0.021
		if _rng.randf() < 0.45 + 0.13*sin(x*4.3 + z*3.1):
			_place(Shape.GRASS,p,Color.WHITE,_rng.randf_range(0.52,1.08))
		# Warp each boundary into small drifts, then thin the fringes.
		var q: Vector2 = Vector2(x + 0.26*sin(2.6*z+x),z + 0.24*cos(2.3*x+z*0.7))
		for j: int in BEDS.size():
			var bed: Vector4 = BEDS[j]
			if absf(q.x-bed.x) > bed.z*1.25 or absf(q.y-bed.y) > bed.w*1.25:
				continue
			var r: Vector2 = (q-Vector2(bed.x,bed.y))/Vector2(bed.z,bed.w)
			if _rng.randf() < smoothstep(0.37,1.39,r.length_squared()):
				continue
			var species: int = SPECIES[j]
			var shape: int = SHAPES[species]
			if _rng.randf() > (0.43 if shape == Shape.LUPINE else 0.72):
				break
			var hue: Color = COLORS[species]
			if species == Species.VIOLET and _rng.randf() < 0.28:
				hue = Color("ee82bb")
			_place(shape,p,hue,_rng.randf_range(0.66,1.13))
			break


func _place(shape: int, p: Vector3, hue: Color, size: float) -> void:
	var angle: float = _rng.randf()*TAU
	var c: float = size*cos(angle)
	var s: float = size*sin(angle)
	var color: Color = hue.srgb_to_linear()
	_batches[shape].placements.append_array(PackedFloat32Array([
		c,0.0,s,p.x, 0.0,size,0.0,p.y, -s,0.0,c,p.z,
		color.r,color.g,color.b,_rng.randf_range(0.36,0.74)
	]))


func _radial(angle: float) -> Vector3:
	return Vector3(cos(angle),0.0,sin(angle))


func _tuft(batch: Batch) -> void:
	for i: int in 7:
		var out: Vector3 = _radial(2.4*i)
		var root: Vector3 = out*0.044
		var side: Vector3 = out.cross(Vector3.UP)*0.027
		var tip: Vector3 = out*_rng.randf_range(0.068,0.19) + Vector3.UP*_rng.randf_range(0.11,0.29)
		batch.tri(root-side,root+side,tip,Color("365620").srgb_to_linear())
		batch.colors[-1] = Color("87bc39" if i%2 else "bdd348").srgb_to_linear()


func _stem(batch: Batch, height: float) -> Vector3:
	var base: Color = Color("37521f").srgb_to_linear()
	var top: Vector3 = Vector3(0.046,height,0.0)
	for i: int in 2:
		var side: Vector3 = _radial(i*PI*0.5)*0.013
		batch.tri(-side,side,top,base)
	for i: int in 3:
		var out: Vector3 = _radial(i*2.4)
		var root: Vector3 = top*(0.13+i*0.11)
		var side: Vector3 = out.cross(Vector3.UP)*0.041
		batch.tri(root,root+side+out*0.086+Vector3.UP*0.083,root+out*0.127+Vector3.UP*0.124,base)
		batch.colors[-1] = Color("9ab72c").srgb_to_linear()
	return top


func _bloom(batch: Batch, daisy: bool) -> void:
	var center: Vector3 = _stem(batch,0.36 if daisy else 0.43)
	var petals: int = 10 if daisy else 6
	var radius: float = 0.084 if daisy else 0.097
	var disk: Color = Color("ffb811" if daisy else "482026").srgb_to_linear()
	var axis: Vector3 = Vector3.UP.rotated(Vector3.BACK,-0.37)
	for i: int in petals:
		var angle: float = i*TAU/petals
		var ray: Vector3 = _radial(angle).rotated(Vector3.BACK,-0.37)
		var side: Vector3 = axis.cross(ray)
		var tip: Vector3 = center + ray*radius + axis*(0.009 if daisy else 0.024)
		var width: float = radius*(0.255 if daisy else 0.49)
		var left: Vector3 = tip - side*width
		var right: Vector3 = tip + side*width
		var value: float = 0.86 if i%3 else 0.64
		# Alpha zero selects the per-instance petal colour.
		batch.tri(center,left,right,Color(value,value,value,0.0))
		batch.tri(left,tip+ray*0.015,right,Color(0.61,0.61,0.61,0))
		if not daisy:
			var edge: Vector3 = center + ray*0.071 - side*0.049 + axis*0.012
			batch.tri(center,edge,left,Color(0.37,0.37,0.37,0))
		var core: Vector3 = center + axis*0.012
		batch.tri(core,core+ray*0.026-side*0.014,core+ray*0.026+side*0.014,disk)


func _spike(batch: Batch) -> void:
	var base: Vector3 = _stem(batch,0.32)
	for j: int in 7:
		var center: Vector3 = base+Vector3(0.009,0.055,0.0)*j
		var radius: float = 0.081-0.0085*j
		for i: int in 5:
			var ray: Vector3 = _radial(i*TAU/5.0+j*2.4)
			var side: Vector3 = ray.cross(Vector3.UP)*radius*0.67
			var lip: Vector3 = center + ray*radius + Vector3.UP*(0.047+0.023*ray.x)
			var shade: float = 0.18 + 0.035*j + 0.10*ray.x
			batch.tri(center-Vector3.UP*0.023,lip-side,lip+side,Color(shade,shade,shade,0.0))
			batch.tri(lip-side,center+Vector3.UP*0.088,lip+side,Color(1,1,1,0))
			batch.colors[-1] = Color(0.42,0.42,0.42,0)

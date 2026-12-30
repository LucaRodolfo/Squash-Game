@tool
extends EditorScenePostImport

# The game and the look-dev scene instantiate the same GLB. Bake the Meadow
# overrides into its PackedScene so neither loader needs a venue-specific path.
const FINISH: Shader = preload("res://shaders/meadow/finish.gdshader")
const GLASS: Shader = preload("res://shaders/meadow/court_glass.gdshader")
const LANDSCAPE: Shader = preload("res://shaders/meadow/landscape.gdshader")
const Plants = preload("res://scripts/meadow/MeadowPlants.gd")


func _post_import(scene: Node) -> Object:
	for child: Node in scene.find_children("*", "MeshInstance3D", true, false):
		var mesh: MeshInstance3D = child as MeshInstance3D
		for index: int in mesh.mesh.get_surface_count():
			var source: BaseMaterial3D = mesh.mesh.surface_get_material(index) as BaseMaterial3D
			mesh.set_surface_override_material(index, _finish(mesh.name, source))
	var planting: Plants = Plants.new()
	planting.plant(scene)
	return scene


func _finish(label: StringName, source: BaseMaterial3D) -> ShaderMaterial:
	var mat: ShaderMaterial = ShaderMaterial.new()
	mat.resource_local_to_scene = true
	match label:
		&"COURT_GlassBack", &"COURT_FrontWall", &"COURT_SideWalls":
			mat.shader = GLASS
			mat.render_priority = 20 if label == &"COURT_GlassBack" else 10
			mat.set_shader_parameter(&"rear", label == &"COURT_GlassBack")
			mat.set_shader_parameter(&"side", label == &"COURT_SideWalls")
		&"ARENA_Horizon", &"ARENA_Hills":
			mat.shader = LANDSCAPE
			mat.set_shader_parameter(&"sky", label == &"ARENA_Horizon")
			mat.set_shader_parameter(&"paint", source.albedo_texture)
		_:
			mat.shader = FINISH
			mat.set_shader_parameter(&"cedar", source.resource_name == "HoneyCedar")
			mat.set_shader_parameter(&"lamp", source.resource_name == "Amber")
			mat.set_shader_parameter(&"curb", label == &"ARENA_Boardwalk" and source.resource_name == "Matte")
			if label == &"COURT_Floor":
				mat.set_shader_parameter(&"slate", true)
				mat.set_shader_parameter(&"albedo_texture", source.albedo_texture)
				mat.set_shader_parameter(&"normal_texture", source.normal_texture)
				mat.set_shader_parameter(&"orm", source.roughness_texture)
	return mat

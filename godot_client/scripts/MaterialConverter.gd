extends RefCounted

# An extra caster bit lets the Pro overhead see bodies without the truss.
const ACTOR_LAYER := 2
const TOON: ShaderMaterial = preload("res://resources/cel_toon.tres")
const GLASS: ShaderMaterial = preload("res://resources/court_glass.tres")
const OUTLINE: ShaderMaterial = preload("res://resources/cel_outline.tres")
const SURFACE: Shader = preload("res://shaders/court_surface.gdshader")
const SCENERY: Shader = preload("res://shaders/court_scenery.gdshader")

static func convert(root: Node, _outdoor: bool, actor: bool, outlines: bool) -> void:
	for node: Node in root.find_children("*", "MeshInstance3D", true, false):
		var mesh := node as MeshInstance3D
		if actor:
			mesh.layers |= ACTOR_LAYER
		for i: int in mesh.mesh.get_surface_count():
			var src := mesh.get_active_material(i) as BaseMaterial3D
			if not src:
				continue
			var mat := (TOON.duplicate() as ShaderMaterial) if actor else court_material(mesh.name,src)
			var color := src.albedo_color
			if mat.shader == GLASS.shader:
				color.a = 1.0
			elif outlines and mat.shader != SCENERY:
				mat.next_pass = OUTLINE
			if src.emission_enabled and mat.shader != SCENERY:
				mat.set_shader_parameter("emission",src.emission)
				var factor := 1.0
				match src.resource_name:
					"Lens": factor = .33
					"Amber": factor = .53
					"Rose": factor = .55
					"Ice": factor = .68
					"GoldLeaf": factor = .66
				mat.set_shader_parameter("emission_energy",src.emission_energy_multiplier*factor)
			if actor and src.transparency == BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR:
				mat.set_shader_parameter("cutoff",src.alpha_scissor_threshold)
			mat.set_shader_parameter("tint",color)
			mat.set_shader_parameter("albedo_texture",src.albedo_texture)
			mesh.set_surface_override_material(i,mat)

static func court_material(label: String,src: BaseMaterial3D) -> ShaderMaterial:
	var slot := src.resource_name
	var back := label == "COURT_GlassBack"
	if back or slot in ["Cobalt","Crystal"]:
		var glass := GLASS.duplicate() as ShaderMaterial
		glass.render_priority = 20 if back else 10
		glass.set_shader_parameter("opacity",minf(src.albedo_color.a,.09 if back else .42))
		glass.set_shader_parameter("cobalt",slot=="Cobalt")
		glass.set_shader_parameter("rear",back)
		return glass
	var mat := ShaderMaterial.new()
	if label in ["ARENA_Horizon","ARENA_Canopies","ARENA_SkyDome","ARENA_Skyline"]:
		mat.shader = SCENERY
		mat.set_shader_parameter("day",slot=="Pasture")
		mat.set_shader_parameter("skyline",label=="ARENA_Skyline")
		mat.set_shader_parameter("beacon",slot=="Beacon")
		mat.set_shader_parameter("foliage",slot=="Leaf")
		var energy := 1.0
		match slot:
			"Beacon": energy = 6.0
			"Ice","Rose": energy = 1.54
			"Windows": energy = .79
			"Leaf": energy = .78
		mat.set_shader_parameter("energy",energy)
		return mat
	mat.shader = SURFACE
	mat.set_shader_parameter("roughness",src.roughness)
	mat.set_shader_parameter("metal",src.metallic)
	mat.set_shader_parameter("floor_surface",label=="COURT_Floor")
	mat.set_shader_parameter("ribbon",slot=="Ribbon")
	mat.set_shader_parameter("cloth",slot=="Matte" and label.begins_with("ARENA_Gallery"))
	mat.set_shader_parameter("neon",slot=="Ice")
	mat.set_shader_parameter("limewash",slot=="Limewash")
	mat.set_shader_parameter("deck",slot=="Cement")
	mat.set_shader_parameter("boardwalk",label=="ARENA_Boardwalk" and slot=="Cedar")
	mat.set_shader_parameter("turf",label=="ARENA_Meadow")
	mat.set_shader_parameter("blades",label in ["ARENA_GrassTufts","ARENA_Flowers"])
	if src.normal_enabled and src.roughness_texture:
		mat.set_shader_parameter("textured",true)
		mat.set_shader_parameter("normal_texture",src.normal_texture)
		mat.set_shader_parameter("orm",src.roughness_texture)
	return mat

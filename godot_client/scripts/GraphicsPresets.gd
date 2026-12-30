extends RefCounted
const LABELS: Array[String] = ["Performance","Balanced","Cinematic","+Ultra"]
const SIZES: Array[int] = [512,1024,2048,4096]
const DIRECTIONS: Array[Vector3] = [Vector3(.15,1,.15),Vector3(.32,1,.22),Vector3(.42,1,.32),Vector3(.68,.86,.36)]
const KEYS: Array[Color] = [Color("f4faff"),Color("ffdfac"),Color("dceaff"),Color("ffe3b8")]
const SKY: Array[Color] = [Color("bad8ff"),Color("fffaf5"),Color("888aff"),Color("a4daff")]
const BACK: Array[Color] = [Color("080b18"),Color("080b18"),Color("342454"),Color("98ddff")]
const POWER: Array[float] = [2.13,1.73,1.41,2.35]
const FILL: Array[float] = [1.65,1.45,1.35,2.15]

# Scale the hemisphere fill for Forward+ and retain contrast under the key.
const AMBIENT_SCALE: Array[float] = [.52,.59,.64,.50]
const EXPOSURE: Array[float] = [.92,.91,.94,.96]

static func apply(world: WorldEnvironment, key: DirectionalLight3D, spot: SpotLight3D, tier: int, court: int) -> void:
	var path: String = "res://resources/presets/%s.tres" % LABELS[tier].trim_prefix("+")
	var env: Environment = load(path).duplicate() as Environment
	world.environment = env
	const Finish = preload("res://scripts/vfx/CourtFinish.gd")
	var finish := world.get_parent().get_node_or_null("CourtFinish") as Finish
	if not finish:
		finish = Finish.new()
		finish.name = "CourtFinish"
		world.get_parent().add_child(finish)
	finish.configure(tier)
	env.ssr_enabled = tier==3
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.tonemap_exposure = EXPOSURE[court]
	env.fog_enabled = false
	env.glow_enabled = tier>=2
	env.glow_intensity = .29 if tier==3 else .23
	env.glow_blend_mode = Environment.GLOW_BLEND_MODE_ADDITIVE
	env.glow_hdr_scale = 1.08
	env.glow_hdr_luminance_cap = 4.2
	env.ssao_enabled = tier>=2
	env.ssao_radius = .48
	env.ssao_intensity = 1.7
	env.ssao_light_affect = .48
	env.volumetric_fog_enabled = court in [0,2] and tier>=2
	env.volumetric_fog_density = .0035 if court==0 else .0027
	env.volumetric_fog_length = 26.0
	env.volumetric_fog_sky_affect = 0.0
	env.volumetric_fog_albedo = Color("adcbf7")
	env.volumetric_fog_ambient_inject = .18
	key.light_volumetric_fog_energy = .16
	spot.light_volumetric_fog_energy = .6
	env.glow_hdr_threshold = 1.05
	env.glow_bloom = 0
	env.ssil_enabled = false
	env.sdfgi_enabled = false
	env.background_color = BACK[court]
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = SKY[court]
	env.ambient_light_energy = FILL[court] * AMBIENT_SCALE[court] / PI
	RenderingServer.directional_shadow_atlas_set_size(SIZES[tier], true)
	world.get_viewport().msaa_3d = Viewport.MSAA_4X if tier == 3 else (Viewport.MSAA_2X if tier == 2 else Viewport.MSAA_DISABLED)
	var center: Vector3 = Vector3(0,0,4.875)
	key.position = center + DIRECTIONS[court].normalized() * 14
	key.look_at(center)
	key.light_color = KEYS[court]
	key.light_energy = POWER[court] / PI
	key.shadow_enabled = true
	key.directional_shadow_mode = DirectionalLight3D.SHADOW_ORTHOGONAL
	key.directional_shadow_max_distance = 21
	key.shadow_bias = .035
	key.shadow_normal_bias = .45
	key.shadow_blur = [0.0,.75,.85,.85][tier]
	key.shadow_opacity = .56 if court==2 else .87
	spot.visible = court == 0
	spot.position = center + Vector3.UP * 10
	spot.rotation.x = -PI/2
	spot.spot_angle = rad_to_deg(.68)
	spot.spot_range = 30
	spot.light_color = Color("e0efff")
	spot.light_energy = 70 / PI
	spot.shadow_enabled = court==0
	spot.shadow_caster_mask = preload("res://scripts/MaterialConverter.gd").ACTOR_LAYER
	spot.shadow_bias = .025
	spot.shadow_normal_bias = .35
	spot.spot_attenuation = 2.0
	spot.spot_angle_attenuation = 1.0

static func arena_finish(root: Node3D,tier: int,court: int) -> void:
	preload("res://scripts/vfx/VenueLights.gd").install(root,tier,court)
	var atlas: Texture2D = load("res://assets/studio-256.png" if tier<=1 else "res://assets/studio-1024.png") as Texture2D
	for node: Node in root.find_children("*","MeshInstance3D",true,false):
		var mesh := node as MeshInstance3D
		var floor_surface := mesh.name.begins_with("COURT_Floor")
		var tin := mesh.name.begins_with("COURT_Tin")
		var lines := mesh.name.begins_with("COURT_Lines")
		var distant := "Hill" in mesh.name or "Horizon" in mesh.name or "Mountain" in mesh.name or "Distant" in mesh.name or "Skyline" in mesh.name or mesh.name in ["ARENA_SkyDome","ARENA_Clouds","ARENA_Backdrop"]
		var foliage := mesh.name in ["ARENA_GrassTufts","ARENA_Grass","ARENA_Flowers","ARENA_Canopies"]
		var has_glass := false
		for i: int in mesh.mesh.get_surface_count():
			var mat := mesh.get_surface_override_material(i) as ShaderMaterial
			if not mat:
				continue
			var glass := mat.shader.resource_path.ends_with("court_glass.gdshader")
			has_glass = has_glass or glass
			if mat.shader == preload("res://scripts/MaterialConverter.gd").SURFACE:
				mat.set_shader_parameter("venue",court)
			if lines and not glass:
				mat.set_shader_parameter("line_emission",.32 if court==0 else .08 if court==1 else .16)
			if glass or floor_surface or tin:
				var strength := 1.2 if glass else .21 if floor_surface else .65
				mat.set_shader_parameter("studio_atlas",atlas)
				mat.set_shader_parameter("studio_strength",strength if tier>0 and (not floor_surface or tier>=2) else 0.0)
				mat.set_shader_parameter("studio_strip",2.0 if floor_surface else 1.0 if tier==1 or tin else 0.0)
				mat.set_shader_parameter("studio_power",4.0 if tier>=2 else 2.0)
		var casts := mesh.name not in ["ARENA_Meadow","ARENA_LightTowers","COURT_RearHardware"] and not has_glass and not foliage and not distant and not floor_surface and not lines and ((tier>=2 and court>=2) or (tier>=1 and mesh.name=="COURT_Fittings"))
		mesh.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if casts else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var probe := root.get_node_or_null("CourtReflection") as ReflectionProbe
	if not probe:
		probe = ReflectionProbe.new()
		probe.name = "CourtReflection"
		root.add_child(probe)
		probe.position = Vector3(0,2.6,0)
		probe.size = Vector3(7.2,6.0,10.5)
		probe.box_projection = true
		probe.interior = court<2
		probe.intensity = .28
		probe.max_distance = 30.0
		probe.update_mode = ReflectionProbe.UPDATE_ONCE
	probe.visible = tier==3

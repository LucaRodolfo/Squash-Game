extends RefCounted

# Fixture locations use the front-wall origin. The imported root sits at half court.
static func install(arena: Node3D, tier: int, court: int) -> void:
	var rig := arena.get_node_or_null("Fixtures") as Node3D
	if rig:
		rig.visible = tier>=1
		return
	rig = Node3D.new()
	rig.name = "Fixtures"
	arena.add_child(rig)
	rig.position.z = -CourtBounds.LENGTH/2
	rig.visible = tier>=1
	for s: float in [-1.0,1.0]:
		match court:
			0:
				for z: float in [-.24,2.02,4.28,6.54,8.80]:
					var start := Vector3(s*3.72,5.86,z+.09)
					cone(rig,start,start+Vector3(-s*2.8,-5.88,2.55),Color("dfedff"),6.4,20.,27.)
				cone(rig,Vector3(s*2.84,5.9,-3.35),Vector3(s*1.5,.0,1.),Color("add6ff"),6.,16.,22.)
			1:
				globe(rig,Vector3(s*3.12,2.32,10.18),Color("ffc578"),.156,1.61)
				globe(rig,Vector3(s*2.58,3.92,10.77),Color("ffdbac"),.32,2.53)
				for z: float in [1.71,4.96,7.32]:
					globe(rig,Vector3(s*1.62,5.26,z),Color("ffe5c6"),.58,7.5)
			2:
				for z: float in [-1.03,10.8]:
					cone(rig,Vector3(s*5.39,6.01,z),Vector3(s*1.3,0,4.875),Color("c4e4ff"),8.2,24.,33.)
				for z: float in [3.22,7.28]:
					globe(rig,Vector3(s*5.13,.29,z),Color("ff2378"),.064,1.46)
			3:
				globe(rig,Vector3(s*4.68,.51,-.45),Color("ffb65b"),.32,1.55)

static func globe(rig: Node3D, pos: Vector3, color: Color, energy: float, radius: float) -> void:
	var lamp := OmniLight3D.new()
	rig.add_child(lamp)
	lamp.position = pos
	lamp.light_energy = energy
	lamp.light_color = color
	lamp.light_size = .29
	lamp.omni_range = radius
	lamp.light_volumetric_fog_energy = .24

static func cone(rig: Node3D,pos: Vector3,target: Vector3,color: Color,energy: float,angle: float,fog: float) -> void:
	var lamp := SpotLight3D.new()
	rig.add_child(lamp)
	lamp.position = pos
	lamp.basis = Basis.looking_at(target-pos)
	lamp.light_color = color
	lamp.spot_range = pos.distance_to(target)+2.8
	lamp.spot_angle = angle
	lamp.spot_angle_attenuation = 1.67
	lamp.light_energy = energy
	lamp.light_size = .18
	lamp.light_volumetric_fog_energy = fog

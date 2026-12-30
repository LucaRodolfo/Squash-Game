extends Node3D
## An independent, source-sampled menu pose. The match rig and animation tree
## are never instantiated for this decorative portrait.

const Rig = preload("res://scripts/Rig.gd")
const POSES := "res://assets/ui/menu_portraits.json"
const PORTRAIT_SURFACE := preload("res://shaders/menu_portrait.gdshader")
var girl := false
var skeleton: Skeleton3D
var racket: Node3D

func _ready() -> void:
	var character := "girl" if girl else "boy"
	var data: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(POSES))[character]
	rotation.y = float(data.yaw) + PI
	position.y = float(data.offset)
	var body := (load("res://assets/%s.glb" % character) as PackedScene).instantiate() as Node3D
	add_child(body)
	# Fit the same 1.8 m model and reuse the calibrated socket geometry.
	var animation := Rig.fit(body, girl, false)
	animation.active = false
	skeleton = body.find_children("*", "Skeleton3D", true, false)[0] as Skeleton3D
	for bone_name: String in data.bones:
		var values: Array = data.bones[bone_name]
		var bone := skeleton.find_bone(bone_name)
		skeleton.set_bone_pose_position(bone, Vector3(values[0], values[1], values[2]))
		skeleton.set_bone_pose_rotation(bone, Quaternion(values[3], values[4], values[5], values[6]).normalized())
	# Three.js stores the exact wrist-relative calibrated attachment matrix.
	var matrix: Array = data.racket
	var socket := skeleton.find_children("*", "BoneAttachment3D", true, false)[0] as BoneAttachment3D
	racket = socket.get_child(0) as Node3D
	racket.transform = Transform3D(
		Basis(Vector3(matrix[0], matrix[1], matrix[2]), Vector3(matrix[4], matrix[5], matrix[6]), Vector3(matrix[8], matrix[9], matrix[10])),
		Vector3(matrix[12], matrix[13], matrix[14]))
	skeleton.force_update_all_bone_transforms()
	for mesh: MeshInstance3D in body.find_children("*", "MeshInstance3D", true, false):
		if racket.is_ancestor_of(mesh):
			continue
		for surface: int in mesh.mesh.get_surface_count():
			var material := mesh.get_active_material(surface) as ShaderMaterial
			var portrait := ShaderMaterial.new()
			portrait.shader = PORTRAIT_SURFACE
			portrait.set_shader_parameter("paint_texture", material.get_shader_parameter("albedo_texture"))
			mesh.set_surface_override_material(surface, portrait)


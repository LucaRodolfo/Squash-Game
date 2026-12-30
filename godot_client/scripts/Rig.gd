extends RefCounted

static func fit(body: Node3D, girl: bool, outlines: bool) -> AnimationPlayer:
	var skel: Skeleton3D = body.find_children("*","Skeleton3D",true,false)[0] as Skeleton3D
	var mesh: MeshInstance3D = body.find_children("*","MeshInstance3D",true,false)[0] as MeshInstance3D
	var bounds: AABB = (body.global_transform.affine_inverse() * mesh.global_transform) * mesh.mesh.get_aabb()
	var factor: float = 1.8 / bounds.size.y
	body.scale = Vector3.ONE * factor
	body.position.y = -bounds.position.y * factor
	var wrist: int = skel.find_bone("Bone_012")
	var rest: Transform3D = skel.global_transform * skel.get_bone_global_rest(wrist)
	var ids: Array[int] = [27 if girl else 24,24 if girl else 27,30,33]
	var bases: Array[Vector3] = []
	var center: Vector3 = Vector3.ZERO
	for id: int in ids:
		var point: Vector3 = skel.global_transform * skel.get_bone_global_rest(skel.find_bone("Bone_%03d" % id)).origin - rest.origin
		bases.append(point)
		center += point * .25
	var z: Vector3 = (bases[0] - bases[3]).normalized()
	var x: Vector3 = center.cross(z).normalized()
	var y: Vector3 = z.cross(x)
	var grip: Vector3 = Vector3(-.030 if girl else -.032,center.dot(y) - (.014 if girl else .012),center.dot(z))
	var socket: BoneAttachment3D = BoneAttachment3D.new()
	skel.add_child(socket)
	socket.bone_name = "Bone_012"
	socket.transform = skel.get_bone_global_pose(wrist)
	var racket: Node3D = preload("res://assets/racket.web.glb").instantiate() as Node3D
	socket.add_child(racket)
	var frame: Basis = rest.basis.inverse() * Basis(x,y,z)
	racket.transform = Transform3D(frame * Basis.from_euler(Vector3(-PI/2,-PI/2,0),EULER_ORDER_XYZ), frame * grip)
	preload("res://scripts/MaterialConverter.gd").convert(body,false,true,outlines)
	var anim: AnimationPlayer = body.find_children("*","AnimationPlayer",true,false)[0] as AnimationPlayer
	print("Rig ",body.name," scale ",factor," floor ",body.position.y," grip ",grip," clips ",anim.get_animation_list())
	curl(skel, ids, Basis(x,y,z), rest, grip, girl, anim)
	return anim



const BOY: Array[Vector3] = [Vector3(32,31,29),Vector3(30,30,30),Vector3(30,31,31),Vector3(25,25,25)]
const GIRL: Array[Vector3] = [Vector3(33,28,30),Vector3(29,26,24),Vector3(24,24,24),Vector3(24,24,24)]
const THUMB: Array[Vector3] = [Vector3(-.022,-.048,.019),Vector3(-.032,-.016,.024),Vector3(-.024,.008,.012)]

# Solve the fixed-length finger chains once in the palm frame. Keep the grip
# during playback by substituting constant local rotations in private clips.
static func curl(s: Skeleton3D, roots: Array[int], palm: Basis, wrist: Transform3D, grip: Vector3, girl: bool, anim: AnimationPlayer) -> void:
	var rotations: Dictionary[String,Quaternion] = {}
	roots.append(36)
	for i: int in roots.size():
		var first: int = s.find_bone("Bone_%03d" % roots[i])
		var p: Vector3 = palm.inverse() * (s.global_transform * s.get_bone_global_rest(first).origin - wrist.origin)
		var parent: Basis = wrist.basis.orthonormalized()
		for j: int in 3:
			var label: String = "Bone_%03d" % (roots[i]-j)
			var bone: int = s.find_bone(label)
			var length: float = .023
			if j < 2:
				var child: int = s.find_bone("Bone_%03d" % (roots[i]-j-1))
				length = (s.global_transform.basis * (s.get_bone_global_rest(child).origin - s.get_bone_global_rest(bone).origin)).length()
			var direction: Vector3
			if i == 4:
				direction = (THUMB[j] + grip - p).normalized()
			else:
				var offset: Vector2 = Vector2(p.x-grip.x,p.y-grip.y)
				var r: float = offset.length()
				var dz: float = length * (.14 if i == 0 else (.09 if i == 1 and not girl else -.035))
				var radius: float = (GIRL[i][j] if girl else BOY[i][j]) * .001
				var arc: float = acos(clampf((r*r+radius*radius-length*length+dz*dz)/(2*r*radius),-1,1))
				var step: Vector2 = Vector2.from_angle(offset.angle()+arc)*radius-offset
				direction = Vector3(step.x,step.y,dz).normalized()
			p += direction * length
			var bind: Basis = s.get_bone_rest(bone).basis.orthonormalized()
			var local: Vector3 = (parent*bind).inverse() * palm * direction
			var bent: Basis = bind * Basis(Quaternion(Vector3.UP,local.normalized()))
			parent = parent*bent
			rotations[label] = bent.get_rotation_quaternion()
	s.set_meta("grip",rotations)
	for library_name: StringName in anim.get_animation_library_list():
		var library: AnimationLibrary = anim.get_animation_library(library_name).duplicate_deep(Resource.DEEP_DUPLICATE_ALL) as AnimationLibrary
		anim.remove_animation_library(library_name)
		anim.add_animation_library(library_name,library)
		for name: StringName in library.get_animation_list():
			var clip: Animation = library.get_animation(name)
			for t: int in clip.get_track_count():
				var path: NodePath = clip.track_get_path(t)
				var target: String = path.get_concatenated_subnames()
				if clip.track_get_type(t) == Animation.TYPE_ROTATION_3D and rotations.has(target):
					for k: int in clip.track_get_key_count(t):
						clip.track_set_key_value(t,k,rotations[target])

static func hold(s: Skeleton3D) -> void:
	var rotations: Dictionary[String,Quaternion] = s.get_meta("grip")
	for label: String in rotations:
		s.set_bone_pose_rotation(s.find_bone(label),rotations[label])

extends Node3D
const Graphics = preload("res://scripts/GraphicsPresets.gd")
const Converter = preload("res://scripts/MaterialConverter.gd")
const Rig = preload("res://scripts/Rig.gd")
const COURTS: Array[String] = ["pro_glass","club","rooftop","meadow"]
const CLIPS: Array[String] = ["","Walking","Running","FistPump"]
@export var outlines: bool = true
@export_enum("Performance","Balanced","Cinematic","+Ultra") var tier: int = 2
@export_enum("Pro Glass","Club","Rooftop","Meadow") var court: int = 0
@export var girl: bool = false
var slow: bool = false
var clip: int = 0
@export var court_outlines: bool = false
var arena: Node3D
var body: Node3D
var player: AnimationPlayer
var ball: MeshInstance3D = MeshInstance3D.new()
var atmosphere := preload("res://scripts/vfx/ArenaAtmosphere.gd").new()
var paint: StandardMaterial3D = StandardMaterial3D.new()

func _ready() -> void:
	var sphere: SphereMesh = SphereMesh.new()
	sphere.radius = .02
	sphere.height = .04
	ball.name = "ReferenceBall"
	ball.mesh = sphere
	ball.material_override = paint
	ball.position = Vector3(.75,1,4.875)
	add_child(ball)
	add_child(atmosphere)
	load_court()
	load_rig()
	if "--preview" in OS.get_cmdline_user_args():
		await RenderingServer.frame_post_draw
		get_viewport().get_texture().get_image().save_png("res://.godot/preview.png")
	if "--verify" in OS.get_cmdline_user_args():
		for index: int in 4:
			court = index
			tier = index
			load_court()
		for female: bool in [false,true]:
			girl = female
			load_rig()
			for i: int in range(1,4):
				clip = i
				play_clip()
				player.advance(.1)
			clip = 0
			play_clip()
		print("Verified Stage 1")

func set_coverage() -> void:
	for node: Node in body.find_children("*","MeshInstance3D",true,false):
		(node as MeshInstance3D).set_instance_shader_parameter("meadow",court == 3)
		(node as MeshInstance3D).set_instance_shader_parameter("rooftop",court == 2)

func lighting() -> void:
	if body:
		set_coverage()
	Graphics.apply($World,$Key,$Spot,tier,court)
	Graphics.arena_finish(arena,tier,court)
	atmosphere.configure(tier,court)
	print(COURTS[court]," / ",Graphics.LABELS[tier])

func load_court() -> void:
	if arena:
		clear_materials(arena)
		arena.free()
	var scene: PackedScene = load("res://assets/courts/court_%s.glb" % COURTS[court]) as PackedScene
	arena = scene.instantiate() as Node3D
	arena.position.z = 4.875
	add_child(arena)
	Converter.convert(arena,court >= 2,false,court_outlines)
	paint.albedo_color = Color("eaff20") if court >= 2 else Color("0b0d18")
	lighting()

func load_rig() -> void:
	if body:
		clear_materials(body)
		body.free()
	var scene: PackedScene = load("res://assets/girl.glb" if girl else "res://assets/boy.glb") as PackedScene
	body = scene.instantiate() as Node3D
	body.position.z = 5.49
	body.rotation.y = PI
	add_child(body)
	player = Rig.fit(body,girl,outlines)
	set_coverage()
	play_clip()

func play_clip() -> void:
	player.speed_scale = .25 if slow else 1.0
	if clip == 0:
		player.stop()
		var skeleton: Skeleton3D = body.find_children("*","Skeleton3D",true,false)[0] as Skeleton3D
		skeleton.reset_bone_poses()
		var arm: int = skeleton.find_bone("Bone_013")
		var pose: Transform3D = skeleton.get_bone_global_pose(arm)
		pose.basis = Basis(Vector3.UP, -.85) * pose.basis
		skeleton.set_bone_global_pose(arm,pose)
		var hand: BoneAttachment3D = skeleton.find_children("*","BoneAttachment3D",true,false)[0] as BoneAttachment3D
		hand.transform = skeleton.get_bone_global_pose(hand.bone_idx)
		Rig.hold(skeleton)
	else:
		var label: String = CLIPS[clip]
		player.get_animation(label).loop_mode = Animation.LOOP_LINEAR
		Rig.hold(body.find_children("*","Skeleton3D",true,false)[0] as Skeleton3D)
		player.play(label)

func _unhandled_key_input(event: InputEvent) -> void:
	var key: InputEventKey = event as InputEventKey
	if not key or not key.pressed or key.echo:
		return
	match key.keycode:
		KEY_1,KEY_2,KEY_3,KEY_4:
			court = key.keycode - KEY_1
			load_court()
		KEY_C:
			girl = not girl
			load_rig()
		KEY_G:
			tier = (tier+1)%4
			lighting()
		KEY_P:
			clip = (clip+1)%CLIPS.size()
			play_clip()
		KEY_SPACE:
			slow = not slow
			player.speed_scale = .25 if slow else 1.0


# Unbind before freeing skinned surfaces to avoid stale next-pass RIDs in 4.8.
func clear_materials(root: Node) -> void:
	for node: Node in root.find_children("*","MeshInstance3D",true,false):
		var mesh: MeshInstance3D = node as MeshInstance3D
		for i: int in mesh.get_surface_override_material_count():
			mesh.set_surface_override_material(i,null)

func _exit_tree() -> void:
	clear_materials(self)

class_name CharacterRig
extends Node3D

const Rig = preload("res://scripts/Rig.gd")
@export var girl: bool
## Wrist-local metres, measured from Bone_016 toward the first finger joints.
@export var serve_ball_hand_offset_boy := Vector3(-.051,.113,.002)
@export var serve_ball_hand_offset_girl := Vector3(-.048,.101,-.007)
@export_group("Desperation dive")
## Fraction of the launch spent loading the push-off leg.
@export_range(.1,.6,.01) var dive_launch_ratio: float = .32
@export_range(.10,.28,.001) var dive_slide_hip_height_boy: float = .155
@export_range(.10,.28,.001) var dive_slide_hip_height_girl: float = .165
@export_range(.75,1,.01) var dive_reach_extension: float = .99
@export_range(5,40,.5) var dive_recovery_blend_rate: float = 18.0
@onready var serve_socket := get_node_or_null("ServeHand/ServeBallSocket") as Marker3D
var actor: SquashPlayer
var tree: AnimationTree
var playback: AnimationNodeStateMachinePlayback
var modifier: SquashRigModifier
var diving: bool
var celebrating: bool
var motion_speed := 0.0
var gait_blend := 0.0
var flash_strength := 0.0
var flash_meshes: Array[MeshInstance3D] = []
var replay_pose := false
var cinematic_pose := false
var shuffle_weight := 0.0
var shuffle_direction := Vector2.ZERO

func _ready() -> void:
	actor = get_parent() as SquashPlayer
	var scene := load("res://assets/girl.glb" if girl else "res://assets/boy.glb") as PackedScene
	var body := scene.instantiate() as Node3D
	add_child(body)
	var anim := Rig.fit(body,girl,true)
	for node: Node in body.find_children("*","MeshInstance3D",true,false):
		var mesh := node as MeshInstance3D
		flash_meshes.append(mesh)
		# Both GLBs pack the kit into the skinned body atlas. Rig.fit has
		# already duplicated every surface material via MaterialConverter.
		if actor and mesh.skin and mesh.name==&"Mesh_0":
			var kit := mesh.get_surface_override_material(0) as ShaderMaterial
			kit.set_shader_parameter("kit_swap",actor.player_id==1)
	var skel := body.find_children("*","Skeleton3D",true,false)[0] as Skeleton3D
	# The two imported skeletons are instantiated at runtime. Bind after Rig.fit
	# so the marker offsets stay in metres even if the import scale changes.
	# The menu studio also creates bare CharacterRig nodes for portraits.
	if serve_socket:
		var hand := serve_socket.get_parent() as BoneAttachment3D
		hand.reparent(skel,false)
		hand.bone_name = &"Bone_016"
		hand.transform = skel.get_bone_global_pose(hand.bone_idx)
		serve_socket.position = (serve_ball_hand_offset_girl if girl else serve_ball_hand_offset_boy)/skel.global_basis.y.length()
		if actor:
			actor.serve_socket = serve_socket
			skel.skeleton_updated.connect(sync_held_ball)
	modifier = SquashRigModifier.new()
	modifier.actor = actor
	modifier.rig = self
	# Boy's heels share shin weights. Compensate the measured sole lift in
	# the bent ready stance (metres, left/right). Girl's soles stay level.
	if not girl:
		modifier.sole_lift = Vector2(.0008,.00115)
	if actor:
		# Start in the same facing frame used for velocity projection.
		rotation.y = PI-actor.face
		actor.ball_struck.connect(modifier.on_hit)
		actor.split_step.connect(modifier.on_split_step)
	skel.add_child(modifier)
	var lib := anim.get_animation_library("")
	if not lib.has_animation("Idle"):
		lib.add_animation("Idle",rest_clip(skel,anim))
	if not lib.has_animation("Dive"):
		# Hold a neutral base. SquashRigModifier samples the simulation clock,
		# including late network entry and paused frames.
		var dive_base := rest_clip(skel,anim)
		dive_base.length = actor.finish if actor else 1.23
		lib.add_animation("Dive",dive_base)
	for clip in ["Idle","Walking","Running"]:
		lib.get_animation(clip).loop_mode = Animation.LOOP_LINEAR
	lib.get_animation("FistPump").loop_mode = Animation.LOOP_NONE
	var machine := AnimationNodeStateMachine.new()
	# Both cycles run on the same one-second clock, even at zero blend weight.
	var gait := AnimationNodeBlendSpace1D.new()
	gait.sync = true
	gait.min_space = 0
	gait.max_space = 2
	gait.add_blend_point(node_for("Idle"),0,-1,"Rest")
	for clip in ["Walking","Running"]:
		var cycle := node_for(clip)
		cycle.use_custom_timeline = true
		cycle.timeline_length = 1
		cycle.stretch_time_scale = true
		cycle.loop_mode = Animation.LOOP_LINEAR
		gait.add_blend_point(cycle,1 if clip=="Walking" else 2,-1,clip)
	# The web rig generates defensive footwork procedurally, with a separate
	# normalized gait cycle. Bake that cycle on each skin's own bind pose.
	var shuffle := AnimationNodeBlendSpace2D.new()
	shuffle.sync = true
	shuffle.min_space = Vector2(-1,-1)
	shuffle.max_space = Vector2(1,1)
	var directions: Array[Vector2] = [Vector2.ZERO,Vector2.LEFT,Vector2.RIGHT,
		Vector2.UP,Vector2.DOWN,Vector2(-1,-1),Vector2(1,-1),Vector2(-1,1),Vector2(1,1)]
	var names := ["Shuffle","ShuffleLeft","ShuffleRight","ShuffleForward","ShuffleBack",
		"ShuffleForwardLeft","ShuffleForwardRight","ShuffleBackLeft","ShuffleBackRight"]
	for i: int in directions.size():
		lib.add_animation(names[i],shuffle_clip(skel,anim,directions[i].normalized()))
		shuffle.add_blend_point(node_for(names[i]),directions[i].normalized(),-1,names[i])
	var move := AnimationNodeBlendTree.new()
	move.add_node("Gait",gait)
	move.add_node("Cadence",AnimationNodeTimeScale.new())
	move.connect_node("Cadence",0,"Gait")
	move.add_node("Shuffle",shuffle)
	move.add_node("ShuffleCadence",AnimationNodeTimeScale.new())
	var footwork := AnimationNodeBlend2.new()
	footwork.sync = true
	move.add_node("Footwork",footwork)
	move.connect_node("ShuffleCadence",0,"Shuffle")
	move.connect_node("Footwork",0,"Cadence")
	move.connect_node("Footwork",1,"ShuffleCadence")
	move.connect_node("output",0,"Footwork")
	machine.add_node("Move",move)
	# Re-enabling the tree after a replay returns it to Start on both players.
	var start_move := AnimationNodeStateMachineTransition.new()
	start_move.advance_mode = AnimationNodeStateMachineTransition.ADVANCE_MODE_AUTO
	machine.add_transition(&"Start",&"Move",start_move)
	for clip: StringName in [&"Dive",&"FistPump"]:
		machine.add_node(clip,node_for(clip))
		var enter := AnimationNodeStateMachineTransition.new()
		enter.xfade_time = .04 if clip=="Dive" else .14
		machine.add_transition("Move",clip,enter)
		var leave := AnimationNodeStateMachineTransition.new()
		if clip!=&"Dive":
			leave.advance_mode = AnimationNodeStateMachineTransition.ADVANCE_MODE_AUTO
			leave.switch_mode = AnimationNodeStateMachineTransition.SWITCH_MODE_AT_END
		leave.xfade_time = .06 if clip=="Dive" else .2
		leave.reset = false
		machine.add_transition(clip,"Move",leave)
	tree = AnimationTree.new()
	add_child(tree)
	tree.anim_player = tree.get_path_to(anim)
	tree.tree_root = machine
	tree.callback_mode_process = AnimationMixer.ANIMATION_CALLBACK_MODE_PROCESS_IDLE
	skel.modifier_callback_mode_process = Skeleton3D.MODIFIER_CALLBACK_MODE_PROCESS_IDLE
	tree.process_priority = process_priority+1
	# Sample the damped inputs, mix the clips, then modify that frame's pose.
	skel.process_priority = tree.process_priority+1
	tree.active = true
	playback = tree.get("parameters/playback") as AnimationNodeStateMachinePlayback
	playback.state_finished.connect(finished)

func node_for(clip: StringName) -> AnimationNodeAnimation:
	var node := AnimationNodeAnimation.new()
	node.animation = clip
	return node

func rest_clip(s: Skeleton3D,a: AnimationPlayer) -> Animation:
	var clip := Animation.new()
	var path := str(a.get_node(a.root_node).get_path_to(s))
	for i: int in s.get_bone_count():
		var label := s.get_bone_name(i)
		var rest := s.get_bone_rest(i)
		var track := clip.add_track(Animation.TYPE_ROTATION_3D)
		clip.track_set_path(track,NodePath(path+":"+label))
		clip.rotation_track_insert_key(track,0,rest.basis.get_rotation_quaternion())
		if label=="Bone_000":
			var root := clip.add_track(Animation.TYPE_POSITION_3D)
			clip.track_set_path(root,NodePath(path+":"+label))
			clip.position_track_insert_key(root,0,rest.origin)
	return clip

# The source uses Bone_007/006/005/004 (left) and 011/010/009/008
# (right), a crouched pelvis and two-bone ankle IK. Work in rig-local
# metres before converting keys back to each skeleton's bone space.
func shuffle_clip(s: Skeleton3D,a: AnimationPlayer,direction: Vector2) -> Animation:
	var clip := rest_clip(s,a)
	clip.loop_mode = Animation.LOOP_LINEAR
	var frame := global_transform.affine_inverse()*s.global_transform
	var inv := frame.affine_inverse()
	var path := str(a.get_node(a.root_node).get_path_to(s))
	var hips := s.find_bone("Bone_000")
	var hip_rest := s.get_bone_rest(hips)
	var root_track := clip.find_track(NodePath(path+":Bone_000"),Animation.TYPE_POSITION_3D)
	var grip: Dictionary = s.get_meta("grip")
	for label: String in grip:
		var track := clip.find_track(NodePath(path+":"+label),Animation.TYPE_ROTATION_3D)
		clip.rotation_track_insert_key(track,0,grip[label])
	for key: int in range(61):
		var phase := key/60.0
		var moving := float(direction!=Vector2.ZERO)
		var drop := .093+.047-.031*moving*absf(sin(TAU*phase))
		var offset := Vector3(0,-drop,.035)
		var hip_pos := hip_rest.origin+inv.basis*offset
		clip.position_track_insert_key(root_track,phase,hip_pos)
		# Counter-rotate the upper body with the support foot. Keep the hip
		# transform used by both leg solves intact, even at full shuffle.
		var stride := moving*sin(TAU*phase)
		for part: int in 3:
			var label := "Bone_%03d"%(3-part)
			var track := clip.find_track(NodePath(path+":"+label),Animation.TYPE_ROTATION_3D)
			var bind := s.get_bone_rest(s.find_bone(label)).basis.get_rotation_quaternion()
			var turn := Quaternion(Vector3.UP,-.17*stride*SquashRigModifier.TURN[part])
			clip.rotation_track_insert_key(track,phase,bind*turn)
		for leg: int in 2:
			var sign_value := -1.0 if leg==0 else 1.0
			var upper := s.find_bone("Bone_%03d"%(7+4*leg))
			var knee := s.find_bone("Bone_%03d"%(6+4*leg))
			var foot := s.find_bone("Bone_%03d"%(5+4*leg))
			var toe := s.find_bone("Bone_%03d"%(4+4*leg))
			var upper_rest := frame*s.get_bone_global_rest(upper)
			var knee_rest := frame*s.get_bone_global_rest(knee)
			var foot_rest := frame*s.get_bone_global_rest(foot)
			var h := upper_rest.origin+offset
			var p := fposmod(phase+leg*.5,1)
			var lift := 0.0 if p<.5 else sin((p-.5)*TAU)
			var travel := .8*moving*(.25-p if p<.5 else .5*smoothstep(0,1,2*p-1)-.25)
			var toe_rise := .08*moving
			var target := foot_rest.origin+Vector3(
				-sign_value*(.032+.083)-direction.x*travel,
				.084*moving*lift+.081*toe_rise,
				-direction.y*travel+.072*toe_rise+.048*sign_value)
			var hint := Vector3(-sign_value*.19-direction.x*moving*.26,0,1)
			var line := target-h
			var first := upper_rest.origin.distance_to(knee_rest.origin)
			var second := knee_rest.origin.distance_to(foot_rest.origin)
			var limit := first+second-.003
			var radius := sqrt(maxf(0,limit*limit-line.y*line.y))
			var horizontal := Vector2(line.x,line.z)
			if horizontal.length()>radius:
				horizontal = horizontal.limit_length(radius)
				line.x = horizontal.x
				line.z = horizontal.y
			var distance := clampf(line.length(),absf(first-second)+.01,limit)
			var axis := line.normalized()
			var along := (first*first+distance*distance-second*second)/(2*distance)
			var pole := (hint-axis*axis.dot(hint)).normalized()
			var k := h+axis*along+pole*sqrt(maxf(0,first*first-along*along))
			var ankle := h+axis*distance
			var upper_basis := Basis(Quaternion((knee_rest.origin-upper_rest.origin).normalized(),(k-h).normalized()))*upper_rest.basis
			var knee_base := upper_basis*upper_rest.basis.inverse()*knee_rest.basis
			var lower_dir := knee_base*(knee_rest.basis.inverse()*(foot_rest.origin-knee_rest.origin))
			var knee_basis := Basis(Quaternion(lower_dir.normalized(),(ankle-k).normalized()))*knee_base
			var foot_basis := Basis(Vector3.UP,-sign_value*.08)*Basis(Vector3.LEFT,-.62*toe_rise)*foot_rest.basis
			var parent_basis := (frame*s.get_bone_global_rest(s.get_bone_parent(upper))).basis
			var bases: Array[Basis] = [parent_basis.inverse()*upper_basis,upper_basis.inverse()*knee_basis,
				knee_basis.inverse()*foot_basis,s.get_bone_rest(toe).basis*Basis(Vector3.RIGHT,.5*toe_rise)]
			var bones: Array[int] = [upper,knee,foot,toe]
			for j: int in bones.size():
				var track := clip.find_track(NodePath(path+":"+s.get_bone_name(bones[j])),Animation.TYPE_ROTATION_3D)
				clip.rotation_track_insert_key(track,phase,bases[j].orthonormalized().get_rotation_quaternion())
	return clip

func finished(which: StringName) -> void:
	if which=="FistPump" and actor:
		celebrating = false
		if actor.state==SquashPlayer.State.CELEBRATE:
			actor.state = SquashPlayer.State.IDLE

func flash() -> void:
	flash_strength = 1.0
	update_flash()

func update_flash() -> void:
	for mesh_instance: MeshInstance3D in flash_meshes:
		mesh_instance.set_instance_shader_parameter("hit_flash",flash_strength*.25)

func sync_held_ball() -> void:
	# BoneAttachment updates after the idle modifier, between physics ticks.
	if actor.ball and actor.ball.held_socket==serve_socket and not replay_pose:
		actor.ball.follow_hand()

func _process(dt: float) -> void:
	if replay_pose:
		return
	if cinematic_pose:
		modifier.update_motion(dt,rotation.y-PI,true)
		return
	if flash_strength>0:
		flash_strength = maxf(0,flash_strength-dt*12)
		update_flash()
	if not actor:
		return
	var target := -actor.face
	var rate := 32.0 if actor.shuffled else 23.0
	rotation.y = lerp_angle(rotation.y,PI+target,1-exp(-rate*dt))
	if actor.dive>=0:
		var align := smoothstep(0,actor.launch_time,actor.dive)*(1-smoothstep(actor.rise,actor.finish,actor.dive))
		rotation.y = lerp_angle(PI+target,atan2(actor.heading.x,actor.heading.y),align)
	elif actor.serve_phase!=SquashPlayer.ServePhase.NONE:
		rotation.y = PI+lerp_angle(target,actor.serve_yaw(),actor.serve_weight())
	motion_speed = lerpf(motion_speed,actor.velocity.length(),1-exp(-18*dt))
	# Damping speed alone can still cross the entire Idle/Walk interval
	# in one frame when effort starts. Smooth the actual blend coordinate.
	var speed := actor.velocity.length()
	var gait_target := smoothstep(.09,.87,speed)+smoothstep(2.1,4.3,speed)
	gait_blend = lerpf(gait_blend,gait_target,1-exp(-11*dt))
	tree.set("parameters/Move/Gait/blend_position",gait_blend)
	tree.set("parameters/Move/Cadence/scale",clampf(motion_speed/2.1,.45,1.0)+maxf(0,motion_speed-2.1)*.18)
	# Project velocity onto the rendered character's local right/forward
	# axes, matching the web gait's across/along calculation.
	var yaw := rotation.y-PI
	var local := actor.velocity.rotated(yaw)
	var normalized := local/maxf(1,actor.velocity.length())
	shuffle_direction = shuffle_direction.lerp(normalized,1-exp(-18*dt))
	var strafe := smoothstep(.28,.84,absf(shuffle_direction.x))
	var moving := smoothstep(.09,.87,motion_speed)
	var shuffle_target := maxf(float(actor.shuffled),strafe*moving)
	if actor.lunging or actor.dive>=0 or actor.effort>0:
		shuffle_target = 0
	shuffle_weight = lerpf(shuffle_weight,shuffle_target,1-exp(-22*dt))
	tree.set("parameters/Move/Shuffle/blend_position",shuffle_direction*moving)
	tree.set("parameters/Move/ShuffleCadence/scale",minf(3.6,motion_speed/.8))
	tree.set("parameters/Move/Footwork/blend_amount",shuffle_weight)
	modifier.idle = 1.0-minf(1.0,gait_blend)
	modifier.shuffle = shuffle_weight
	var full_body := actor.dive>=0 or actor.state==SquashPlayer.State.CELEBRATE or celebrating
	modifier.update_motion(dt,yaw,full_body or playback.get_current_node()==&"FistPump")
	if actor.dive>=0 and not diving:
		modifier.launch_pose.assign(modifier.rendered)
		modifier.launch_targets.clear()
	if actor.dive>=0 and (not diving or playback.get_current_node()==&"Move"):
		playback.travel("Dive")
	elif diving and actor.dive<0:
		playback.travel("Move")
	diving = actor.dive>=0
	if actor.state==SquashPlayer.State.CELEBRATE and not celebrating:
		celebrating = true
		playback.travel("FistPump")

func _exit_tree() -> void:
	for node: Node in find_children("*","MeshInstance3D",true,false):
		var mesh := node as MeshInstance3D
		for i: int in mesh.get_surface_override_material_count():
			mesh.set_surface_override_material(i,null)

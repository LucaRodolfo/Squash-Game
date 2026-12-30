class_name SquashRigModifier
extends SkeletonModifier3D

@export_group("Ready stance")
@export_range(0, 3, .05) var idle_breath_deg: float = 1.2
@export_range(0, .025, .001) var idle_bounce_amp: float = .009
@export_range(0, 35, 1) var ready_lift_deg: float = 20.0
@export_range(0, 70, 1) var gaze_yaw_max_deg: float = 54.0
@export_range(0, 40, 1) var gaze_pitch_max_deg: float = 28.0
@export_range(1, 40, 1) var gaze_damping_rate: float = 13.0
@export_range(0, .06, .002) var split_depth_m: float = .036
@export_group("Ghosting")
@export_range(0, .32, .01) var pickup_depth_m: float = .25
@export_range(0, 1.5, .05) var zone_strength: float = 1.0
@export_range(0, 1.5, .05) var stroke_strength: float = 1.0
@export_range(0, 1.5, .05) var balance_strength: float = 1.0
@export_range(0, 85, 1) var coil_max_deg: float = 72.0

@export_group("Footwork and stroke")
@export_range(0, 32, 1) var lateral_bend_max_deg: float = 24.0
@export_range(0, 55, 1) var forward_lean_max_deg: float = 46.0
@export_range(1, 50, 1) var spine_damping_rate: float = 24.0
@export_range(0, 1, .01) var reach_extension_strength: float = .9
@export_range(0, 15, 1) var shoulder_reach_max_deg: float = 12.0
@export_range(0, 95, 1) var arm_reach_max_deg: float = 78.0
@export_range(60, 135, 1) var shoulder_arc_max_deg: float = 115.0
@export_range(0, 70, 1) var forearm_roll_max_deg: float = 52.0
@export_range(1, 80, 1) var reach_damping_rate: float = 42.0

const ServePhase = SquashPlayer.ServePhase
const Rig = preload("res://scripts/Rig.gd")
var launch_targets: Array[Quaternion] = []
var launch_pose: Array[Transform3D] = []
var rig: CharacterRig
var racket_local: Transform3D
var racket_bounds: AABB
var surface_vertices: PackedVector3Array
var surface_indices: PackedInt32Array
var surface_weights: PackedFloat32Array
var candidates: Array[PackedInt32Array] = []
var skin_world: Array[Transform3D] = []
var bind_boxes: Array[AABB] = []
var bind_joints := PackedInt32Array()
var bind_inverse: Array[Transform3D] = []

# Spine, Spine1, Spine2 in hierarchy order (003 -> 002 -> 001).
const TURN: Array[float] = [.23,.34,.43] # Baked shuffle
const SPINE_SHARE: Array[float] = [.25,.35,.4]

# Depth rows mirror across the centre line. Hip drop (m), pitch, outward
# bank and shoulder closure (degrees). Blend through midcourt, never snap.
const FRONT := Vector4(.061,10,7,5)
const MID := Vector4(.014,1,3,3)
const REAR := Vector4(.026,3,4,19)
const VOLLEY := 4
const PICKUP := 5

class GhostingPoseProfile:
	# Model-space pitch, outward bank and coil in degrees. Positive coil
	# loads the racket side, negative coil releases across the body.
	var prep: Vector3
	var strike: Vector3
	var through: Vector3
	var arm_lift: Vector3 # upper arm at prep, contact and finish (degrees)
	var finish: float
	var recovery: float

	func _init(prepare: Vector3, hit: Vector3, follow: Vector3, lift: Vector3, seconds: float, recover: float) -> void:
		prep = prepare
		strike = hit
		through = follow
		arm_lift = lift
		finish = seconds
		recovery = recover

# Timings are tuned to the game's contact window. The film shows the
# high takeback (43.7), low reach (24.9) and stretched save (69.1).
var profiles: Dictionary[int,GhostingPoseProfile] = {
	SquashPlayer.Shot.DRIVE: GhostingPoseProfile.new(Vector3(3,3,43),Vector3(2,7,23),
		Vector3(5,1,-49),Vector3(30,0,9),.164,.36),
	SquashPlayer.Shot.DROP: GhostingPoseProfile.new(Vector3(6,4,25),Vector3(9,8,14),
		Vector3(5,4,-17),Vector3(18,-12,-8),.112,.265),
	SquashPlayer.Shot.LOB: GhostingPoseProfile.new(Vector3(5,3,29),Vector3(7,6,18),
		Vector3(-5,0,-27),Vector3(13,-9,34),.195,.36),
	SquashPlayer.Shot.BOAST: GhostingPoseProfile.new(Vector3(4,6,49),Vector3(5,10,37),
		Vector3(4,5,-21),Vector3(26,-5,2),.145,.32),
	VOLLEY: GhostingPoseProfile.new(Vector3(0,1,16),Vector3(-2,3,8),
		Vector3(0,1,-12),Vector3(25,12,6),.078,.205),
	PICKUP: GhostingPoseProfile.new(Vector3(8,6,19),Vector3(12,11,11),
		Vector3(7,6,-14),Vector3(10,-16,-6),.105,.305),
}
var zone: Vector4
var stroke: Vector3
var prep: float
var lift_angle: float
var finish_target: Vector3
var balance: float
var split_age := INF
var split: float
var actor: SquashPlayer
var idle := 1.0
var shuffle := 0.0
var extension := 0.0
var contact_offset: Vector3
var bones := PackedInt32Array()
var meters_per_unit: float
var sole_lift: Vector2
var strings_in_hand: Vector3
var elbow_axis: Vector3
var breath_phase := 0.0
var lunge := 0.0
var effort := 0.0
var weight: float
var lean: Vector2
var gaze: Vector2
var twist := 0.0
var load := 0.0
var sweep := 0.0
var action := 0.0
var hit_side := 1.0
var age := INF
var expected := .06
var last_time := -1.0
var clock := 0.0
var shot := 0
var reach: Vector2
var side: float = 1
var height: float = 1
var rendered: Array[Transform3D] = []
var replaying := false
var celebration_move: int = -1
var celebration_time: float

func _ready() -> void:
	var skel := get_skeleton()
	meters_per_unit = skel.global_basis.y.length()
	for id: int in 22:
		var index := skel.find_bone("Bone_%03d"%id)
		assert(index>=0,"Missing rig bone %d"%id)
		bones.append(index)
	for node: Node in skel.get_children():
		if node is BoneAttachment3D and node.bone_name==&"Bone_012":
			var racket := node.get_child(0) as Node3D
			racket_local = racket.transform
			for mesh: MeshInstance3D in racket.find_children("*","MeshInstance3D",true,false):
				var relative := racket.global_transform.affine_inverse()*mesh.global_transform
				racket_bounds = racket_bounds.merge(relative*mesh.mesh.get_aabb())
			strings_in_hand = racket.transform*Vector3(0,-.47,0)
	# The flexion plane travels with the upper arm, including baked swings.
	var arm := skel.get_bone_global_rest(bones[14]).basis
	elbow_axis = (arm.inverse()*Vector3.LEFT).slide(skel.get_bone_rest(bones[13]).origin.normalized()).normalized()
	# Prepare the skin lookup at rig creation, outside the launch frame.
	if actor:
		build_dive_bounds(skel)
	rendered.resize(skel.get_bone_count())
	cache_pose(skel)

func cache_pose(skel: Skeleton3D) -> void:
	for i: int in rendered.size():
		rendered[i] = skel.get_bone_pose(i)

func apply_cached() -> void:
	var skel := get_skeleton()
	for i: int in rendered.size():
		skel.set_bone_pose(i,rendered[i])


func on_split_step() -> void:
	split_age = 0.0

# Volley and defensive pickup are visual variants of a drive. Keep the
# explicit drop, lob and boast intent even on a low ball or a volley.
func pose_kind(kind: int, offset: Vector3, unbounced: bool) -> int:
	if kind!=SquashPlayer.Shot.DRIVE:
		return kind
	if offset.y<.45 and (actor.lunging or actor.flat(offset).length()>.82):
		return PICKUP
	if unbounced and offset.y>=.75:
		return VOLLEY
	return kind

func on_hit(_id: int, kind: int, _speed: float, forehand: bool) -> void:
	if actor.dive<0:
		age = 0
		shot = kind
		hit_side = 1 if forehand else -1
		# The next rendered frame may already see the outgoing ball.
		if actor.ball:
			contact_offset = actor.ball.position-actor.position
			shot = pose_kind(kind,contact_offset,actor.animation_volley or
				(actor.ball.reached_front and actor.ball.bounce_count==0))

func update_stance(delta: float, yaw: float, full: bool) -> void:
	var pos := actor.flat(actor.position)+actor.velocity*.12
	var shape := MID.lerp(FRONT,1.0-smoothstep(1.8,4.9,pos.y))
	shape = shape.lerp(REAR,smoothstep(6.0,8.8,pos.y))
	var outward := smoothstep(.25,2.3,absf(pos.x))*signf(pos.x)
	# Project wallward motion into the rendered facing frame. A runner
	# looking toward the back wall has the opposite lateral axis.
	var wall := outward*cos(yaw)
	var intent := maxf(maxf(prep,action),maxf(lunge,.6*smoothstep(.1,2.0,actor.velocity.length())))
	var bias := Vector4(shape.x,deg_to_rad(shape.y),deg_to_rad(shape.z)*wall,-deg_to_rad(shape.w)*wall)
	zone = zone.lerp(bias*zone_strength*intent,1.0-exp(-spine_damping_rate*delta))
	if full:
		split_age = INF
	var impulse := beat(split_age,0,.046,.055,.105)*(-.42)+beat(split_age,.055,.125,.14,.265)
	split = lerpf(split,impulse*idle,1.0-exp(-42.0*delta))
	split_age += delta

func approach(offset: Vector3, velocity: Vector2) -> float:
	var flat := Vector2(offset.x,offset.z)
	var outside := flat.length_squared()-1.3*1.3
	var dot := flat.dot(velocity)
	var speed2 := velocity.length_squared()
	var disc := dot*dot-speed2*outside
	if outside>0 and (dot>=0 or disc<0):
		return 0
	var horizontal := (-dot-sqrt(disc))/speed2 if outside>0 else 0.0
	var vy := actor.ball.velocity.y
	return maxf(horizontal,(2.35-offset.y)/vy if offset.y>2.35 and vy<0 else 0.0)

func rotate_bone(s: Skeleton3D,id: int,axis: Vector3,angle: float) -> void:
	var bone := bones[id]
	# Convert the model-space axis through the animated joint, including
	# any parent turns already applied in this modifier pass.
	var local_axis := s.get_bone_global_pose(bone).basis.orthonormalized().transposed()*axis
	var additive := Quaternion(local_axis.normalized(),angle*weight)
	s.set_bone_pose_rotation(bone,s.get_bone_pose_rotation(bone)*additive)

# Advance once per idle frame with CharacterRig's AnimationTree parameters.
func update_motion(delta: float,yaw: float,full: bool) -> void:
	var blend := 1-exp(-delta*14)
	weight = lerpf(weight,0 if full else 1,1-exp(-delta*(60 if full else 22)))
	if actor.dive>=0:
		# Analytic exponential gives the same result when a packet skips frames.
		weight = 1.0-exp(-rig.dive_recovery_blend_rate*maxf(0,actor.dive-actor.rise))
	if full and weight<.001:
		weight = 0
	var v := actor.velocity
	var local_speed := v.rotated(yaw)/maxf(1,v.length())
	var run := smoothstep(2.1,4.3,v.length())
	var cut := sin(PI*clampf(actor.cut/actor.cut_duration,0,1))
	var bank := local_speed.x*(.13*(1-idle)+.16*cut)
	var pitch := -local_speed.y*(.075+.13*run)
	lunge = lerpf(lunge,float(actor.lunging or actor.bonus>.92),1-exp(-delta*(20 if actor.lunging else 11)))
	effort = lerpf(effort,float(actor.effort>0),blend)
	breath_phase = fposmod(breath_phase+delta*2.5,TAU)
	var start := actor.swing>=0 and (last_time<0 or actor.swing<last_time)
	if start:
		clock = actor.swing
		expected = .06
		if not actor.struck:
			age = INF
	elif actor.swing>=0:
		clock = clampf(clock+delta,actor.swing,actor.swing+.017)
	else:
		clock = -1
	last_time = actor.swing
	if full:
		age = INF
	var look := Vector2.ZERO
	var contacted := age<.36 or (is_finite(age) and clock>=0 and actor.struck)
	var queued := actor.controls.swing_held or actor.controls.swing_released
	var anticipation := float(queued)
	var live := actor.ball and actor.ball.active
	if live:
		var offset := actor.ball.position-actor.position
		var local := Vector2(offset.x,offset.z).rotated(yaw)
		# Project from the animated hips. Rig +Z is forward, +X is player left.
		var hips := rendered[bones[0]].origin*meters_per_unit
		var across := local.x+hips.x
		bank += .07*clampf(across,-1,1)*(1-smoothstep(1.2,3.5,local.length()))
		var yaw_limit := deg_to_rad(gaze_yaw_max_deg)
		var pitch_limit := deg_to_rad(gaze_pitch_max_deg)
		# Lose sight directly behind the head instead of flipping between
		# opposite yaw limits as the hips shift across the ball's line.
		look.x = clampf(atan2(across,maxf(.08,-local.y-hips.z)),-yaw_limit,yaw_limit)
		look.y = clampf(atan2(offset.y-hips.y-.5,local.length()),-pitch_limit,pitch_limit)
		look *= smoothstep(.05,.25,local.length())
		if not contacted:
			if start or (clock>=0 and clock<expected-.06):
				expected = clampf(clock+approach(offset,actor.flat(actor.ball.velocity)-v),.06,.3)
			var lead := maxf(0,expected-clock) if actor.swing>=0 else 0.0
			var relative := actor.ball.velocity-Vector3(v.x,0,v.y)
			if clock<0 and actor.eligible and actor.ball.reached_front:
				var flat := actor.flat(offset)
				var closing := -flat.normalized().dot(actor.flat(relative))
				var near := 1.0-smoothstep(1.25,3.9,flat.length())
				if closing>0 or flat.length()<1.3:
					anticipation = maxf(anticipation,near)
					lead = clampf((flat.length()-.9)/maxf(.1,closing),0,.12)
			contact_offset = offset+relative*lead
	var tracking := live or contacted
	var target_offset := contact_offset if tracking else Vector3.UP
	var aim := actor.flat(target_offset).rotated(yaw).limit_length(1.3)
	var aim_blend := 1-exp(-delta*reach_damping_rate) if clock>=0 or contacted else blend
	reach = reach.lerp(aim,aim_blend)
	height = lerpf(height,clampf(target_offset.y,.15,2.35),aim_blend)
	gaze = gaze.lerp(look,1-exp(-gaze_damping_rate*delta))
	lean = lean.lerp(Vector2(bank,pitch),1-exp(-spine_damping_rate*delta))
	# Stroke.update: hold until contact, compress misses, keep late hits alive.
	if contacted:
		side = lerpf(side,hit_side,aim_blend)
	elif live:
		side = lerpf(side,1 if ShotResolver.forehand(reach.x,height) else -1,aim_blend)
	if not contacted:
		var kind := actor.kind if clock>=0 else actor.controls.shot_type
		if clock<0 and not queued and actor.controls.channel==PlayerInputChannel.Channel.GAMEPAD:
			# The pad retains its previous gesture until the next trigger.
			kind = SquashPlayer.Shot.DRIVE
		shot = pose_kind(kind,target_offset,live and actor.ball.reached_front and actor.ball.bounce_count==0)
	if clock>=0 and clock<expected:
		anticipation = 1.0
	update_stroke(delta,tracking,contacted,0.0 if full else anticipation)
	update_stance(delta,yaw,full)
	age += delta

func update_stroke(delta: float, tracking: bool, contacted: bool, anticipation: float) -> void:
	var profile := profiles[shot]
	var miss := minf(.3,expected+.055)
	var elapsed := age if contacted else maxf(0,clock-miss)*.36/(.42-miss)
	var follow := 1.0-pow(1-minf(1,elapsed/profile.finish),2)
	var out := smoothstep(profile.finish*.84,profile.recovery,elapsed)
	var wind := 1.0 if contacted else smoothstep(expected-.06,expected,clock)
	var attack := wind*(1-out)
	var prepare := anticipation*(1.0-wind)
	var arm := 1.0-exp(-delta*(39+70*attack))
	prep = lerpf(prep,prepare,arm)
	action = lerpf(action,attack,arm)
	load = lerpf(load,lerpf(.12,1.0,attack)+.45*prepare,arm)
	sweep = lerpf(sweep,follow*attack,arm)
	var angles := profile.prep*prepare+profile.strike.lerp(profile.through,follow)*attack
	var lift := profile.arm_lift
	var raise_arm := lift.x*prepare+lerpf(lift.y,lift.z,follow)*attack
	lift_angle = lerpf(lift_angle,deg_to_rad(raise_arm)*stroke_strength,arm)
	var arc := clampf(-profile.through.z/45.0,.18,1.0)
	var finish_point := Vector3(lerpf(-reach.x,side*.55,arc),maxf(.62,height+.2+deg_to_rad(lift.z)),.94)
	finish_target = finish_target.lerp(finish_point,arm)
	var across := clampf(reach.x*1.6,-1,1)
	var target := Vector3(angles.x,angles.y*across,-angles.z*side)*(PI/180.0)*stroke_strength
	stroke = stroke.lerp(target,1.0-exp(-delta*(spine_damping_rate+45*attack)))
	# The dominant arm crosses the trunk on backhands.
	var cross_body := maxf(0,-across)*(.25+.15*absf(reach.x))
	var turn := cross_body*(prepare+attack*(1.0-follow))
	twist = lerpf(twist,turn,arm)
	var forward := smoothstep(.24,1.12,-reach.y)
	var low := 1.0-smoothstep(.22,1.05,height)
	var lateral := smoothstep(.55,1.23,absf(reach.x))
	var stretch := maxf(maxf(forward,lateral),low*smoothstep(.04,.55,-reach.y))
	var lead := 1.0 if contacted else smoothstep(expected-.095,expected,clock)
	var drive := maxf(lead*(1.0-smoothstep(.025,profile.finish,elapsed)),.68*lunge)
	var demand := stretch*maxf(drive,.28*prepare) if tracking else 0.0
	extension = lerpf(extension,demand,1.0-exp(-delta*reach_damping_rate))
	var counter := (.62*prepare+attack*(1.0-.6*follow))*(.65+.35*stretch)
	balance = lerpf(balance,counter*balance_strength,1.0-exp(-delta*spine_damping_rate))

# Work from this frame's ankle targets, including any lift in the gait.
# Bending the knees around a forward pole preserves the two segment lengths.
func plant_leg(s: Skeleton3D, thigh: int, ankle: Transform3D) -> void:
	var upper := bones[thigh]
	var knee := bones[thigh-1]
	var foot := bones[thigh-2]
	var hip := s.get_bone_global_pose(upper).origin
	var joint := s.get_bone_global_pose(knee).origin
	var end := s.get_bone_global_pose(foot).origin
	var top := hip.distance_to(joint)
	var bottom := joint.distance_to(end)
	var line := ankle.origin-hip
	var axis := line.normalized()
	var distance := clampf(line.length(),absf(top-bottom)+.0001,top+bottom)
	var along := (top*top+distance*distance-bottom*bottom)/(2*distance)
	var hint := Vector3(.18 if thigh==7 else -.18,0,1)
	var bend := (joint-hip).slide((end-hip).normalized())
	var pole := (bend+hint*(.002+.1*idle)*weight).slide(axis).normalized()
	var target := axis*along+pole*sqrt(maxf(0,top*top-along*along))
	var turn := Quaternion((joint-hip).normalized(),target.normalized())
	var lower := Quaternion((turn*(end-joint)).normalized(),(axis*distance-target).normalized())
	# Change rotations only. Rewriting global transforms also round-trips
	# unkeyed local translations and scales, introducing cumulative drift.
	var pelvis := s.get_bone_global_pose(bones[0]).basis.get_rotation_quaternion()
	var upper_rot := turn*s.get_bone_global_pose(upper).basis.get_rotation_quaternion()
	var knee_rot := lower*turn*s.get_bone_global_pose(knee).basis.get_rotation_quaternion()
	s.set_bone_pose_rotation(upper,(pelvis.inverse()*upper_rot).normalized())
	s.set_bone_pose_rotation(knee,(upper_rot.inverse()*knee_rot).normalized())
	s.set_bone_pose_rotation(foot,(knee_rot.inverse()*ankle.basis.get_rotation_quaternion()).normalized())

func stance(s: Skeleton3D, guard: float, low: float) -> void:
	var spring := sin(3*breath_phase)
	var drop := idle*(.057*(1-shuffle)+idle_bounce_amp*(1+.85*spring))
	var deep := low*maxf(extension,action)*(1.0-.65*sweep)
	drop += extension*.042+pickup_depth_m*deep+zone.x+split_depth_m*split
	var shift := guard*idle_bounce_amp*1.5*sin(2*breath_phase)
	shift += (.032*extension+.045*action+.13*deep)*reach.x+.22*zone.z
	var counter := -.15*(twist+stroke.z+zone.w)*maxf(idle,extension)-.22*lean.x*maxf(idle,shuffle)
	counter = clampf(counter,-.105,.105)
	if drop+absf(counter)+absf(shift)<.00001:
		return
	var left := s.get_bone_global_pose(bones[5])
	var right := s.get_bone_global_pose(bones[9])
	# A crossfade between two grounded rotations can dip below the floor.
	# Only pin stationary feet, leaving authored stride heights intact.
	left.origin.y = lerpf(left.origin.y,s.get_bone_global_rest(bones[5]).origin.y-sole_lift.x/meters_per_unit,idle*weight)
	right.origin.y = lerpf(right.origin.y,s.get_bone_global_rest(bones[9]).origin.y-sole_lift.y/meters_per_unit,idle*weight)
	# Stagger the planted stance toward the strike. Leave the moving
	# shuffle and authored stride intact.
	var plant := idle*(1.0-shuffle)*weight*maxf(.48*prep,maxf(extension,action))
	var step := (.14+.17*low)*plant*clampf(reach.x*2.0,-1,1)
	var width := (.055+.095*low)*plant
	left.origin += Vector3(width,0,-step)
	right.origin += Vector3(-width,0,step)
	var offset := Vector3(-shift,-drop,.055*extension+.10*deep)
	s.set_bone_pose_position(bones[0],s.get_bone_pose_position(bones[0])+offset*weight/meters_per_unit)
	rotate_bone(s,0,Vector3.UP,counter)
	plant_leg(s,7,left)
	plant_leg(s,11,right)

# Leave a soft bend at full extension, even on low, wide follow-throughs.
func limit_elbow(s: Skeleton3D) -> void:
	var shoulder := s.get_bone_global_pose(bones[14])
	var elbow := s.get_bone_global_pose(bones[13]).origin
	var hand := s.get_bone_global_pose(bones[12]).origin
	var axis := (shoulder.basis*elbow_axis).normalized()
	var flex := (elbow-shoulder.origin).signed_angle_to((hand-elbow).slide(axis),axis)
	rotate_bone(s,13,axis,clampf(flex,deg_to_rad(12),deg_to_rad(125))-flex)

# Rotate the entire chain toward contact. Neither segment length nor elbow
# flexion changes during the extra reach.
func reach_toward(s: Skeleton3D, id: int, child: int, point: Vector3, limit: float, amount: float) -> void:
	var origin := s.get_bone_global_pose(bones[id]).origin
	var tip := s.get_bone_global_pose(bones[child])
	var current := tip.origin-origin
	if child==12:
		current += tip.basis*strings_in_hand
	var desired := point-origin
	var axis := current.cross(desired)
	if axis.length_squared()>.00000001:
		var angle := current.angle_to(desired)
		var alignment := 1-smoothstep(2.6,PI,angle)
		rotate_bone(s,id,axis.normalized(),minf(angle,deg_to_rad(limit))*amount*alignment)

func limit_shoulder(s: Skeleton3D) -> void:
	var arm := bones[14]
	var rest := s.get_bone_rest(arm).basis.get_rotation_quaternion()
	var pose := s.get_bone_pose_rotation(arm)
	var angle := pose.angle_to(rest)
	var limit := deg_to_rad(shoulder_arc_max_deg)
	if angle>limit:
		s.set_bone_pose_rotation(arm,pose.slerp(rest,weight*(1.0-limit/angle)))

# Cock the racket by rolling around the forearm. The wrist, grip and
# attachment keep their calibrated local transforms on both skins.
func prepare_racket(s: Skeleton3D) -> void:
	var wrist := s.get_bone_global_pose(bones[12])
	var axis := (wrist.origin-s.get_bone_global_pose(bones[13]).origin).normalized()
	var shaft := (wrist.basis*strings_in_hand).slide(axis)
	var up := Vector3.UP.slide(axis)
	var limit := deg_to_rad(forearm_roll_max_deg)
	var roll := shaft.signed_angle_to(up,axis)
	var alignment := smoothstep(.05,.35,up.length())*(1.0-smoothstep(2.6,PI,absf(roll)))
	rotate_bone(s,13,axis,clampf(roll,-limit,limit)*prep*alignment)

# Compose the full rotation directly. An already aligned chain has an
# identity quaternion and no meaningful rotation axis.
func turn_joint(s: Skeleton3D, id: int, turn: Quaternion) -> void:
	var joint := bones[id]
	var parent := s.get_bone_global_pose(s.get_bone_parent(joint)).basis.get_rotation_quaternion()
	var local := parent.inverse()*turn*parent*s.get_bone_pose_rotation(joint)
	s.set_bone_pose_rotation(joint,local.normalized())

# Solve a wrist target in model metres. The elbow pole stays outside the
# torso, with a small bend even at full extension. Never move the grip.
func serve_arm(s: Skeleton3D, upper: int, wrist_m: Vector3, pole: Vector3) -> void:
	var a := s.get_bone_global_pose(bones[upper]).origin
	var b := s.get_bone_global_pose(bones[upper-1]).origin
	var c := s.get_bone_global_pose(bones[upper-2]).origin
	var ab := a.distance_to(b)
	var bc := b.distance_to(c)
	var line := wrist_m/meters_per_unit-a
	var axis := line.normalized()
	var d := clampf(line.length(),absf(ab-bc)+.01,ab+bc-.003)
	var along := (ab*ab-bc*bc+d*d)/(2*d)
	var elbow := axis*along+pole.slide(axis).normalized()*sqrt(maxf(0,ab*ab-along*along))
	var swing := Quaternion((b-a).normalized(),elbow.normalized())
	var bend := Quaternion((swing*(c-b)).normalized(),(axis*d-elbow).normalized())
	turn_joint(s,upper,swing)
	turn_joint(s,upper-1,bend)

# Distribute pronation into the forearm rather than folding the wrist
# around a rigid elbow. Rotation about this axis preserves the wrist IK.
func roll_arm(s: Skeleton3D, joint: int, local_axis: Vector3, direction: Vector3) -> void:
	var wrist := s.get_bone_global_pose(bones[joint-1])
	var axis := (wrist.origin-s.get_bone_global_pose(bones[joint]).origin).normalized()
	var from := (wrist.basis*local_axis).slide(axis)
	var to := direction.slide(axis)
	rotate_bone(s,joint,axis,from.signed_angle_to(to,axis))

func serve_pose(s: Skeleton3D) -> void:
	var phase := actor.serve_phase
	var t := actor.serve_progress
	var blend := actor.serve_weight()
	var original_weight := weight
	weight = 1
	# Keep the underlying walk/shuffle while moving within the box. Reuse
	# the same pose buffer to fade the entire body back during recovery.
	var moving := (1.0-idle) if phase<=ServePhase.SERVE_WINDUP else 0.0
	var left_foot := s.get_bone_global_pose(bones[5])
	var right_foot := s.get_bone_global_pose(bones[9])
	if blend<1:
		cache_pose(s)
	for id: int in bones:
		s.set_bone_pose_rotation(id,s.get_bone_rest(id).basis.get_rotation_quaternion())
	var wind := 0.0 if phase==ServePhase.SERVE_READY else smoothstep(0,1,t) if phase==ServePhase.SERVE_WINDUP else 1.0
	var flight := t if phase==ServePhase.SERVE_TOSS else float(phase>=ServePhase.SERVE_STRIKE)
	var through := 1.0-(1.0-t)*(1.0-t) if phase==ServePhase.SERVE_STRIKE else float(phase==ServePhase.SERVE_RECOVERY)
	var transfer := smoothstep(.12,.91,flight)
	var swing := smoothstep(.59,1,flight)
	var hips := s.get_bone_rest(bones[0]).origin
	var offset := Vector3(-.048*wind+.088*transfer,-.062-.026*wind+.033*transfer,-.04*wind+.135*transfer)
	s.set_bone_pose_position(bones[0],hips+offset/meters_per_unit)
	var hip_turn := -.21-.23*wind+.48*smoothstep(.35,.95,flight)+.16*through
	rotate_bone(s,0,Vector3.UP,hip_turn)
	for leg: int in 2:
		var thigh := 7+leg*4
		var ankle := s.get_bone_global_rest(bones[thigh-2])
		var step := Vector3(.012,0,.085+.12*transfer) if leg==0 else Vector3(-.02,0,-.07)
		step.y = -sole_lift[leg]
		ankle.origin += step/meters_per_unit
		ankle.basis = Basis(Vector3.UP,-.04 if leg==0 else -.48)*ankle.basis
		ankle = ankle.interpolate_with(left_foot if leg==0 else right_foot,moving)
		plant_leg(s,thigh,ankle)
	# Pelvis leads the uncoil. Rotate in model axes because both chest
	# bind frames are oblique and differ between the two skins.
	var coil := -.34-.48*wind+.68*swing+.61*through
	for part: int in 3:
		var share := SPINE_SHARE[part]
		rotate_bone(s,3-part,Vector3.RIGHT,(.13+.07*wind-.12*through)*share)
		rotate_bone(s,3-part,Vector3.UP,coil*share)
	for joint: int in [21,20]:
		rotate_bone(s,joint,Vector3.UP,clampf(-hip_turn-coil-.32,-.8,.94)*.5)
		rotate_bone(s,joint,Vector3.RIGHT,.12*(1.0-through))
	rotate_bone(s,15,Vector3.UP,-.16*wind+.25*swing)
	rotate_bone(s,19,Vector3.UP,-.12*wind+.2*transfer)
	var extend := smoothstep(.24,1,wind)
	var withdraw := smoothstep(.05,.8,flight)
	# Open the elbow from the left box so the ball clears the
	# silhouette when viewed through the back glass.
	var left_box := actor.serve_box<0
	var cradle := Vector3(.335,.99,.29) if left_box else Vector3(.16,.97,.29)
	var reach_out := Vector3(.24,1.105,.545) if left_box else Vector3(-.025,1.07,.49)
	var wall := smoothstep(2.55,2.9,absf(actor.position.x))
	if left_box:
		cradle.x -= .26*wall
		reach_out.x -= .21*wall
	var hand := cradle.lerp(reach_out,extend)
	hand.y -= .055*sin(PI*extend)
	hand = hand.lerp(Vector3(.48,1.22,.055),withdraw)
	serve_arm(s,18,hand,Vector3(.8,-1,-.2))
	# Wrist +Y runs toward the fingers. The palm opens up, then turns in.
	var fingers := Vector3((-.12 if left_box else -.48)-.38*wind+.98*withdraw,.04-.46*withdraw,1).normalized()
	var arm := s.get_bone_global_pose(bones[16]).origin-s.get_bone_global_pose(bones[17]).origin
	fingers = fingers.slerp(arm.normalized(),.25+.65*withdraw)
	var up := Vector3.UP.slide(fingers).normalized()
	var palm := Basis(-up,fingers,-up.cross(fingers))*Basis(Vector3.UP,-.36)
	roll_arm(s,17,Vector3.RIGHT,palm.x)
	var forearm := s.get_bone_global_pose(bones[17]).basis.orthonormalized()
	s.set_bone_pose_rotation(bones[16],(forearm.inverse()*palm).get_rotation_quaternion())

	# Shorten the takeback against the right wall, keeping the head high.
	var tuck := 0.0 if left_box else wall
	var wrist := Vector3(-.42,1.08,.21).lerp(Vector3(-.50+.19*tuck,1.49,-.22+.26*tuck),wind)
	var shaft := Vector3(-.53,.78,.30).lerp(Vector3(-.39+.19*tuck,.9,-.11+.39*tuck),wind).normalized()
	# Let the racket drop behind the wrist before accelerating forward.
	var lag := smoothstep(.33,.83,flight)*(1.0-swing)
	wrist += Vector3(-.085,-.33,.1)*lag
	shaft = shaft.slerp(Vector3(-.94,.06,-.33).normalized(),lag*(1.0-tuck))
	var strike_axis := Vector3(-.21,-.065,.455).normalized()
	var strike_wrist := SquashPlayer.SERVE_CONTACT-strike_axis*strings_in_hand.length()*meters_per_unit
	wrist = wrist.lerp(strike_wrist,swing).lerp(Vector3(.16,1.39,.43),through)
	shaft = shaft.slerp(strike_axis,swing).slerp(Vector3(.56,.8,.22).normalized(),through)
	serve_arm(s,14,wrist,Vector3(-1,-.8,-.32))
	roll_arm(s,13,strings_in_hand,shaft)
	var grip := s.get_bone_global_pose(bones[12])
	var turn := Quaternion((grip.basis*strings_in_hand).normalized(),shaft.normalized())
	turn_joint(s,12,turn)
	if blend<1:
		for id: int in bones:
			var rally := rendered[id].basis.get_rotation_quaternion()
			s.set_bone_pose_rotation(id,rally.slerp(s.get_bone_pose_rotation(id),blend))
		s.set_bone_pose_position(bones[0],rendered[bones[0]].origin.lerp(s.get_bone_pose_position(bones[0]),blend))
	weight = original_weight

func _process_modification_with_delta(_delta: float) -> void:
	var skel := get_skeleton()
	if skel == null:
		return
	if replaying:
		apply_cached()
		return
	Rig.hold(skel)
	if celebration_move>=0:
		celebrate(skel)
		cache_pose(skel)
		return
	if actor and actor.serve_phase!=ServePhase.NONE and actor.serve_phase!=ServePhase.SERVE_RECOVERY:
		serve_pose(skel)
		cache_pose(skel)
		return
	if actor and weight>0:
		movement_pose(skel)
	if actor and actor.dive>=0:
		dive_pose(skel)
		clear_dive(skel)
	cache_pose(skel)

func movement_pose(skel: Skeleton3D) -> void:
	var guard := idle*(1-action)*(1-lunge)
	var breath := deg_to_rad(idle_breath_deg)*sin(breath_phase)*guard
	var low := maxf(0,1-height)
	stance(skel,guard,low)
	var pitch := .17+lean.y+.22*effort*(1-action)+.17*lunge+zone.y+stroke.x
	pitch += low*load*.20+extension*(.30+.10*low)+breath-.08*gaze.y*guard+.045*split
	var pitch_limit := deg_to_rad(forward_lean_max_deg)
	pitch = clampf(pitch,-pitch_limit,pitch_limit)
	var bank := lean.x+.24*lunge*reach.x+zone.z+stroke.y
	var bank_limit := deg_to_rad(lateral_bend_max_deg)
	bank = clampf(bank,-bank_limit,bank_limit)
	var coil_limit := deg_to_rad(coil_max_deg)
	var coil := clampf(twist+stroke.z+zone.w-.1*gaze.x*guard,-coil_limit,coil_limit)
	# Model +X pitches toward +Z, +Z banks toward player right (-X).
	# Both Spine2 bind frames are oblique. Convert through the current pose.
	for part: int in 3:
		var share := SPINE_SHARE[part]
		rotate_bone(skel,3-part,Vector3.RIGHT,pitch*share)
		rotate_bone(skel,3-part,Vector3.BACK,bank*share)
		rotate_bone(skel,3-part,Vector3.UP,coil*share)
	var turn_limit := deg_to_rad(gaze_yaw_max_deg)
	var nod_limit := deg_to_rad(gaze_pitch_max_deg)
	var turn := clampf(-gaze.x-coil,-turn_limit,turn_limit)
	var nod := clampf(-gaze.y-pitch,-nod_limit,nod_limit)
	for joint: int in [21,20]:
		var share := .4 if joint==21 else .6
		rotate_bone(skel,joint,Vector3.UP,turn*share)
		rotate_bone(skel,joint,Vector3.RIGHT,nod*share)
	rotate_bone(skel,15,Vector3.BACK,-breath)
	rotate_bone(skel,19,Vector3.BACK,breath-.15*lunge)
	# Soften the free elbow and bring the racket in front of the body.
	rotate_bone(skel,18,Vector3.RIGHT,-.22*guard+.48*balance)
	rotate_bone(skel,18,Vector3.BACK,.8*balance)
	rotate_bone(skel,17,Vector3.RIGHT,-.65*guard)
	rotate_bone(skel,17,Vector3.UP,-.36*guard)
	var amount := maxf(extension,action)*reach_extension_strength
	rotate_bone(skel,15,Vector3.UP,clampf(coil*.32,-.20,.20))
	var lift := deg_to_rad(ready_lift_deg)*guard
	rotate_bone(skel,14,Vector3.RIGHT,-load*(.85+.6*(height-1))-.35*lift-lift_angle)
	rotate_bone(skel,14,Vector3.BACK,-.85*prep)
	rotate_bone(skel,14,Vector3.UP,load*(-.48*side+1.1*side*sweep)*(1-amount)+1.35*lift*(1-prep))
	rotate_bone(skel,13,Vector3.RIGHT,-.85+action*.55-.65*lift-.38*prep)
	rotate_bone(skel,13,Vector3.UP,(-.25-side*load*(1-2*sweep))*(1-.65*amount)+.6*lift)
	limit_elbow(skel)
	if prep>.0001:
		var high := Vector3(-.53*side,1.83,.28)/meters_per_unit
		reach_toward(skel,14,12,high,arm_reach_max_deg,.74*prep)
	if amount>.0001:
		var progress := clampf(sweep/maxf(.01,action),0,1)
		var point := Vector3(-reach.x,height,-reach.y).lerp(finish_target,progress)/meters_per_unit
		reach_toward(skel,15,14,point,shoulder_reach_max_deg,amount)
		reach_toward(skel,14,12,point,arm_reach_max_deg,amount)
		# Keep the returning hand ahead of the lead knee on a low backhand.
		var clear := low*sweep*maxf(0.0,-side)
		rotate_bone(skel,14,Vector3.RIGHT,-.72*clear)
	limit_shoulder(skel)
	if prep>.0001:
		prepare_racket(skel)
	if actor.serve_phase==ServePhase.SERVE_RECOVERY:
		serve_pose(skel)

func beat(t: float,a: float,b: float,c: float,d: float) -> float:
	return smoothstep(a,b,t)-smoothstep(c,d,t)

var celebration_racket: Node3D
var celebration_grip: Transform3D

func clear_celebration() -> void:
	celebration_move = -1
	if is_instance_valid(celebration_racket):
		celebration_racket.transform = celebration_grip

func aim_joint(s: Skeleton3D, joint: int, child: int, direction: Vector3) -> void:
	var index := s.find_bone("Bone_%03d"%joint)
	var next := s.find_bone("Bone_%03d"%child)
	var pose := s.get_bone_global_pose(index)
	var axis := (s.get_bone_global_pose(next).origin-pose.origin).normalized()
	var desired := (Vector3(-direction.x,direction.y,-direction.z)).normalized()
	# The skeleton is parented beneath the imported body; its model faces +Z.
	pose.basis = Basis(Quaternion(axis,desired))*pose.basis
	s.set_bone_global_pose(index,pose)

func celebrate(skel: Skeleton3D) -> void:
	var t := celebration_time
	var pump := celebration_move==0
	var twirl := celebration_move==1
	var flip := celebration_move==2
	var bowing := celebration_move==3
	var up := beat(t,.08,.52,.62,.86) if pump else 0.0
	var pull := beat(t,.6,.86,1.12,1.72) if pump else 0.0
	var curl := beat(t,0,.33,1.2,1.78) if pump else 0.0
	var bow := beat(t,.26,.85,1.03,1.69) if bowing else 0.0
	var salute := beat(t,0,.43,1.33,1.85) if bowing else 0.0
	var lift := beat(t,.2,.55,1.23,1.81) if flip else beat(t,0,.42,1.28,1.82) if twirl else 0.0
	var dip := beat(t,0,.27,.27,.55)+beat(t,1.23,1.36,1.36,1.62) if flip else 0.0
	var spin := smoothstep(.24,1.48,t)*TAU if twirl else 0.0
	var flick := sin(spin)*lift
	var catch_dip := beat(t,1.23,1.36,1.37,1.65) if flip else 0.0
	var flight := clampf((t-.55)/.68,0,1) if flip else 0.0
	var arc := 4.905*.68*.68*flight*(1-flight)
	var brace := beat(t,0,.21,.25,.56) if pump else 0.0
	var settle := beat(t,.44,.91,1.17,1.78) if bowing else 0.0
	var nod := beat(t,.16,.65,1.15,1.68) if bowing else 0.0
	var twist_angle := .33*up-.38*pull-.18*lift+.095*flick+.085*settle
	var old_weight := weight
	weight = 1
	var hip := skel.find_bone("Bone_000")
	var hips := skel.get_bone_global_pose(hip)
	hips.origin += Vector3(-(-.066*up+.067*pull+.036*flick+.041*catch_dip-.037*settle),-(.048+.04*brace+.072*pull+.044*dip+.035*bow-.021*up),0)
	skel.set_bone_global_pose(hip,hips)
	rotate_bone(skel,3,Vector3.RIGHT,.073+.14*brace+.23*pull-.12*up+.88*bow+.1*dip)
	rotate_bone(skel,1,Vector3.UP,twist_angle)
	var pitch := .13*up-.21*pull-.24*nod+.91*arc-.19*lift-.1*dip
	var gaze_angle := -.46*lift+.085*flick-.1*pull
	for joint: int in [20,21]:
		rotate_bone(skel,joint,Vector3.RIGHT,pitch*.5)
		rotate_bone(skel,joint,Vector3.UP,(gaze_angle-twist_angle*.6)*.5)
	aim_joint(skel,18,17,Vector3(-.32-.45*up+.21*salute,-1+1.65*up,-.1-.5*up-.75*salute))
	aim_joint(skel,17,16,Vector3(.09+.24*curl-.16*pull+.82*salute,-.9+1.77*curl+1.44*salute,-.35-.3*pull-.14*salute))
	aim_joint(skel,14,13,Vector3(.34+.72*lift+.17*flick,-1+.37*lift,-.1-.49*lift+.13*flick+.32*pull))
	aim_joint(skel,13,12,Vector3(.24+.24*flick+(.75 if twirl else .35)*lift,-.86+(.38 if twirl else 1.08)*lift-.52*dip,-.52-.48*lift))
	var shaft_angle := .58+(1.82 if twirl else 1.02)*lift-.25*dip+.31*flick-.24*settle
	rotate_bone(skel,12,Vector3.RIGHT,shaft_angle)
	if not is_instance_valid(celebration_racket):
		for node: Node in skel.get_children():
			if node is BoneAttachment3D and node.bone_name=="Bone_012":
				celebration_racket = node.get_child(0) as Node3D
				celebration_grip = celebration_racket.transform
	if is_instance_valid(celebration_racket):
		celebration_racket.transform = celebration_grip
		var roll := (-1.46 if twirl else -.98)*lift+.32*sin(spin)
		celebration_racket.rotate_object_local(Vector3.UP,roll)
		var pivot := Vector3(0,-.29,0)
		if arc>0:
			var flight_transform := celebration_racket.global_transform
			var centre := flight_transform*pivot+Vector3.UP*arc
			flight_transform.basis = Basis(Vector3.BACK,-TAU*flight)*flight_transform.basis
			flight_transform.origin = centre-flight_transform.basis*pivot
			celebration_racket.global_transform = flight_transform
		elif twirl:
			celebration_racket.rotate_object_local(Vector3(-.45,0,1).normalized(),-spin)
	weight = old_weight


# All targets below are in metres in the +Z facing model, right hand at -X.
# Solve from each GLB's own bind axes, keeping the attached racket rigid.
func dive_pose(s: Skeleton3D) -> void:
	var t := actor.dive
	var launch := clampf(t/actor.launch_time,0,1)
	var push := smoothstep(rig.dive_launch_ratio,1,launch)
	var air := clampf((t-actor.launch_time)/actor.air_time,0,1)
	var slide := clampf((t-actor.land)/actor.slide_time,0,1)
	var get_up := clampf((t-actor.rise)/actor.recover_time,0,1)
	var blend := smoothstep(0,.80,launch)*(1-smoothstep(.58,1,get_up))
	var previous := weight
	weight = 1
	for id: int in 22:
		var bone := bones[id]
		rendered[bone] = launch_pose[bone] if launch<1 and not launch_pose.is_empty() else s.get_bone_pose(bone)
		s.set_bone_pose(bone,s.get_bone_rest(bone))
	var hand := clampf(actor.heading.x*2.5,-1,1)
	var extend := smoothstep(0,.45,air)
	var settle := smoothstep(0,.36,slide)
	var press := smoothstep(.55,1,slide)*.25+.75*smoothstep(0,.46,get_up)
	var stand := smoothstep(.22,.97,get_up)
	var height_m := rig.dive_slide_hip_height_girl if rig.girl else rig.dive_slide_hip_height_boy
	var hip := lerpf(.81,.59,push)-.07*extend-.29*air*air
	hip = lerpf(hip,height_m,settle)+.016*smoothstep(.36,.9,slide)+.25*press
	hip = lerpf(hip,.94,stand)
	var pitch := lerpf(.48,1.19,push)+.36*extend-.09*air-.32*press
	pitch = lerpf(pitch,.19,stand)
	var reach_out := (push*.8+.2)*(1-smoothstep(.04,.74,get_up))
	var roll := hand*(.06+.10*extend-.11*settle)*(1-stand)
	s.set_bone_pose_position(bones[0],Vector3(0,hip,.12*reach_out)/meters_per_unit)
	rotate_bone(s,0,Vector3.RIGHT,pitch)
	rotate_bone(s,0,Vector3.BACK,roll)
	for part: int in 3:
		var share := SPINE_SHARE[part]
		rotate_bone(s,3-part,Vector3.RIGHT,(.16-.22*extend-.22*press+.32*stand)*share)
		rotate_bone(s,3-part,Vector3.BACK,hand*.15*reach_out*share)
		rotate_bone(s,3-part,Vector3.UP,(.11-.14*hand)*reach_out*share)
	for id: int in [21,20]:
		rotate_bone(s,id,Vector3.RIGHT,-.29*reach_out)
		rotate_bone(s,id,Vector3.UP,-.12*hand*reach_out)
	for thigh: int in [7,11]:
		var left := thigh==7
		var sign_x := 1.0 if left else -1.0
		var tuck := smoothstep(.02 if left else .28,.65 if left else .92,get_up)
		var trail := smoothstep(.20 if left else .30,1,launch)
		# The heels unload in sequence, then the lead knee takes weight.
		var kick := (.12 if left else .25)*sin(PI*smoothstep(.0 if left else .06,.74 if left else 1.0,slide))
		var ankle := Vector3(sign_x*(.21+.035*trail*(1-tuck)),.134,.21 if left else -.32)
		ankle.z = lerpf(ankle.z,-.73-.045*sin(PI*air)+.22*kick,trail)
		ankle.y += trail*(.10+.18*sin(PI*air)+kick+(.09 if left else .0))
		ankle = ankle.lerp(Vector3(sign_x*.18,.134,.14 if left else -.17),tuck)
		ankle.z *= 1-stand
		var outward := lerpf(.26,.19,tuck)+.18*sin(PI*tuck)
		serve_arm(s,thigh,ankle,Vector3(sign_x*outward,-trail*(1-tuck),1))
		var foot := bones[thigh-2]
		var sole := Basis(Vector3.RIGHT,2.26*smoothstep(.24,1,launch)*(1-tuck))*s.get_bone_global_rest(foot).basis
		s.set_bone_pose_rotation(foot,(s.get_bone_global_pose(bones[thigh-1]).basis.inverse()*sole).get_rotation_quaternion())
	# Long arm, short flick, then draw the handle back as the free palm pushes.
	var flick := smoothstep(.62,.94,air)
	var fold := smoothstep(.08,1,slide)*.32+.68*smoothstep(0,.74,get_up)
	rotate_bone(s,15,Vector3.UP,.23*reach_out)
	var shoulder := s.get_bone_global_pose(bones[14]).origin*meters_per_unit
	var line := Vector3(.08-.23*hand,-.46+.21*extend+.17*settle,1).normalized()
	var length_m := (s.get_bone_rest(bones[13]).origin.length()+s.get_bone_rest(bones[12]).origin.length())*meters_per_unit
	var wrist := shoulder+line*length_m*lerpf(.6,rig.dive_reach_extension,push)
	# Clear the rim as the free palm takes the first impact.
	wrist.y = maxf(.115,wrist.y)+.064*smoothstep(.74,1,air)*(1-settle)
	# On the far side of the glass view, carry the racket low past
	# the shoulder until the head has cleared the rising string bed.
	var carry := maxf(0,-hand)*smoothstep(.56,1,slide)*(1-smoothstep(.58,.91,get_up))
	wrist = wrist.lerp(Vector3(-.42,hip+.04-.1*carry,.4+.08*carry),fold)
	serve_arm(s,14,wrist,Vector3(-1,.35,-.25))
	var follow := smoothstep(0,.88,slide)*(1-smoothstep(.08,.62,get_up))
	var blade := Vector3(hand*(-.35+.22*flick+.31*follow),-.22+.27*flick+.42*fold+.24*follow-.48*carry,1).normalized()
	# Share pronation with the forearm. Keep the wrist close to bind
	# instead of forcing a fixed string-bed normal through the whole arc.
	roll_arm(s,13,s.get_bone_rest(bones[12]).basis*strings_in_hand,blade)
	var shaft := s.get_bone_global_pose(bones[12]).basis*strings_in_hand
	turn_joint(s,12,Quaternion(shaft.normalized(),blade))
	var palm := Vector3(.29+.055*press,lerpf(hip+.03,.065,smoothstep(.12,1,air)),.6-.13*settle)
	palm = palm.lerp(Vector3(.35,hip,.18),smoothstep(.44,.89,get_up))
	serve_arm(s,18,palm,Vector3(1,.12,-.7))
	var fingers := s.get_bone_global_pose(bones[16]).basis*Vector3.UP
	turn_joint(s,16,Quaternion(fingers.normalized(),Vector3(.24,0,1).normalized()))
	weight = previous
	if blend<1:
		var first := launch_targets.is_empty()
		for id: int in 22:
			var bone := bones[id]
			var amount := blend
			if launch<1 and id<12:
				amount = smoothstep(0,.53,launch)
			if launch<1 and id==13:
				amount = smoothstep(0,.86,launch)
			var target := s.get_bone_pose(bone)
			var mixed := rendered[bone].interpolate_with(target,amount)
			if launch<1:
				# Track the quaternion hemisphere as the elbow opens. Taking
				# a new shortest path each frame can flip at 180 degrees.
				var start := rendered[bone].basis.get_rotation_quaternion()
				if first:
					# Bias the initial forearm arc toward supination so the
					# racket sweeps forward instead of circling below the wrist.
					launch_targets.append(Quaternion(Vector3.UP,1.25)*start if id==13 else start)
				var end := target.basis.get_rotation_quaternion()
				launch_targets[id] = -end if launch_targets[id].dot(end)<0 else end
				mixed.basis = Basis(start.slerpni(launch_targets[id],amount).normalized())
			s.set_bone_pose(bone,mixed)


# Skinning is a weighted average. A box for every positive influence
# encloses the skinned surface even at bent joints. Use the exact vertex heights for contact.
func build_dive_bounds(s: Skeleton3D) -> void:
	var mesh := rig.find_child("Mesh_0",true,false) as MeshInstance3D
	var skin := mesh.skin
	var arrays := mesh.mesh.surface_get_arrays(0)
	surface_vertices = arrays[Mesh.ARRAY_VERTEX]
	surface_indices = arrays[Mesh.ARRAY_BONES]
	surface_weights = arrays[Mesh.ARRAY_WEIGHTS]
	for i: int in skin.get_bind_count():
		bind_joints.append(s.find_bone(skin.get_bind_name(i)))
		bind_inverse.append(skin.get_bind_pose(i))
		bind_boxes.append(AABB(Vector3.INF,Vector3.ZERO))
		candidates.append(PackedInt32Array())
		skin_world.append(Transform3D.IDENTITY)
	for k: int in surface_weights.size():
		if surface_weights[k]>0:
			var j := surface_indices[k]
			candidates[j].append(k >> 2)
			var v := surface_vertices[k >> 2]
			bind_boxes[j] = AABB(v,Vector3.ZERO) if bind_boxes[j].position==Vector3.INF else bind_boxes[j].expand(v)

func dive_bounds(s: Skeleton3D) -> AABB:
	var world := s.global_transform
	var box := (world*s.get_bone_global_pose(bones[12])*racket_local)*racket_bounds
	var low := box.position.y
	for j: int in bind_joints.size():
		var pose := world*s.get_bone_global_pose(bind_joints[j])
		low = minf(low,pose.origin.y)
		skin_world[j] = pose*bind_inverse[j]
		box = box.expand(pose.origin)
		if bind_boxes[j].position!=Vector3.INF:
			box = box.merge(skin_world[j]*bind_boxes[j])
	# Refine only boxes that could touch the floor. An extreme bind-box
	# corner can be 25 cm below the real knee when it folds under the hip.
	for j: int in bind_joints.size():
		if candidates[j].is_empty() or (skin_world[j]*bind_boxes[j]).position.y>=low:
			continue
		for v: int in candidates[j]:
			var point := surface_vertices[v]
			var y := 0.0
			for k: int in range(v*4,v*4+4):
				y += (skin_world[surface_indices[k]]*point).y*surface_weights[k]
			low = minf(low,y)
	box.size.y -= low-box.position.y
	box.position.y = low
	return box

func clear_dive(s: Skeleton3D) -> void:
	var box := dive_bounds(s)
	var half_width := CourtBounds.WIDTH*.5
	var contact := 0.0 if rig.replay_pose else smoothstep(actor.land-.055,actor.land+.035,actor.dive)
	var lift := maxf(-box.position.y,-box.position.y*contact)
	var offset := Vector3(clampf(0,-half_width-box.position.x,half_width-box.end.x),
		lift,clampf(0,-box.position.z,CourtBounds.LENGTH-box.end.z))
	s.set_bone_pose_position(bones[0],s.get_bone_pose_position(bones[0])+s.global_basis.inverse()*offset)

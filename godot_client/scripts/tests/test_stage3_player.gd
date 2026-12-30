extends SceneTree

const Sandbox = preload("res://scripts/Stage3PlayerTest.gd")
const State = SquashPlayer.State
const Shot = PlayerInputChannel.Shot
const DT := 1.0/240
var failed: bool
var hits: int
var forehand: bool

func check(ok: bool,label: String) -> void:
	if not ok:
		failed = true
		printerr("FAIL ",label)

func _initialize() -> void:
	run.call_deferred()

func hit(_id: int,_kind: int,speed: float,right: bool) -> void:
	hits += 1
	forehand = right
	check(speed>0 and is_finite(speed),"speed")

func run() -> void:
	var bounds := CourtBounds.new()
	var ball := SquashBall.new()
	root.add_child(ball)
	var p := preload("res://scenes/player/SquashPlayer.tscn").instantiate() as SquashPlayer
	p.ball = ball
	p.position.z = 5.49
	root.add_child(p)
	p.ball_struck.connect(hit)
	var c := p.controls
	c.move_dir = Vector2.ONE.normalized()
	p._physics_process(DT)
	check(p.velocity.length()>0 and p.velocity.length()<p.speed,"acceleration")
	for sign_value: float in [1.0,-1.0]:
		c.move_dir = Vector2.ONE.normalized()*sign_value
		for i: int in 900:
			p._physics_process(DT)
			if absf(p.position.x)>bounds.WIDTH/2-p.radius+.00001 or p.position.z<.39999 or p.position.z>bounds.LENGTH-p.radius+.00001 or p.position.y!=0:
				check(false,"court")
				break
		check(is_equal_approx(p.position.x,sign_value*2.9),"side")
		check(is_equal_approx(p.position.z,9.45 if sign_value>0 else .4),"depth")
	print("Checked smooth movement and four walls")
	c.move_dir = Vector2.RIGHT
	var before_effort := p.stamina
	c.extra_effort_triggered = true
	p._physics_process(DT)
	c.extra_effort_triggered = false
	check(p.state==State.EXTRA_EFFORT and is_equal_approx(p.stamina, before_effort-p.effort_cost),"effort")
	c.move_dir = Vector2.ZERO
	for i: int in 1000:
		p._physics_process(DT)
	p.position = Vector3(2.9,0,9.45)
	p.stamina = 0
	p.solver.ball = ball
	p.solver.origin = Vector3(0,.5,9)
	var drive := Vector3(0,3,-28)
	var tired := p.strike_velocity(drive,.85)
	check(is_equal_approx(tired.length(),drive.length()*.72),"exhausted speed floor")
	check(p.solver.trace(tired,true)!=Vector3.INF,"back-wall retrieve clears tin")
	check(p.strike_velocity(drive,.96)==drive,"perfect bypass")
	p.stamina = p.bars*.5
	check(is_equal_approx(p.strike_velocity(drive,.5).length(),drive.length()*.86),"half stamina")
	p.stamina = 0
	var depleted := p.stamina
	for i: int in 720:
		p._physics_process(DT)
	check(p.stamina==depleted and not p.regenerating,"no corner recovery")
	p.position = Vector3(0,0,CourtBounds.SHORT_Z)
	check(p.t_regen_delay==0.0,"no T delay")
	p._physics_process(DT)
	check(is_equal_approx(p.stamina,depleted+p.bars*.5*DT) and p.regenerating,"immediate T recovery")
	for i: int in 239:
		p._physics_process(DT)
	check(is_equal_approx(p.stamina,p.bars*.5) and p.regenerating,"T rate and active cue")
	p.position.x = p.t_zone_radius+.01
	depleted = p.stamina
	p._physics_process(DT)
	check(p.stamina==depleted and not p.regenerating,"T exit clears cue")
	p.position.x = 0
	for i: int in ceili((p.t_regen_delay+(p.bars-depleted)/(p.bars*p.t_regen_rate)+DT)/DT):
		p._physics_process(DT)
	check(p.stamina==p.bars and not p.regenerating,"full stamina stops cue")
	print("T ",p.t_zone_center," radius ",p.t_zone_radius," m delay ",p.t_regen_delay," s rate ",p.t_regen_rate," full bars/s")
	p.position = Vector3(-1,0,5.49)
	ball.launch(Vector3(2,.6,5.49),Vector3.ZERO)
	c.move_dir = Vector2.RIGHT
	c.dive_triggered = true
	p._physics_process(DT)
	c.dive_triggered = false
	c.move_dir = Vector2.ZERO
	var rig := p.get_node("CharacterRig") as CharacterRig
	var phase := State.DIVE_LAUNCH
	check(p.state==phase and p.stamina==3,"launch")
	for i: int in 320:
		rig._process(DT)
		rig.tree.advance(DT)
		p._physics_process(DT)
		if i==60:
			check(rig.playback.get_current_node()=="Dive","dive clip")
		if p.state!=phase:
			check(p.state==phase+1 or (phase==State.DIVE_RECOVERY and p.state==State.IDLE),"phase order")
			phase = p.state
	check(phase==State.IDLE,"recovery")
	print("Checked launch, air, slide, recovery and idle")
	p.position = Vector3(0,0,5.49)
	p.face = 0
	p.sigma = 0
	for shot: int in [Shot.DRIVE,Shot.BOAST,Shot.DROP,Shot.LOB]:
		var x := .75 if shot%2==0 else -.75
		ball.launch(Vector3(x,1,5),Vector3.ZERO)
		ball._flight.front = true
		c.shot_type = shot
		c.swing_released = true
		p._physics_process(DT)
		c.swing_released = false
		for i: int in 14:
			p._physics_process(DT)
		check(hits==shot,"early swing")
		p._physics_process(DT)
		check(hits==shot+1 and forehand==(x>0) and ball.velocity.z<0,"contact")
		for i: int in 480:
			ball._physics_process(DT)
			if ball.reached_front:
				break
		check(ball.reached_front,"legal front "+str(shot))
		for i: int in 110:
			p._physics_process(DT)
	print("Checked four shot types, contact window and both sides")
	for girl: bool in [false,true]:
		if girl:
			rig.free()
			rig = preload("res://scenes/characters/CharacterRig.tscn").instantiate() as CharacterRig
			rig.girl = true
			p.add_child(rig)
		check(rig.tree.active and rig.modifier.active and rig.modifier.get_skeleton()!=null,"rig")
		check_shuffle(p,rig)
		check_torso(p,rig)
		check_layers(p,rig)
		check_ghosting(p,rig)
		rig.tree.advance(.1)
		p.state = State.CELEBRATE
		rig._process(.016)
		for i: int in 600:
			rig.tree.advance(.016)
		check(p.state==State.IDLE and rig.playback.get_current_node()=="Move","celebration end")
	channels()
	lunge_check(p,ball)
	p.free()
	ball.free()
	await check_match_polish()
	check_dive(false)
	check_dive(true)
	court_shuffle(false)
	court_shuffle(true)
	await sandbox()
	print("Stage 3 FAIL" if failed else "Stage 3 PASS | both rigs and celebration return verified")
	quit(1 if failed else 0)

func check_service_rigs(game: MatchManager) -> void:
	const Phase = SquashPlayer.ServePhase
	var b := game.ball
	for p: SquashPlayer in game.players:
		var rig := p.get_node("CharacterRig") as CharacterRig
		var m := rig.modifier
		var s := m.get_skeleton()
		var hand := p.serve_socket.get_parent() as BoneAttachment3D
		check(hand.bone_name==&"Bone_016" and hand.bone_idx==m.bones[16],"left hand socket")
		check(s.get_bone_parent(s.find_bone("Bone_039"))==hand.bone_idx,"finger parent")
		for side: int in [-1,1]:
			game.rules.reset(p.player_id,3)
			game.rules.box = side
			game.setup()
			for phase: Phase in [Phase.SERVE_READY,Phase.SERVE_WINDUP,Phase.SERVE_TOSS,Phase.SERVE_STRIKE]:
				if phase==Phase.SERVE_TOSS:
					b.release_serve(p.serve_contact())
				game.set_serve_phase(phase)
				for u: float in [0.0,.5,1.0]:
					p.serve_progress = u
					if phase==Phase.SERVE_TOSS:
						b.sample_toss(u)
					evaluate(rig)
					var wrist := s.global_transform*s.get_bone_global_pose(m.bones[16])
					var tip := s.global_transform*s.get_bone_global_pose(m.bones[12])*m.strings_in_hand
					var soles := sole_heights(rig)
					check(soles.abs().length()<.003,"serve soles %s phase %s t %s"%[soles,phase,u])
					if phase<=Phase.SERVE_WINDUP:
						# Manual pose evaluation does not dispatch skeleton_updated.
						hand.transform = s.get_bone_global_pose(hand.bone_idx)
						b.follow_hand()
						check(b.global_position.distance_to(wrist*p.serve_socket.position)<.001,"palm lock")
						check(not b.active and b.global_position.distance_to(p.serve_socket.global_position)<.05,"held")
					if phase==Phase.SERVE_WINDUP and u==1:
						check(tip.y>1.85 and absf(tip.x-p.position.x)>.55,"high wide preparation")
					if phase==Phase.SERVE_STRIKE and u==0:
						check(tip.distance_to(b.global_position)<.005,"strings reach descending toss")
			print("Verified serve grip, contact and soles P",p.player_id+1," box ",side)

func check_match_polish() -> void:
	var world := Node3D.new()
	root.add_child(world)
	var camera := Camera3D.new()
	world.add_child(camera)
	camera.position = Vector3(0,2,12)
	camera.make_current()
	var game := MatchManager.new()
	world.add_child(game)
	var b := SquashBall.new()
	world.add_child(b)
	var pair: Array[SquashPlayer] = []
	for i: int in 2:
		var actor := preload("res://scenes/player/SquashPlayer.tscn").instantiate() as SquashPlayer
		actor.player_id = i
		actor.ball = b
		(actor.get_node("CharacterRig") as CharacterRig).girl = i==1
		world.add_child(actor)
		pair.append(actor)
	for receiver: SquashPlayer in pair:
		var rig := receiver.get_node("CharacterRig") as CharacterRig
		var hitter := pair[1-receiver.player_id]
		receiver.position = Vector3(0,0,CourtBounds.SHORT_Z)
		for frame: int in 100:
			evaluate(rig)
		var hips := rig.modifier.bones[0]
		var ready := rig.modifier.rendered[hips].origin.y
		hitter.ball_struck.emit(hitter.player_id,Shot.DRIVE,25,true)
		for frame: int in 60:
			evaluate(rig)
			var dy := (rig.modifier.rendered[hips].origin.y-ready)*rig.modifier.meters_per_unit
			if frame==6:
				check(dy>.005,"split rises on opponent contact")
			if frame==18:
				check(dy<-.015 and dy>-.055,"soft split landing")
				check(sole_heights(rig).length()<.001,"split grounded")
		check(absf(rig.modifier.split)<.001,"split settled")
		receiver.position.x = 2.4
		hitter.ball_struck.emit(hitter.player_id,Shot.DRIVE,25,false)
		check(rig.modifier.split_age>.3,"no split away from T")
	game.start(b,pair,0,3)
	game.set_physics_process(false)
	b.set_physics_process(false)
	check_service_rigs(game)
	for actor: SquashPlayer in pair:
		game.rules.reset(actor.player_id,3)
		game.setup()
		for tick: int in 12:
			actor.controls.swing_held = tick>=3
			actor.controls.swing_pressed = tick==3
			game.service(actor,.085)
			await process_frame
			check(b.global_position.distance_to(actor.serve_socket.global_position)<.05,"live attachment")
		check(actor.serve_progress==1 and b.held_socket==actor.serve_socket,"fully charged hold")
		game.switch_box()
		check(b.global_position.distance_to(actor.serve_socket.global_position)<.05,"box switch attachment")
		check(actor.controls.swing_held and game.marker>0,"box switch retains charge")
		actor.controls.swing_held = false
		game.change(MatchManager.State.RALLY)
		actor.face = 0
		for frame: int in 60:
			evaluate(actor.get_node("CharacterRig") as CharacterRig)
		await process_frame
	for actor: SquashPlayer in pair:
		var rig := actor.get_node("CharacterRig") as CharacterRig
		var skel := rig.modifier.get_skeleton()
		var trial := FlightTrace.new()
		for bone: int in [4,6,9,10,12,13,14,16,17,18,1]:
			game.rules.reset(1-actor.player_id,3)
			game.setup()
			game.change(MatchManager.State.RALLY)
			game.serve = false
			actor.position = Vector3(0,0,5)
			var label := "Bone_%03d"%bone
			var aim := skel.global_transform * skel.get_bone_global_rest(skel.find_bone(label)).origin
			# The foot joint sits below the lowest legal ball center.
			aim.y = maxf(.025,aim.y)
			var origin := aim + Vector3.BACK*.3
			b.launch(origin,Vector3.FORWARD*30)
			trial.trial(b,origin,b.velocity,actor)
			check(trial.obstacle==(bone==1),"predicted chest only "+label)
			for step: int in 5:
				b._physics_process(DT)
				game.referee.track(game,DT)
				if not game.live():
					break
			check(game.live()==(bone!=1),"live chest only "+label)
			if bone!=1:
				check(b.velocity.z< -29,"no limb deflection "+label)
		print("Girl " if rig.girl else "Boy ","Spine2 ",actor.chest_center()-actor.position," sphere radius ",actor.chest_radius," m")
	var p := pair[0]
	game.setup()
	game.change(MatchManager.State.RALLY)
	p.position = Vector3(0,0,CourtBounds.SHORT_Z)
	p.stamina = 0
	p.controls.move_dir = Vector2.ZERO
	for tick: int in 240:
		p._physics_process(DT)
	check(is_equal_approx(p.stamina,p.bars*.5),"one live second on T fills half the meter")
	p.stamina = 1
	pair[1].stamina = 2
	game.change(MatchManager.State.RALLY)
	game.finish(0,"WINNER")
	for actor: SquashPlayer in pair:
		actor.position = Vector3(actor.player_id*.7,0,CourtBounds.SHORT_Z)
		actor.velocity = Vector2.ZERO
		actor.controls.move_dir = Vector2.ZERO
	for i: int in 240:
		game._physics_process(DT)
	check(p.stamina==1 and pair[1].stamina==2 and not p.regenerating,"no point-end recovery")
	game._physics_process(1.0)
	check(game.state==MatchManager.State.SERVE_SETUP and p.stamina==1 and pair[1].stamina==2,"point reset preserves stamina")
	pair[1].position = Vector3(0,0,CourtBounds.SHORT_Z)
	for i: int in 480:
		game._physics_process(DT)
	check(pair[1].stamina==2 and not pair[1].regenerating,"no serve setup recovery")
	game.rules.points = [10,0]
	game.change(MatchManager.State.RALLY)
	game.finish(0,"WINNER")
	game._physics_process(2.0)
	check(game.state==MatchManager.State.GAME_OVER and p.stamina==1 and pair[1].stamina==2,"no interval refill")
	game.skips.fill(true)
	game._physics_process(DT)
	check(game.state==MatchManager.State.SERVE_SETUP and p.stamina==p.bars and pair[1].stamina==pair[1].bars,"new game refills both players")
	p.stamina = 1
	game.rules.choice = true
	game.switch_box()
	check(p.stamina==1,"box changes do not refill stamina")
	game.change(MatchManager.State.RALLY)
	game.pause(true)
	p.position = Vector3(0,0,CourtBounds.SHORT_Z)
	for i: int in 480:
		game._physics_process(DT)
	check(p.stamina==1 and not p.regenerating,"pause prevents recovery")
	game.pause(false)
	print("Checked stamina carryover, serve and pause gating, and game refill")
	var ai := SquashAIController.new()
	p.position = Vector3(-2,0,8)
	pair[1].position = Vector3(2,0,2)
	b.launch(Vector3(2,1,3),Vector3.FORWARD*10)
	for i: int in 600:
		ai.recover(p,pair[1])
		p._physics_process(DT)
	check(p.on_t() and p.regenerating and p.stamina>1,"AI returns and rests on T")
	var hud := preload("res://scenes/ui/MatchHUD.tscn").instantiate() as MatchHUD
	world.add_child(hud)
	var prefs := SettingsManager.new()
	hud.attach(game,prefs)
	hud.update_match(game,DT,["One","Two"])
	var fill := hud.bars[0].get_theme_stylebox("fill") as StyleBoxFlat
	check(fill.bg_color.g>.95,"active T pulse")
	var burst := hud.burst
	var count := hud.get_child_count()
	p.position = Vector3(2.8,0,9.3)
	p._physics_process(DT)
	hud.update_match(game,DT,["One","Two"])
	check(not p.regenerating and fill.bg_color.g<.95,"corner clears the T pulse")
	var initial := root.size
	for w: int in [1920,2560,3840]:
		root.size = Vector2i(w,w*9/16)
		await process_frame
		p.contact_display.emit(.96,Vector3(0,1,5),Vector3(5,0,-12))
		check(burst.visible and burst.text=="PERFECT!" and burst.travel<0,"contact projection")
		check(burst.mouse_filter==Control.MOUSE_FILTER_IGNORE and burst.focus_mode==Control.FOCUS_NONE,"inert burst")
		print("screen ",root.size," badge width ",burst.width," canvas units")
		check(is_equal_approx(burst.width*w/hud.size.x,148),"CSS size "+str(w))
		burst.animation.pause()
		burst.minimal = false
		burst.pose(.16)
		check(is_equal_approx(burst.scale.x*120/float(burst.width),1.1) and burst.modulate.a==1,"overshoot")
		burst.pose(.7)
		check(is_equal_approx(burst.scale.x*120/float(burst.width),1) and burst.modulate.a==1,"settled hold")
		burst.pose(.85)
		check(is_equal_approx(burst.modulate.a,.5),"exit fade")
	root.size = initial
	prefs.values.graphics = 0
	p.contact_display.emit(.1,Vector3(0,1,5),Vector3.FORWARD)
	check(burst.minimal and burst.text=="MISHIT!" and is_equal_approx(burst.scale.x*120/float(burst.width),.85),"Performance still pose")
	prefs.values.graphics = 1
	for i: int in 30:
		p.contact_display.emit(.48,Vector3(0,1,5),Vector3.FORWARD)
	check(burst.text=="FAIR!" and burst.travel>0,"replacement")
	await create_timer(.75,true,false,true).timeout
	check(not burst.visible and not burst.animation.is_valid() and hud.get_child_count()==count,"pooled burst cleanup")
	print("Checked T return, HUD pulse and shot animation at 1080p, 1440p and 2160p")
	# Use actual idle callbacks here. BoneAttachment3D must follow the final
	# modified spine even after Skeleton3D restores its unmodified pose.
	for actor: SquashPlayer in pair:
		actor.set_physics_process(false)
		actor.position = Vector3(0,0,5)
		actor.face = 0
		actor.velocity = Vector2.ZERO
		actor.swing = .06
		actor.struck = false
		actor.chest_center()
	b.launch(Vector3(.35,.3,3.9),Vector3.ZERO)
	await create_timer(.3).timeout
	for actor: SquashPlayer in pair:
		var m := (actor.get_node("CharacterRig") as CharacterRig).modifier
		var expected := m.get_skeleton().global_transform
		for id: int in [0,3,2,1]:
			expected *= m.rendered[m.bones[id]]
		check(m.extension>.8 and actor.chest.bone_name==&"Bone_001" and
			actor.chest_center().distance_to(expected.origin)<.00001,"live leaning Spine2 hitbox")
	world.free()

func check_torso(p: SquashPlayer,rig: CharacterRig) -> void:
	var skel := rig.modifier.get_skeleton()
	var bones := [skel.find_bone("Bone_003"),skel.find_bone("Bone_002"),skel.find_bone("Bone_001")]
	var dt := 1.0/120
	p.ball.active = false
	for motion: String in ["Run","Shuffle","Forehand","Backhand"]:
		var swing := motion in ["Forehand","Backhand"]
		var right := motion=="Forehand"
		p.shuffled = motion=="Shuffle"
		p.velocity = Vector2.ZERO if swing else Vector2.RIGHT*2.4 if p.shuffled else Vector2.UP*p.speed
		p.struck = false
		p.swing = -1
		if swing:
			p.ball.launch(p.position+Vector3(.8 if right else -.8,1,-.5),Vector3.ZERO)
		var first: Array[Quaternion] = []
		var peak := Vector3.ZERO
		# Let transitions settle before sampling the steady gait or stroke.
		for frame: int in range(-90,46 if swing else 100):
			if swing and frame>=0:
				p.swing = frame*dt
				if frame==8:
					p.struck = true
					p.ball_struck.emit(0,Shot.DRIVE,20,right)
			rig._process(dt)
			rig.tree.advance(dt)
			rig.modifier._process_modification_with_delta(dt)
			if frame<0:
				continue
			for i: int in bones.size():
				var q := rig.modifier.rendered[bones[i]].basis.get_rotation_quaternion()
				if frame==0:
					first.append(q)
				else:
					peak[i] = maxf(peak[i],first[i].angle_to(q))
		print("Girl " if rig.girl else "Boy ",motion," spine peak radians ",peak)
		check(peak[0]>.01 and peak[1]>.01 and peak[2]>.01,motion+" spine and chest motion")
		if swing:
			check(peak.z>.2,motion+" chest follow-through")
	p.swing = -1
	p.struck = false
	p.ball.active = false

const FRAME := 1.0/120

func evaluate(rig: CharacterRig) -> void:
	rig._process(FRAME)
	rig.tree.advance(FRAME)
	rig.modifier._process_modification_with_delta(FRAME)
	for pose: Transform3D in rig.modifier.rendered:
		if not pose.is_finite() or absf(pose.basis.determinant()-1)>.001:
			check(false,"invalid evaluated bone")
			break

# Remove the AnimationTree rotation and the already-modified parent. Recover
# the signed model-axis angles in composition order (yaw * bank * pitch).
func spine_delta(rig: CharacterRig) -> Array[Vector3]:
	rig._process(FRAME)
	rig.tree.advance(FRAME)
	var s := rig.modifier.get_skeleton()
	var base: Array[Basis] = []
	for id: int in [3,2,1]:
		base.append(s.get_bone_pose(rig.modifier.bones[id]).basis)
	rig.modifier._process_modification_with_delta(FRAME)
	var angles: Array[Vector3] = []
	for i: int in 3:
		var idx := rig.modifier.bones[3-i]
		var parent := s.get_bone_global_pose(s.get_bone_parent(idx)).basis
		var delta := s.get_bone_global_pose(idx).basis*(parent*base[i]).inverse()
		angles.append(delta.get_euler(EULER_ORDER_YZX))
	return angles

# Check actual skinned shoe vertices. Ankle and toe pivots sit above y=0.
func sole_heights(rig: CharacterRig) -> Vector2:
	var s := rig.modifier.get_skeleton()
	var body := rig.find_child("Mesh_0",true,false) as MeshInstance3D
	var data := body.mesh.surface_get_arrays(0)
	var vertices: PackedVector3Array = data[Mesh.ARRAY_VERTEX]
	var indices: PackedInt32Array = data[Mesh.ARRAY_BONES]
	var weights: PackedFloat32Array = data[Mesh.ARRAY_WEIGHTS]
	var skin: Array[Transform3D] = []
	for i: int in body.skin.get_bind_count():
		var joint := s.find_bone(body.skin.get_bind_name(i))
		skin.append(s.global_transform*s.get_bone_global_pose(joint)*body.skin.get_bind_pose(i))
	var soles := Vector2(INF,INF)
	for i: int in vertices.size():
		if vertices[i].y>.03:
			continue
		var y := 0.0
		for j: int in 4:
			var k := i*4+j
			y += (skin[indices[k]]*vertices[i]).y*weights[k]
		var foot := int(vertices[i].x<0)
		soles[foot] = minf(soles[foot],y)
	return soles

func check_layers(p: SquashPlayer,rig: CharacterRig) -> void:
	var m := rig.modifier
	var s := m.get_skeleton()
	var label := "Girl" if rig.girl else "Boy"
	check(rig.tree.callback_mode_process==AnimationMixer.ANIMATION_CALLBACK_MODE_PROCESS_IDLE and
		s.modifier_callback_mode_process==Skeleton3D.MODIFIER_CALLBACK_MODE_PROCESS_IDLE and
		rig.process_priority<rig.tree.process_priority and rig.tree.process_priority<s.process_priority,"pose order")
	for id: int in 22:
		check(s.get_bone_name(m.bones[id])=="Bone_%03d"%id,"rig mapping %d"%id)
	for id: int in [0,3,2,1,15,14,13,19,18,17,7,6,11,10,21,20]:
		var idx := m.bones[id]
		var axes := s.get_bone_global_rest(idx).basis.orthonormalized().transposed()
		check(axes.is_finite() and is_equal_approx(axes.determinant(),1.0),"proper bind axes %d"%id)
		print(label," ",s.get_bone_name(idx)," parent-local rest ",s.get_bone_rest(idx).basis,
			" model axes in bone space ",axes)
	p.state = State.IDLE
	p.velocity = Vector2.ZERO
	p.face = 0
	p.position = Vector3(0,0,CourtBounds.SHORT_Z)
	for frame: int in 120:
		evaluate(rig)
	var first := m.rendered.duplicate()
	var peak := Vector3.ZERO
	var floor_error := 0.0
	var bounce := 0.0
	var knee_motion := 0.0
	for frame: int in 360:
		evaluate(rig)
		for i: int in 3:
			var bone := m.bones[[1,15,19][i]]
			peak[i] = maxf(peak[i],first[bone].basis.get_rotation_quaternion().angle_to(m.rendered[bone].basis.get_rotation_quaternion()))
		var hip_drop := (s.get_bone_global_rest(m.bones[0]).origin.y-m.rendered[m.bones[0]].origin.y)*m.meters_per_unit
		bounce = maxf(bounce,absf(first[m.bones[0]].origin.y-m.rendered[m.bones[0]].origin.y)*m.meters_per_unit)
		var knee := m.bones[6]
		knee_motion = maxf(knee_motion,first[knee].basis.get_rotation_quaternion().angle_to(m.rendered[knee].basis.get_rotation_quaternion()))
		check(hip_drop>.05 and hip_drop<.08,"bounded ready stance")
		var wrist := s.get_bone_global_pose(m.bones[12])
		check((wrist*m.strings_in_hand).y>wrist.origin.y+.2,"racket up")
		if frame%24==0:
			var soles := sole_heights(rig).abs()
			floor_error = maxf(floor_error,maxf(soles.x,soles.y))
	check(peak[peak.min_axis_index()]>.015 and peak[peak.max_axis_index()]<.05,"breathing chest and both shoulders")
	check(p.position.y==0 and floor_error<.0006,"planted soles")
	check(bounce>.007 and knee_motion>.025 and knee_motion<.18,"hip spring and knee flexion")
	print(label," ready chest/shoulder radians ",peak," max sole error mm ",floor_error*1000)
	p.shuffled = true
	for frame: int in 100:
		evaluate(rig)
		if frame%10==0:
			check(sole_heights(rig).length()<.001,"grounded stationary shuffle transition")
	for direction: float in [1.0,-1.0]:
		p.ball.launch(p.position+Vector3(direction,1.55+direction*1.3,-.25),Vector3.ZERO)
		for frame: int in 75:
			evaluate(rig)
		check(m.gaze.x*direction>.8 and m.gaze.y*direction>.4 and absf(m.gaze.x)<=deg_to_rad(m.gaze_yaw_max_deg)
			and absf(m.gaze.y)<=deg_to_rad(m.gaze_pitch_max_deg),"clamped gaze")
		check(m.lean.x*direction>.04,"lateral ball tracking")
		for id: int in [21,20]:
			check(m.rendered[m.bones[id]].basis.get_rotation_quaternion().angle_to(first[m.bones[id]].basis.get_rotation_quaternion())>.12,"neck and head tracking")
	p.ball.active = false
	for direction: float in [1.0,-1.0]:
		p.velocity = Vector2.RIGHT*direction*2.4
		for frame: int in 100:
			evaluate(rig)
		var steady := spine_delta(rig)
		for frame: int in 13:
			p.cut = p.cut_duration-frame*FRAME
			evaluate(rig)
		var cut := spine_delta(rig)
		var total := cut[0].z+cut[1].z+cut[2].z
		check(total*direction>.2 and absf(total)<deg_to_rad(m.lateral_bend_max_deg),"cut sign and clamp")
		var hips := m.bones[0]
		var hip_turn := m.rendered[hips].basis*s.get_bone_rest(hips).basis.inverse()
		check(hip_turn.get_euler().y*direction<-.025,"pelvis counters the cut")
		for i: int in 3:
			check(steady[i].z*direction>.02 and (cut[i].z-steady[i].z)*direction>.01,"signed cut bone %d"%i)
			check(absf(cut[i].z/total-Vector3(.25,.35,.4)[i])<.002,"bend share %d"%i)
		print(label," signed cut radians ",Vector3(cut[0].z,cut[1].z,cut[2].z))
		p.cut = 0
	p.velocity = Vector2.ZERO
	p.shuffled = false
	for speed: float in [0.0,p.speed,p.speed*1.4,0.0]:
		p.velocity = Vector2.UP*speed
		p.effort = .3 if speed>p.speed else 0.0
		for frame: int in 90:
			var before := rig.gait_blend
			evaluate(rig)
			check(absf(rig.gait_blend-before)<.18,"continuous gait and extra effort")
	var neutral := shot_pose(p,rig,Vector3(.35,1,-.18))
	var extended := shot_pose(p,rig,Vector3(.35,1,-1.1))
	var pickup := shot_pose(p,rig,Vector3(-.35,.2,-1.1))
	check(extended.x>neutral.x+.2 and extended.y>neutral.y+.05 and extended.z>neutral.z+.05,"forward pitch, chest and wrist reach")
	check(pickup.x>extended.x+.1 and pickup.y>extended.y and pickup.z>neutral.z+.05,"low backhand pickup")
	print(label," pitch rad, chest and wrist forward m | neutral ",neutral," front ",extended," low ",pickup)

func shot_pose(p: SquashPlayer,rig: CharacterRig,offset: Vector3) -> Vector3:
	var m := rig.modifier
	var s := m.get_skeleton()
	p.ball.launch(p.position+offset,Vector3.ZERO)
	for frame: int in 120:
		evaluate(rig)
	var result := Vector3.ZERO
	var previous := 0.0
	for frame: int in 110:
		p.swing = frame*FRAME if frame<51 else -1.0
		if frame==8:
			p.struck = true
			p.ball_struck.emit(0,Shot.DRIVE,25,offset.x>0)
			p.ball.position += Vector3(0,1,-.5)
			var angles := spine_delta(rig)
			result.x = angles[0].x+angles[1].x+angles[2].x
			result.y = s.get_bone_global_pose(m.bones[1]).origin.z*m.meters_per_unit
			result.z = s.get_bone_global_pose(m.bones[12]).origin.z*m.meters_per_unit
			check(result.x<=deg_to_rad(m.forward_lean_max_deg)+.001,"pitch clamp")
		else:
			evaluate(rig)
		var shoulder := s.get_bone_global_pose(m.bones[14]).origin
		var elbow := s.get_bone_global_pose(m.bones[13]).origin
		var hand := s.get_bone_global_pose(m.bones[12]).origin
		var flex := (elbow-shoulder).angle_to(hand-elbow)
		check(flex>deg_to_rad(11.9) and flex<deg_to_rad(126),"elbow flexion")
		check(absf(previous-m.extension)<.2 and (frame<17 or m.extension<=previous+.001),"smooth extension and release")
		previous = m.extension
		if frame==40:
			p.ball.active = false
	check(m.action<.001 and m.extension<.001 and m.gaze.length()<.01,"recovered stance")
	var recovered := spine_delta(rig)
	check(absf(recovered[0].x+recovered[1].x+recovered[2].x-.17)<.025,"recovered spine pitch")
	p.struck = false
	return result

func check_ghosting(p: SquashPlayer,rig: CharacterRig) -> void:
	var m := rig.modifier
	var s := m.get_skeleton()
	var label := "Girl" if rig.girl else "Boy"
	var depths: Array[float] = [8.3,8.3,1.5,5.49,5.49,1.5]
	var heights: Array[float] = [.86,.66,.25,.56,1.45,.21]
	var grip := s.find_children("*","BoneAttachment3D",true,false)[0] as BoneAttachment3D
	var racket := grip.get_child(0) as Node3D
	var socket := racket.transform
	p.eligible = true
	for direction: float in [-1.0,1.0]:
		var samples: Array[PackedVector3Array] = []
		for variant: int in [Shot.DRIVE,Shot.BOAST,Shot.DROP,Shot.LOB,SquashRigModifier.VOLLEY,SquashRigModifier.PICKUP]:
			var offset := Vector3(direction*.82,heights[variant],-.72)
			p.position = Vector3(direction*1.8,0,depths[variant])
			p.struck = false
			p.swing = -1
			p.controls.swing_held = variant!=SquashRigModifier.VOLLEY
			p.controls.shot_type = variant if variant<=Shot.LOB else Shot.DRIVE
			p.ball.launch(p.position+offset,Vector3(0,0,3))
			p.ball._flight.front = true
			p.ball._flight.bounces = 0 if variant==SquashRigModifier.VOLLEY else 1
			for frame: int in 72:
				evaluate(rig)
			var wrist := s.get_bone_global_pose(m.bones[12])
			var high := (wrist*m.strings_in_hand)*m.meters_per_unit
			check(m.prep>.9 and m.shot==variant and high.y>1.35,"early racket prep %d"%variant)
			p.controls.swing_held = false
			p.kind = p.controls.shot_type
			for frame: int in 8:
				p.swing = frame*FRAME
				evaluate(rig)
			p.swing = 8*FRAME
			p.contact()
			check(p.struck and m.shot==variant,"real contact retained profile %d"%variant)
			var angles := spine_delta(rig)
			samples.append(PackedVector3Array(angles))
			var total := angles[0]+angles[1]+angles[2]
			print(label," side ",direction," profile ",variant," pitch, coil, bank ",total)
			check(total.z*direction>0 and total.y*direction<0,"signed load %d"%variant)
			for part: int in 3:
				check(angles[part].distance_to(total*Vector3(.25,.35,.4)[part])<.0001,"additive spine share")
			wrist = s.get_bone_global_pose(m.bones[12])
			var head := (wrist*m.strings_in_hand)*m.meters_per_unit
			check(sole_heights(rig).length()<.003,"grounded strike %d"%variant)
			check(-head.x*direction>.32 and head.z>.35,"racket reaches correct side %d"%variant)
			if heights[variant]<.4:
				check(head.y<.7,"low scoop")
			if variant==SquashRigModifier.VOLLEY:
				check(absf(head.y-offset.y)<.2,"high punch")
			p.ball.active = false
			for frame: int in range(9,100):
				p.swing = frame*FRAME if frame<51 else -1.0
				evaluate(rig)
				var arm := m.bones[14]
				var arc := s.get_bone_pose_rotation(arm).angle_to(s.get_bone_rest(arm).basis.get_rotation_quaternion())
				check(arc<=deg_to_rad(m.shoulder_arc_max_deg)+.001,"bounded shoulder arc")
				if frame==26 and variant==Shot.DRIVE:
					check(m.stroke.z*direction>.55,"drive uncoils")
			check(m.stroke.length()<.001 and m.zone.length()<.001 and m.balance<.001,"return to ready")
			check(grip.bone_name==&"Bone_012" and racket.transform.is_equal_approx(socket),"fixed grip")
		for part: int in 3:
			var drop: Vector3 = samples[Shot.DROP][part]
			var volley: Vector3 = samples[SquashRigModifier.VOLLEY][part]
			var drive: Vector3 = samples[Shot.DRIVE][part]
			check(drop.x>drive.x+.04 and drive.x>volley.x+.01,"depth pitch %d"%part)
			check(absf(drop.z)>absf(drive.z)+.005 and absf(drive.z)>absf(volley.z)+.01,"depth bank %d"%part)
			check(absf(drive.y)>absf(drop.y)+.04 and absf(drop.y)>absf(volley.y)+.01,"depth coil %d"%part)
	p.struck = false
	p.kind = Shot.DRIVE
	p.controls.shot_type = Shot.DRIVE
	p.position = Vector3(0,0,CourtBounds.SHORT_Z)

func check_shuffle(p: SquashPlayer,rig: CharacterRig) -> void:
	var anim := rig.tree.get_node(rig.tree.anim_player) as AnimationPlayer
	for name: String in ["Shuffle","ShuffleLeft","ShuffleRight","ShuffleForward","ShuffleBack"]:
		var clip := anim.get_animation(name)
		check(clip!=null and clip.get_track_count()>0,"shuffle library "+name)
		if clip:
			for track: int in clip.get_track_count():
				var path := str(clip.track_get_path(track)).to_lower()
				check(not path.contains("chin") and not path.contains("jaw"),"shuffle bone path")
	var left := anim.get_animation("ShuffleLeft")
	var right := anim.get_animation("ShuffleRight")
	var leg_track := -1
	for t: int in left.get_track_count():
		if str(left.track_get_path(t)).ends_with(":Bone_007"):
			leg_track = t
	check(leg_track>=0,"shuffle left thigh")
	if leg_track>=0:
		check(left.track_get_key_count(leg_track)>1 and left.track_get_key_value(leg_track,0)!=left.track_get_key_value(leg_track,15),"animated shuffle thigh")
		check(left.track_get_key_value(leg_track,15)!=right.track_get_key_value(leg_track,15),"directional shuffle")
	p.state = State.RUN
	p.face = 0
	p.effort = 0
	p.shuffled = true
	p.velocity = Vector2.RIGHT*2
	for i: int in 60:
		rig._process(.016)
		rig.tree.advance(.016)
	check(rig.shuffle_weight>.95 and rig.shuffle_direction.x>.9 and rig.playback.get_current_node()=="Move","active right shuffle")
	check(float(rig.tree.get("parameters/Move/Footwork/blend_amount"))>.95,"shuffle tree active")
	var skeleton := rig.modifier.get_skeleton()
	var thigh := skeleton.find_bone("Bone_007")
	var first_pose := skeleton.get_bone_pose_rotation(thigh)
	rig.tree.advance(.12)
	check(not first_pose.is_equal_approx(skeleton.get_bone_pose_rotation(thigh)),"shuffle applied to skeleton")
	p.velocity = Vector2.LEFT*2
	for i: int in 60:
		rig._process(.016)
		rig.tree.advance(.016)
	check(rig.shuffle_direction.x<-.9,"active left shuffle")
	p.shuffled = false
	p.velocity = Vector2(0,-4)
	for i: int in 60:
		rig._process(.016)
		rig.tree.advance(.016)
	check(rig.shuffle_weight<.01,"return to run")
	p.velocity = Vector2.ZERO
	print("Checked directional shuffle on ", "girl" if rig.girl else "boy")

func sandbox() -> void:
	var scene := preload("res://scenes/Stage3PlayerTest.tscn").instantiate() as Sandbox
	root.add_child(scene)
	for key: Key in [KEY_C,KEY_F3,KEY_2,KEY_3,KEY_4,KEY_1,KEY_G,KEY_T,KEY_F2,KEY_R]:
		var e := InputEventKey.new()
		e.keycode = key
		e.pressed = true
		scene._input(e)
	check(scene.two!=null and scene.one.controls!=scene.two.controls and Engine.time_scale==1,"local controls")
	scene._process(DT)
	scene.one.controls.bind(PlayerInputChannel.Channel.NONE)
	for i: int in 300:
		scene.ball._physics_process(DT)
		scene.one.controls.swing_released = i==165
		scene.one._physics_process(DT)
		if scene.hits:
			break
	check(scene.hits==1 and scene.ball.velocity.z<0,"feed return")
	scene.process_mode = Node.PROCESS_MODE_DISABLED
	scene.ball.active = false
	for player: AudioStreamPlayer in scene.impact_audio.impact_players:
		player.stop()
	await create_timer(.6,true,false,true).timeout
	scene.free()
	await create_timer(.35,true,false,true).timeout
	print("Checked court switches, rig swap, local player, speed toggle and live feed return")


func channels() -> void:
	var a := PlayerInputChannel.new()
	var b := PlayerInputChannel.new()
	a.bind(PlayerInputChannel.Channel.KB_1)
	b.bind(PlayerInputChannel.Channel.KB_2)
	var e := InputEventKey.new()
	e.keycode = KEY_SHIFT
	e.location = KEY_LOCATION_RIGHT
	for down: bool in [true,false,true]:
		e.pressed = down
		a.event(e)
		b.event(e)
		a.poll()
		b.poll()
	check(not a.shuffle and b.shuffle and b.extra_effort_triggered,"independent shifts")
	e.keycode = KEY_F
	for down: bool in [true,false]:
		e.pressed = down
		a.event(e)
		b.event(e)
	a.poll()
	b.poll()
	check(a.swing_released and not b.swing_released,"independent releases")
	print("Checked split keyboard and double tap")

func lunge_check(p: SquashPlayer,ball: SquashBall) -> void:
	p.position = Vector3(0,0,5.49)
	ball.launch(Vector3(1.5,.9,5.49),Vector3.ZERO)
	ball._flight.front = true
	var before := p.stamina
	p.controls.lunge_triggered = true
	p.controls.lunge_held = true
	p._physics_process(DT)
	check(p.state==State.LUNGE and is_equal_approx(p.stamina,before-p.lunge_cost),"paid lunge")
	p.controls.lunge_triggered = false
	for i: int in 40:
		p._physics_process(DT)
	check(p.bonus>0 and p.swing<0,"lunge hold")
	p.controls.lunge_held = false
	for i: int in 20:
		p._physics_process(DT)
	check(p.struck and p.rail and ball.velocity.z<0,"lunge release")
	print("Checked lunge, hold and release")

func court_shuffle(girl: bool) -> void:
	var scene := preload("res://scenes/MatchScene.tscn").instantiate()
	root.add_child(scene)
	var settings := SettingsManager.new()
	var p := preload("res://scenes/player/SquashPlayer.tscn").instantiate() as SquashPlayer
	p.ball = scene.ball
	(p.get_node("CharacterRig") as CharacterRig).girl = girl
	scene.add_child(p)
	scene.one = p
	scene.attach_guides(settings,null)
	var rig := p.get_node("CharacterRig") as CharacterRig
	var skel := rig.modifier.get_skeleton()
	var thigh := skel.find_bone("Bone_007")
	var reference := PackedFloat32Array()
	for index: int in [0,1,2,3,0]:
		settings.values.court = index
		scene.configure(settings)
		var label: String = scene.COURTS[index]
		check(scene.arena.is_inside_tree() and scene.court==index,label+" loaded")
		p.position = Vector3(0,0,5.49)
		p.velocity = Vector2.ZERO
		p.face = 0
		# A slow first render must still see a lateral step before the
		# player finishes turning into a run, even without held shuffle.
		p.controls.move_dir = Vector2.RIGHT
		for tick: int in 16:
			p._physics_process(DT)
		rig._process(16*DT)
		rig.tree.advance(16*DT)
		check(rig.shuffle_weight>.5,label+" lateral start at 15 FPS")
		print(label," first-frame blend ",rig.shuffle_weight)
		p.controls.move_dir = Vector2.ZERO
		for frame: int in 90:
			p._physics_process(4*DT)
			rig._process(4*DT)
			rig.tree.advance(4*DT)
		p.position = Vector3(0,0,5.49)
		p.controls.shuffle = true
		p.controls.move_dir = Vector2.RIGHT
		var first := Quaternion.IDENTITY
		var delta_angle := 0.0
		for frame: int in 36:
			for tick: int in 4:
				p._physics_process(DT)
			rig._process(4*DT)
			rig.tree.advance(4*DT)
			var amount := float(rig.tree.get("parameters/Move/Footwork/blend_amount"))
			if reference.size()<=frame:
				reference.append(amount)
			else:
				check(absf(reference[frame]-amount)<.001,label+" blend parity")
			if frame==18:
				first = skel.get_bone_pose_rotation(thigh)
			elif frame>18:
				delta_angle = maxf(delta_angle,first.angle_to(skel.get_bone_pose_rotation(thigh)))
		print(label," shuffle ",rig.shuffle_weight," local ",rig.shuffle_direction," thigh delta ",delta_angle)
		check(p.position.x>0 and p.position.y==0 and p.shuffled and rig.shuffle_weight>.95 and
			rig.shuffle_direction.x>.9 and rig.playback.get_current_node()=="Move" and delta_angle>.05,label+" lateral shuffle")
		p.controls.shuffle = false
		p.controls.move_dir = Vector2.ZERO
		for frame: int in 60:
			p._physics_process(4*DT)
			rig._process(4*DT)
			rig.tree.advance(4*DT)
	scene.free()


func check_dive(girl: bool) -> void:
	var p := preload("res://scenes/player/SquashPlayer.tscn").instantiate() as SquashPlayer
	var rig := p.get_node("CharacterRig") as CharacterRig
	rig.girl = girl
	p.ball = SquashBall.new()
	root.add_child(p.ball)
	root.add_child(p)
	var m := rig.modifier
	var s := m.get_skeleton()
	for direction: Vector2 in [Vector2.LEFT,Vector2.RIGHT,Vector2(-1,-1).normalized(),Vector2(1,-1).normalized()]:
		p.position = Vector3(0,0,5)
		p.velocity = Vector2.ZERO
		p.face = 0
		p.stamina = p.bars
		p.controls.move_dir = direction
		p.ball.launch(p.position+Vector3(direction.x*3,.6,direction.y*3),Vector3.ZERO)
		p.controls.dive_triggered = true
		p._physics_process(DT)
		p.controls.dive_triggered = false
		p.controls.move_dir = Vector2.ZERO
		p.ball.active = false
		check(p.state==State.DIVE_LAUNCH,"directional launch")
		var seen := 0
		var last := Vector3.INF
		var peak := 0.0
		var lowest := INF
		var last_rot: Array[Quaternion] = []
		var jump := Vector3.ZERO
		var release_jump := 0.0
		for frame: int in 168:
			evaluate(rig)
			var hip := (s.global_transform*s.get_bone_global_pose(m.bones[0])).origin
			var tip := s.global_transform*s.get_bone_global_pose(m.bones[12])*m.strings_in_hand
			var reach_m := p.flat(tip-p.position).dot(direction)
			if frame>0:
				peak = maxf(peak,hip.distance_to(last))
				for id: int in 22:
					var angle := s.get_bone_pose_rotation(m.bones[id]).angle_to(last_rot[id])
					if frame>120:
						release_jump = maxf(angle,release_jump)
					if angle>jump.x:
						jump = Vector3(angle,id,frame)
			last = hip
			last_rot.clear()
			for id: int in 22:
				last_rot.append(s.get_bone_pose_rotation(m.bones[id]))
			if p.dive>=0:
				seen |= 1 << (p.state-State.DIVE_LAUNCH)
				check(p.state==p.dive_phase(),"dive phase clock")
				check(m.weight==0 or p.dive>=p.rise,"no additive motion")
				for id: int in s.get_bone_count():
					check((s.global_transform*s.get_bone_global_pose(id)).origin.y>=-.00001,"joint floor")
				if frame in [8,36,54,63,74,98,113,137]:
					check_dive_surface(m)
				if frame==8:
					check(hip.y>.55 and hip.y<.93,"push-off depth")
					var shaft := s.get_bone_global_pose(m.bones[12]).basis*m.strings_in_hand
					check(shaft.normalized().y>-.36,"racket sweeps forward during launch")
				if frame==36:
					var chest := (s.global_transform*s.get_bone_global_pose(m.bones[1])).origin
					check(p.flat(chest-hip).dot(direction)>.23 and hip.y>.30 and hip.y<.55,"air line")
					check(reach_m>1.17 and reach_m<1.76,"strike reach %.3f"%reach_m)
					var shoulder_line := s.get_bone_global_pose(m.bones[14]).origin-s.get_bone_global_pose(m.bones[18]).origin
					check(shoulder_line.y*direction.x<-.025,"directional chest roll")
					for id: int in [3,2,1]:
						var joint := m.bones[id]
						var delta := s.get_bone_pose(joint).basis*s.get_bone_rest(joint).basis.inverse()
						var angle := delta.get_rotation_quaternion().get_angle()
						check(angle>.015 and angle<.25,"distributed pitch and twist")
				if p.state==State.DIVE_SLIDE:
					lowest = minf(lowest,hip.y)
					check(hip.y>.09 and hip.y<.4 and reach_m>1,"slide height and reach")
					check(m.dive_bounds(s).position.y>=-.00001,"slide surface")
				if frame==113:
					check(m.weight>.95 and hip.y>.38 and hip.y<.75,"rising")
			p._physics_process(DT)
			p._physics_process(DT)
		print("Dive girl=",rig.girl," heading ",direction," slide min ",lowest," hip step ",peak," max joint radians/id/frame ",jump," release ",release_jump)
		check(jump.x<.65 and release_jump<.3,"continuous joint handoff")
		check(seen==15 and peak<.14 and lowest<.23,"smooth four phases")
		check(rig.playback.get_current_node()==&"Move" and m.weight>.99 and sole_heights(rig).length()<.003,"grounded return")
		p.shuffled = true
		p.velocity = Vector2.RIGHT*2
		for step: int in 24:
			evaluate(rig)
		check(rig.shuffle_weight>.95 and m.weight>.99,"post-dive shuffle")
		p.shuffled = false
		p.velocity = Vector2.ZERO
		for z: float in [.4,9.45]:
			p.position = Vector3(signf(direction.x)*2.9,0,z)
			p.heading = Vector2(direction.x,signf(z-5)).normalized()
			for t: float in [.08,.31,.54,.83,1.12]:
				p.dive = t
				evaluate(rig)
				var box := m.dive_bounds(s)
				check(box.position.x>=-3.2001 and box.end.x<=3.2001 and box.position.z>=-.0001 and box.end.z<=9.7501,"corner bounds")
		p.dive = -1
		p.position = Vector3(0,0,5)
		for i: int in 20:
			evaluate(rig)
	p.ball.free()
	p.free()


# Independent full skin scan, including fingers and shoe tips.
func check_dive_surface(m: SquashRigModifier) -> void:
	var s := m.get_skeleton()
	var body := m.rig.find_child("Mesh_0",true,false) as MeshInstance3D
	var skin: Array[Transform3D] = []
	for i: int in body.skin.get_bind_count():
		var joint := s.find_bone(body.skin.get_bind_name(i))
		skin.append(s.global_transform*s.get_bone_global_pose(joint)*body.skin.get_bind_pose(i))
	var minimum := INF
	for v: int in m.surface_vertices.size():
		var y := 0.0
		for k: int in range(v*4,v*4+4):
			y += (skin[m.surface_indices[k]]*m.surface_vertices[v]).y*m.surface_weights[k]
		minimum = minf(minimum,y)
	var rim := (s.global_transform*s.get_bone_global_pose(m.bones[12])*m.racket_local)*m.racket_bounds
	check(minimum>=-.00001 and rim.position.y>=-.00001,"mesh and racket floor")
	if m.actor.state==State.DIVE_SLIDE:
		check(minimum<.012,"slide contact girl=%s t=%.3f body=%.4f rim=%.4f"%[m.rig.girl,m.actor.dive,minimum,rim.position.y])

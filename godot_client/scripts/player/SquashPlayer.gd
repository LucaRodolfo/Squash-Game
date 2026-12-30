class_name SquashPlayer
extends Node3D

signal contact_display(quality: float, origin: Vector3, outgoing: Vector3)
signal ball_struck(player_id: int, shot_type: int, speed_mps: float, is_forehand: bool)
signal tutorial_motion(distance: float, shuffle: bool)
signal tutorial_effort
signal tutorial_lunge
signal tutorial_miss
signal tutorial_strike(id: int, shot: int, quality: float, ratio: float, speed: float, heat_delta: float, serving: bool)
signal split_step
signal dive_started(player_id: int)
signal dive_finished(player_id: int)
signal stamina_changed(current: float, max_val: float)

enum State { IDLE, RUN, EXTRA_EFFORT, LUNGE, DIVE_LAUNCH, DIVE_AIRBORNE_STRIKE, DIVE_SLIDE, DIVE_RECOVERY, SWINGING, CELEBRATE }
enum ServePhase { NONE, SERVE_READY, SERVE_WINDUP, SERVE_TOSS, SERVE_STRIKE, SERVE_RECOVERY }
# Model space faces +Z. Keep the right-handed contact inside either side wall.
const SERVE_CONTACT := Vector3(-.46,1.015,.815)
var serve_socket: Marker3D
var serve_phase := ServePhase.NONE
var serve_progress: float
var serve_box: int = 1

const Shot = PlayerInputChannel.Shot
@export var player_id: int
@export var ball: SquashBall
@export_group("Ball contact")
@export_range(0.05, 0.20, 0.005) var chest_radius: float = 0.115
@export_group("Footwork")
@export var speed: float = 4.8
@export var radius: float = 0.3
@export var front_margin: float = 0.4
@export var acceleration: float = 10
@export var braking: float = 18
@export var shuffle_rate: float = 26
@export var shuffle_factor: float = 0.5
@export var turn_rate: float = 11
@export var idle_turn: float = 3.2
@export var square_turn: float = 45
@export var cut_duration: float = 0.2
@export var cut_boost: float = 0.22
@export var cut_rate: float = 48
@export var cut_cooldown: float = 0.65
@export var swing_factor: float = 0.85
@export var exhausted_factor: float = 0.62
@export var fatigue_limit: float = 1.25
@export var turn_threshold: float = 1.4
@export var input_threshold: float = .08
@export var cut_memory: float = .1
@export var cut_window: float = .09
@export var cut_release: float = .18
@export var cut_min_speed: float = 1.25
@export var cut_min_input: float = .52
@export var cut_dot: float = .26
@export var cut_straight: float = .98
@export_group("Endurance")
@export var t_zone_center: Vector2 = Vector2(0, CourtBounds.SHORT_Z)
@export_range(0.0, 3.2, 0.01) var t_zone_radius: float = 1.35
@export_range(0.0, 5.0, 0.01) var t_regen_delay: float = 0.0
## Fraction of the entire stamina meter recovered per active second on the T.
@export_range(0.0, 5.0, 0.01) var t_regen_rate: float = 0.5
@export_range(0.0, 1.0, .01) var stamina_power_min_mult: float = .72
@export_range(.1, 4.0, .01) var stamina_power_curve_exp: float = 1.0
@export var drain_threshold: float = .56
@export_range(3,7,1) var bars: float = 5
@export var drain: float = 0.065
@export var perfect_reward: float = 0.25
@export var effort_cost: float = 1
@export var effort_multiplier: float = 1.55
@export var effort_duration: float = 0.70
@export var effort_cooldown: float = 0.3
@export var effort_fade: float = 0.19
@export var effort_attack: float = 0.08
@export var effort_rate: float = 42
@export var effort_sustain: float = 8
@export_group("Lunge and dive")
@export var lunge_speed: float = 8.5
@export var lunge_cost: float = 1
@export var lunge_cooldown: float = 1.2
@export var lunge_range: float = 1.95
@export var bonus_duration: float = 1.1
@export var dive_cost: float = 2
@export var dive_min: float = 1.95
@export var dive_max: float = 4.8
@export var dive_dot: float = 0.5
@export var dive_bias: float = 0.12
@export var dive_speed: float = 8.2
@export var launch_time: float = 0.12
@export var air_time: float = 0.32
@export var slide_time: float = 0.24
@export var recover_time: float = 0.55
@export var dive_extent: float = 1.73
@export var launch_factor: float = 0.4
@export var lunge_stop: float = .06
@export var lunge_residual: float = .2
@export var lunge_offset: float = .75
@export var lunge_min_height: float = .12
@export var lunge_max_height: float = 1.6
@export var lunge_safe: float = .38
@export var upgrade_window: float = .3
@export_group("Shots")
@export var sigma: float = .012
@export var drive_speed: float = 29
var controls := PlayerInputChannel.new()
var points := PackedVector3Array()
var velocities := PackedVector2Array()
var solver := ShotResolver.new()
var state := State.IDLE
var velocity: Vector2
var stamina: float = 5
var effort: float
var cooldown: float
var t_spot: Vector2:
	get: return t_zone_center
var delay: float = t_regen_delay
var regenerating: bool
var recovery_enabled: bool = true
var chest: BoneAttachment3D
var lunging: bool
var destination: Vector2
var bonus: float
var lock: bool
var lunge_cd: float
var dive: float = -1
var heading: Vector2
var swing: float = -1
var struck: bool
var kind: int
var animation_volley: bool
var style: int
var lane: float
var rail: bool
var face: float
var cut: float
var cut_cd: float
var previous: Vector2
var memory: float
var release: float
var turning: float
var turn_window: float
var shuffled: bool
const PLANT_TIMES := [120,200,0,80]
static var plant_index := 0
var fixed_plant := false
var plant_time := 0.0
var plant_delay_ms: int:
	get: return PLANT_TIMES[0] if fixed_plant else plant_ms()
var planted: bool:
	get: return plant_delay_ms>0 and plant_time*1000>=plant_delay_ms
var wall_pressure := 0.0
var volley_boost := 0.0

static func plant_ms() -> int:
	return PLANT_TIMES[plant_index]

var land: float:
	get: return launch_time+air_time
var rise: float:
	get: return land+slide_time
var finish: float:
	get: return rise+recover_time

func serve_yaw() -> float:
	return .78 if serve_box>0 else .30

func serve_contact() -> Vector3:
	return position+SERVE_CONTACT.rotated(Vector3.UP,PI+serve_yaw())

func serve_weight() -> float:
	return 1.0-smoothstep(0,1,serve_progress) if serve_phase==ServePhase.SERVE_RECOVERY else 1.0

func _ready() -> void:
	reset_stamina()
	# Pair only actors on the same court. A rig swap keeps these connections.
	for peer: Node in get_parent().get_children():
		if peer is SquashPlayer and peer!=self and peer.is_node_ready() and ball and peer.ball==ball:
			peer.ball_struck.connect(_opponent_strike)
			ball_struck.connect(peer._opponent_strike)

func _opponent_strike(_id: int, _kind: int, _speed: float, _forehand: bool) -> void:
	if on_t() and dive<0 and state!=State.CELEBRATE:
		split_step.emit()

func reset_stamina() -> void:
	stamina = bars
	delay = t_regen_delay
	regenerating = false

func set_recovery_enabled(enabled: bool) -> void:
	recovery_enabled = enabled
	if not enabled:
		delay = t_regen_delay
		regenerating = false

func on_t() -> bool:
	return flat(position).distance_squared_to(t_zone_center) <= t_zone_radius * t_zone_radius

# Both imported rigs map Spine2 to Bone_001. The attachment follows the
# final pose and is freed with the skeleton when Stage 3 swaps rigs.
func chest_center() -> Vector3:
	if not is_instance_valid(chest):
		var rig := get_node_or_null("CharacterRig") as CharacterRig
		if not rig or not rig.modifier:
			return position + Vector3.UP * 1.35
		var skeleton := rig.modifier.get_skeleton()
		chest = BoneAttachment3D.new()
		chest.name = "Chest"
		skeleton.add_child(chest)
		chest.bone_name = &"Bone_001"
		chest.transform = skeleton.get_bone_global_pose(chest.bone_idx)
	return chest.global_position

# Swept sphere in court metres, independent of mesh scale and footwork.
func hits_chest(start: Vector3, end: Vector3, clearance: float = 0.0) -> bool:
	var center := chest_center()
	var closest := Geometry3D.get_closest_point_to_segment(center, start, end)
	var reach := chest_radius + CourtBounds.RADIUS + clearance
	return closest.distance_squared_to(center) <= reach * reach

func _input(e: InputEvent) -> void:
	controls.event(e)

func flat(v: Vector3) -> Vector2:
	return Vector2(v.x,v.z)

func clamp_point(p: Vector2,extent: Vector2 = Vector2.ZERO) -> Vector2:
	var w := CourtBounds.WIDTH*.5
	return Vector2(clampf(p.x,-w+maxf(radius,-extent.x),w-maxf(radius,extent.x)),clampf(p.y,maxf(maxf(radius,front_margin),-extent.y),CourtBounds.LENGTH-maxf(radius,extent.y)))

func lunge_target(first_only: bool = false) -> Vector2:
	var trial := ball._flight.copy()
	points.clear()
	velocities.clear()
	for i: int in 156:
		ball._integrate(trial,1.0/120,false)
		if trial.ended:
			break
		points.append(trial.p)
		velocities.append(flat(trial.v) if trial.front else Vector2.INF)
	var start := flat(position)
	var best := Vector2.INF
	var score := -INF
	for k: int in range(0,points.size(),2):
		var p := flat(points[k])
		if velocities[k] == Vector2.INF or points[k].y < lunge_min_height or points[k].y > lunge_max_height or start.distance_to(p)>lunge_range:
			continue
		var normal := velocities[k].normalized().orthogonal()
		for j: int in 3:
			if j<2 and velocities[k].length() <= .5:
				continue
			var dir := p.direction_to(start) if j==2 else normal*(2*j-1)
			var target := clamp_point(p+lunge_offset*dir)
			if target.distance_to(p)<.5:
				continue
			if first_only:
				return target
			var travel := start.distance_to(target)
			var arrival := travel/lunge_speed
			var clear := INF
			for m: int in mini(points.size(),k+37):
				if points[m].y <= 1.8:
					clear = minf(clear,start.lerp(target,minf(1,(m+1)/maxf(.0001,120*arrival))).distance_to(flat(points[m])))
			var t := (k+1)/120.0
			var value := (100.0 if clear>=lunge_safe else clear*100)-maxf(0,arrival-t)*200-travel*2-t
			if value>score:
				best = target
				score = value
	return best

# Commit to a single intercept at takeoff. The live dive still has to
# reach it before the second bounce and inside the normal racket window.
func dive_direction(intent: Vector2,offset: Vector2) -> Vector2:
	var trial := ball._flight.copy()
	var start := flat(position)
	var best := (offset.normalized()+dive_bias*intent).normalized()
	var score := INF
	for i: int in ceili(land*120)-1:
		var t := (i+1)/120.0
		ball._integrate(trial,1.0/120,false)
		if trial.ended or trial.bounces>=2:
			break
		if not trial.front or trial.p.y<.02 or trial.p.y>.89:
			continue
		var point := flat(trial.p)
		var dir := start.direction_to(point)
		if dir.dot(intent)<dive_dot:
			continue
		var launch := minf(1,t/launch_time)
		var run := dive_speed*(t-(1-launch_factor)*launch_time*launch*(1-.5*launch))
		var delta := point-clamp_point(start+dir*run,dir*dive_extent*launch)
		var reach := 1.05+.68*launch
		var gap := reach-delta.dot(dir)
		if gap<0 or gap>.55 or absf(delta.cross(dir))>=.46:
			continue
		var cost := absf(gap-.24)+absf(delta.cross(dir))+.1*t
		if cost<score:
			score = cost
			best = dir
	return best

func actions(dir: Vector2) -> void:
	if controls.dive_triggered and ball and ball.active and ball.bounce_count<2:
		var offset := flat(ball.position-position)
		var intent := dir if dir.length()>input_threshold else velocity
		var cost := dive_cost-(lunge_cost if lunge_cd>=lunge_cooldown-upgrade_window and (lunging or bonus>0) else 0.0)
		if offset.length()>dive_min and offset.length()<=dive_max and intent.length()>input_threshold and intent.normalized().dot(offset.normalized())>=dive_dot and stamina>=cost:
			stamina -= cost
			heading = dive_direction(intent.normalized(),offset)
			dive = 0
			swing = -1
			effort = 0
			bonus = 0
			cut = 0
			lunging = false
			lock = false
			struck = false
			dive_started.emit(player_id)
			return
	if controls.extra_effort_triggered and dir.length()>input_threshold and not lunging and cooldown<=0 and stamina>=effort_cost:
		stamina -= effort_cost
		effort = effort_duration
		tutorial_effort.emit()
		cooldown = effort+effort_cooldown
		cut = 0
		velocity = dir.normalized()*speed
	if controls.lunge_triggered and ball and ball.active and not lunging and lunge_cd<=0 and stamina>=lunge_cost:
		destination = lunge_target()
		if destination != Vector2.INF:
			lunging = true
			tutorial_lunge.emit()
			lock = true
			stamina -= lunge_cost
			effort = 0
			lunge_cd = lunge_cooldown
	if controls.swing_held or controls.swing_released or not (lunging or bonus>0):
		lock = false
	var auto_hit := lock and not controls.lunge_held and ball and ball.reached_front and flat(ball.position-position).length()<=1.3 and ball.position.y<=2.35
	if auto_hit and lunging:
		var diff := flat(ball.position-position)
		if diff.length()>.95 and (velocity-flat(ball.velocity)).dot(diff.normalized())>.5:
			auto_hit = false
	if swing<0 and (controls.swing_released or auto_hit):
		swing = 0
		struck = false
		shot_plan = controls.plan if not auto_hit else Vector4.ZERO
		shot_target = controls.target if not auto_hit else Vector3.INF
		kind = controls.shot_type
		style = controls.style
		lane = signf(controls.aim_dir.x)
		rail = auto_hit
		lock = false

func footwork(dt: float,dir: Vector2) -> void:
	if shuffled and not controls.shuffle and (memory>0 or turn_window>0):
		release = cut_release
		memory = release
	elif not controls.shuffle and release<=dt:
		memory = 0
		turning = 0
		turn_window = 0
		release = 0
		return
	else:
		release = 0 if controls.shuffle else release-dt
	memory -= dt
	turn_window -= dt
	if dir.length()<cut_min_input:
		return
	var dot := dir.normalized().dot(previous)
	if memory>0 and dot<cut_dot:
		turn_window = cut_window
	turning += dt
	if memory<=0 or dot>cut_straight or dot<cut_dot or turning>=cut_window:
		previous = dir.normalized()
		turning = 0
	if controls.shuffle:
		memory = cut_memory if velocity.length()>cut_min_speed else 0
	if cut_cd<=0 and release>0 and turn_window>0:
		cut = cut_duration
		cut_cd = cut_cooldown
		release = 0
		memory = 0
		turn_window = 0

func move(dt: float,dir: Vector2) -> void:
	var p := flat(position)
	var extent := Vector2.ZERO
	if dive>=0:
		var factor := lerpf(launch_factor,1,dive/launch_time) if dive<launch_time else 1.0 if dive<land else maxf(0,(rise-dive)/slide_time)**2
		velocity = heading*dive_speed*factor
		extent = heading*dive_extent*minf(1,minf(dive/launch_time,(finish-dive)/recover_time))
	elif lunging:
		var diff := destination-p
		if diff.length()<lunge_stop:
			lunging = false
			velocity *= lunge_residual
			bonus = bonus_duration
		else:
			velocity = diff.limit_length(lunge_speed*dt)/dt
	else:
		var top := speed*lerpf(exhausted_factor,1,minf(1,stamina/fatigue_limit))
		var rate := braking if dir==Vector2.ZERO or dir.dot(velocity)<0 else acceleration
		if effort>0:
			if dir.length()>input_threshold:
				dir = dir.normalized()
			top = speed*lerpf(1,effort_multiplier,smoothstep(0,effort_fade,effort))
			rate = effort_rate if effort>effort_duration-effort_attack else effort_sustain
		else:
			footwork(dt,dir)
			if controls.shuffle:
				top = speed*shuffle_factor
				rate = shuffle_rate
			if cut>0:
				top *= 1+cut_boost*cut/cut_duration
				rate = cut_rate
		if swing>=0:
			top *= swing_factor
		velocity = velocity.lerp(dir*top,1-exp(-rate*dt))
	shuffled = controls.shuffle and effort<=0
	p += velocity*dt
	var bounded := clamp_point(p,extent)
	var final_point := sway(bounded,dt) if lunging or bonus>0 else bounded
	position = Vector3(final_point.x,0,final_point.y)
	var sp := velocity.length()
	var exerting := effort>0 or dive>=0 or lunging
	regenerating = false
	if not recovery_enabled or exerting or sp>.05 or not on_t():
		delay = t_regen_delay
		if not exerting and not shuffled and sp>speed*drain_threshold:
			stamina -= drain*dt*sp/speed
	else:
		var recovery_time := maxf(0.0, dt-delay)
		delay = maxf(0.0, delay-dt)
		if recovery_time>0 and stamina<bars and t_regen_rate>0:
			stamina = minf(bars, stamina+bars*t_regen_rate*recovery_time)
			regenerating = stamina<bars
	var square := shuffled or lunging or bonus>0
	var want := atan2(velocity.x,-velocity.y) if sp>turn_threshold and not square else 0.0
	face = rotate_toward(face,want,dt*(square_turn if square else turn_rate if sp>turn_threshold else idle_turn))
	if bounded.x!=p.x:
		velocity.x = 0
	if bounded.y!=p.y:
		velocity.y = 0

var shot_plan := Vector4.ZERO
var shot_target := Vector3.INF
var managed: bool = false
var eligible: bool = true

func strike_velocity(v: Vector3, quality: float) -> Vector3:
	if not ball.authoritative:
		return v
	ball.heat_strike(quality)
	if quality>=.96 or stamina>=bars:
		return v
	var ratio := clampf(stamina/bars,0,1)
	var mult := lerpf(stamina_power_min_mult,1.0,pow(ratio,stamina_power_curve_exp))
	return solver.scale_power(v,mult)


func update_plant(dt: float,dir: Vector2) -> void:
	if plant_delay_ms>0 and shuffled and dir.length()<=input_threshold and velocity.length()<.25 and dive<0 and not lunging and bonus<=0 and ball and ball.active and serve_phase==ServePhase.NONE:
		plant_time = minf(.25,plant_time+dt)
	else:
		plant_time = 0

static func volley_reward(grade: float) -> float:
	return .15 if grade>=.96 else .10 if grade>=.85 else .05 if grade>=.70 else 0.0

func wall_constraint(v: Vector3) -> float:
	# Ball clearance, independent of the auto-lunge flag named rail.
	var clearance := CourtBounds.WIDTH*.5-.02-absf(ball.position.x)
	var crowded := 1.0-smoothstep(.0,.35,absf(ball.position.x-position.x))
	var across := clampf(-signf(ball.position.x)*v.normalized().x*2.5,0,1)
	var relief := .68 if kind==Shot.LOB else 1.0
	return (1.0-smoothstep(.03,.35,clearance))*minf(1,.80+.12*crowded+.20*across)*relief

static func drop_error(q: float,timing: float,run: float,reach: float) -> float:
	return clampf(1.12+.65*(1-q)+.6*timing+.3*smoothstep(.6,4,run)+.38*smoothstep(.9,1.3,reach),1.12,2.1)

func contact() -> void:
	if not eligible or not ball or not ball.authoritative:
		return
	if struck or not ball.active or not ball.reached_front or ball.bounce_count>=2:
		return
	var diff := flat(ball.position-position)
	var y := ball.position.y
	var v: Vector3
	solver.ball = ball
	solver.origin = ball.position
	var contact_ratio := stamina/bars
	var previous_heat := ball.heat
	var display_quality := 0.65 # Dive save
	if dive>=0:
		var r := 1.05+.68*minf(1,dive/launch_time)
		if dive>=land or diff.dot(heading)<=r-.55 or diff.dot(heading)>r or absf(diff.cross(heading))>=.46 or y>.89 or y<.02:
			return
		wall_pressure = 0
		volley_boost = 0
		kind = Shot.LOB
		v = ball.aim_at_point(ball.position,Vector3(.6*ball.position.x,3.35,.02),12.5)
	else:
		if not ShotResolver.in_window(swing,diff,y):
			return
		var q := 1-.45*clampf((absf(diff.length()-.75)-.3)/.45,0,1)-.25*clampf(maxf((.15-y)/.15,(y-1.5)/.85),0,1)-.3*clampf((velocity.length()-2.5)/3.5,0,1)
		if bonus>0:
			q = 1
		var relative := flat(ball.velocity)-velocity
		var passing := diff.dot(relative)/maxf(2,relative.length())
		var early := maxf((swing-.085)/.215,(-passing-.55)/.9)
		var timing := 0.0 if rail else minf(1,maxf(0,early)+.7*clampf((passing-.22)/.95,0,1)+.6*clampf((.05+diff.rotated(-face).y)/1.1,0,1))
		if planted:
			timing *= .85
		display_quality = q*(1-.65*timing)
		volley_boost = volley_reward(display_quality) if ball.bounce_count==0 else 0.0
		solver.pace = drive_speed*(1+minf(.20,volley_boost+(.10 if planted else 0.0)))
		# Match the contact heat that the ball will have on the way out.
		solver.serve_heat = ball.heat_after_strike(display_quality)
		if shot_plan!=Vector4.ZERO:
			v = solver.planned(shot_plan,kind)
		if shot_plan==Vector4.ZERO or v==Vector3.ZERO:
			v = solver.resolve(kind,style,lane,position.x,rail) if shot_target==Vector3.INF else solver.targeted(shot_target,kind)
		solver.serve_heat = -1
		wall_pressure = wall_constraint(v)
		display_quality *= 1-.48*wall_pressure
		if wall_pressure>0:
			v = solver.scale_power(v,1-.40*wall_pressure)
		var stance := .45 if bonus>0 else 1.0 if shuffled or lunging else 1.5
		var spread := sigma*stance*(1+3.2*(1-q)**2)+timing*(.038+.025*(1-q))
		var pace_credit := .8+.2*smoothstep(6,19,ball.velocity.length())
		spread *= maxf(.67,(.75 if planted else 1.0)*(1-volley_boost*pace_credit))
		spread = spread*(1+1.65*wall_pressure)+.009*wall_pressure
		var elevation := 1.0
		if kind==Shot.DROP and y<=1.9:
			elevation = drop_error(q,timing,velocity.length(),diff.length())
			spread = spread*(1+.35*(elevation-1))+.006*(elevation-1)
		if recovery_enabled and regenerating and bonus<=0 and display_quality>=.96:
			stamina = minf(bars, stamina+perfect_reward)
			regenerating = stamina<bars
		bonus = 0
		v = solver.perturb(v,spread*(1.15 if kind==Shot.BOAST and style==Shot.DROP else 1.0),elevation)
	struck = true
	v = strike_velocity(v,display_quality)
	# launch resets the bounce count before the synchronous animation cue.
	animation_volley = ball.bounce_count==0
	ball.launch(ball.position,v,Vector3.ZERO)
	tutorial_strike.emit(player_id,kind,display_quality,contact_ratio,v.length(),ball.heat-previous_heat,false)
	contact_display.emit(display_quality,ball.position,v)
	ball_struck.emit(player_id,kind,v.length(),ShotResolver.forehand(diff.rotated(-face).x,y))
	animation_volley = false

func dive_phase() -> State:
	if dive<launch_time:
		return State.DIVE_LAUNCH
	if dive<land:
		return State.DIVE_AIRBORNE_STRIKE
	return State.DIVE_SLIDE if dive<rise else State.DIVE_RECOVERY

func _physics_process(dt: float) -> void:
	if not managed:
		controls.poll()
	if state==State.CELEBRATE:
		regenerating = false
		return
	var before := stamina
	regenerating = false
	cooldown -= dt
	lunge_cd -= dt
	bonus -= dt
	cut_cd -= dt
	cut -= dt
	effort = maxf(0,effort-dt)
	if dive>=0:
		dive += dt
		if dive>=finish:
			dive = -1
			dive_finished.emit(player_id)
	else:
		actions(controls.move_dir)
	var direction := controls.move_dir
	# One short recovery step. Manual movement takes precedence immediately.
	if serve_phase==ServePhase.SERVE_RECOVERY and direction==Vector2.ZERO and not lunging and dive<0:
		direction = (t_zone_center-flat(position)).limit_length()*.52*sin(PI*serve_progress)
	var previous_position := position
	move(dt,direction)
	update_plant(dt,direction)
	if tutorial_motion.has_connections() and position!=previous_position:
		tutorial_motion.emit(position.distance_to(previous_position),shuffled)
	contact()
	if swing>=0:
		swing += dt
		if swing>=.42:
			swing = -1
			if not struck:
				tutorial_miss.emit()
	if dive>=0:
		state = dive_phase()
	elif swing>=0:
		state = State.SWINGING
	elif lunging:
		state = State.LUNGE
	elif effort>0:
		state = State.EXTRA_EFFORT
	else:
		state = State.RUN if velocity.length()>.05 else State.IDLE
	stamina = clampf(stamina,0,bars)
	if stamina!=before:
		stamina_changed.emit(stamina,bars)

func sway(p: Vector2,dt: float) -> Vector2:
	if not ball or not ball.active or ball.position.y>1.8:
		return p
	var from := flat(ball.position)
	var path := flat(ball.velocity)*dt
	var near := from+path*clampf((p-from).dot(path)/maxf(1e-12,path.length_squared()),0,1)
	var away := p-near
	if away.length()>=.35:
		return p
	var normal := away.normalized() if away.length()>.000001 else -path.orthogonal().normalized()
	return clamp_point(near+.355*(Vector2.RIGHT if normal==Vector2.ZERO else normal))

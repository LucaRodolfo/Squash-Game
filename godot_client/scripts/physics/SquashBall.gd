class_name SquashBall
extends Node3D

signal hit_front_wall(pos: Vector3, speed_mps: float)
signal hit_side_wall(pos: Vector3, side: int, speed_mps: float)
signal hit_back_wall(pos: Vector3, speed_mps: float)
signal bounced_floor(pos: Vector3, bounce_count: int, speed_mps: float)
signal hit_tin(pos: Vector3)
signal went_out(pos: Vector3, wall: String)
signal rolling_nick_triggered(pos: Vector3)
signal double_bounced(pos: Vector3)
signal down_before_front(pos: Vector3)
signal cleared

const DT := 1.0 / 240.0
const LOW := CourtBounds.LOW
const HIGH := CourtBounds.HIGH
# Leave a millimetre at each plane for float rounding. Near-wall forecasts
# use the same swept contact test and tie order as live ball movement.
const INTERIOR := AABB(LOW + Vector3.ONE * .001, HIGH - LOW - Vector3.ONE * .002)
const NEGATIVE: Array[String] = ["left", "floor", "front"]
const POSITIVE: Array[String] = ["right", "ceiling", "back"]

@export var gravity: float = 9.81
@export var drag: float = 0.0155
@export_group("Rebounds")
@export var wall_restitution: float = 0.5
@export var floor_restitution: float = 0.43
@export var wall_tangent: float = 0.92
@export var floor_tangent: float = 0.82
@export var dead_speed: float = 0.45
@export var roll_deceleration: float = 1.6
@export_group("Temperature")
@export_range(0, 1) var heat: float = 0.0
@export var heat_bonus: float = 0.12
@export_range(0, 1, .001) var heat_gain_perfect: float = .12
@export_range(0, 1, .001) var heat_gain_great: float = .085
@export_range(0, 1, .001) var heat_gain_good: float = .055
@export_range(0, 1, .001) var heat_gain_fair: float = .03
@export_range(0, 1, .001) var heat_gain_mishit: float = .01
@export_group("Rolling nick")
## Maximum ball-center height in metres at a swept side/back contact.
@export_range(0.02, 0.2, 0.001) var nick_height_threshold: float = 0.05
@export var nick_min_speed: float = 3.0
@export var nick_min_angle: float = 10.0
@export var nick_max_angle: float = 45.0
@export var nick_rebound: float = 0.62
@export_range(0.001, 2) var nick_window: float = 0.55
@export var nick_stop_speed: float = 0.65
@export_range(0.0, 1.0, 0.01) var nick_min_chance: float = 0.15
@export_range(0.0, 1.0, 0.01) var nick_max_chance: float = 0.65
## Negative selects live randomness. Tests can supply a roll in [0, 1].
@export_range(-1.0, 1.0, 0.01) var nick_rng_override: float = -1.0

var authoritative: bool = true
var _nick_rng := RandomNumberGenerator.new()
var _sweep := PackedVector3Array()

var _flight := BallPhysics.new()
var _remaining: float = 0.0
var active: bool = false
var angular_velocity: Vector3
var continuous_launch := false
var velocity: Vector3:
	get: return _flight.v
var bounce_count: int:
	get: return _flight.bounces
var reached_front: bool:
	get: return _flight.front

@export_group("Serve toss")
@export_range(.25,.38,.005) var serve_toss_duration: float = .36
## Height above the straight release-to-contact line at mid-flight (metres).
@export_range(.05,.35,.005) var serve_toss_height: float = .16
var held_socket: Marker3D
var release_point: Vector3
var contact_point: Vector3

# Reserve one authority roll per setup so drawing a guide never advances RNG.
func reserve_serve_roll() -> float:
	return nick_rng_override if nick_rng_override>=0 else _nick_rng.randf()

func hold_for_serve(server: SquashPlayer) -> void:
	reset_ball(server.position)
	held_socket = server.serve_socket
	follow_hand()
	if is_inside_tree():
		reset_physics_interpolation()

func follow_hand() -> void:
	if is_instance_valid(held_socket):
		global_position = held_socket.global_position
		_flight.p = position

func release_serve(target: Vector3) -> void:
	follow_hand()
	held_socket = null
	release_point = position
	contact_point = target

func sample_toss(t: float) -> void:
	position = contact_point if t>=1 else release_point.lerp(contact_point,t)+Vector3.UP*(4.0*serve_toss_height*t*(1.0-t))
	_flight.p = position

func reset_ball(pos: Vector3) -> void:
	held_socket = null
	active = false
	angular_velocity = Vector3.ZERO
	_remaining = 0
	_flight = BallPhysics.new()
	position = CourtBounds.clamp_to_court(pos)
	_flight.p = position
	_sweep.clear()
	_flight.heat = heat
	cleared.emit()

# Use the same contact grades as ShotBurst. Feeds and resets are not strikes.
func heat_strike(quality: float) -> void:
	if not authoritative:
		return
	heat = heat_after_strike(quality)
	_flight.heat = heat

func heat_after_strike(quality: float) -> float:
	var gain := heat_gain_mishit
	if quality>=.96:
		gain = heat_gain_perfect
	elif quality>=.85:
		gain = heat_gain_great
	elif quality>=.70:
		gain = heat_gain_good
	elif quality>=.48:
		gain = heat_gain_fair
	return clampf(heat+gain,0,1)

## Spin is reserved for callers. The reference simulation has no Magnus term.
@warning_ignore("shadowed_variable", "unused_parameter")
func launch(origin: Vector3, velocity: Vector3, spin: Vector3 = Vector3.ZERO) -> void:
	continuous_launch = active and position.distance_squared_to(origin)<.0002
	reset_ball(origin)
	continuous_launch = false
	_flight.v = velocity
	angular_velocity = spin
	active = true

func _physics_process(delta: float) -> void:
	if not active:
		return
	_sweep.clear()
	_remaining += delta
	_flight.heat = heat
	while _remaining + 1e-9 >= DT:
		_remaining -= DT
		_sweep.append(_flight.p)
		_step(_flight, DT, true)
	position = _flight.p
	heat = _flight.heat

func hits_chest(player: SquashPlayer) -> bool:
	var end := position
	for i: int in range(_sweep.size()-1, -1, -1):
		if player.hits_chest(_sweep[i], end):
			return true
		end = _sweep[i]
	return _sweep.is_empty() and player.hits_chest(position, position)

# The receiver counts local minima in the sampled positions. A physics
# contact can fall between samples, so use the same test as the planner.
static func sampled_bounce(before: Vector3, point: Vector3, after: Vector3) -> bool:
	return point.y < before.y and after.y >= point.y and point.y < .15

# Only the headless training server opts in. A span contains one position per
# free tick followed by the final velocity. The caller steps contacts normally.
static var native_forecasts := false
func forecast_span(s: BallPhysics, dt: float, limit: int) -> PackedVector3Array:
	var lo := INTERIOR.position
	var hi := INTERIOR.end
	var args := PackedFloat64Array([s.p.x,s.p.y,s.p.z,s.v.x,s.v.y,s.v.z,
		dt,drag,gravity,mini(1024,limit),lo.x,lo.y,lo.z,hi.x,hi.y,hi.z])
	return ClassDB.class_call_static(&"SquashDense",&"flight",args)

# The interception planner samples 360 times at 90 Hz. With no fractional
# starting tick, every third sample lands exactly on an eighth physics tick.
# The sample schedule (2,5,8,10,13,16,...) is the same as the DT loop below.
func _intercept_path(state: BallPhysics) -> PackedVector3Array:
	var points := PackedVector3Array()
	var span := forecast_span(state,DT,960) if not state.resting else PackedVector3Array()
	var span_start := 0
	var bounces := bounce_count
	for i: int in 360:
		@warning_ignore("integer_division")
		var tick := (i+1)*8/3
		while tick > span_start + maxi(0,span.size()-1):
			if not span.is_empty():
				state.p = span[-2]
				state.v = span[-1]
				span_start += span.size()-1
			_step(state,DT,false)
			span_start += 1
			span = forecast_span(state,DT,960-span_start) if not state.resting and span_start < 960 else PackedVector3Array()
		var x := state.p if tick == span_start else span[tick-span_start-1]
		points.append(x)
		if i > 0:
			var before := position if i == 1 else points[i-2]
			if sampled_bounce(before,points[i-1],x):
				bounces += 1
			if bounces >= 2:
				break
	return points

func predict_trajectory(steps: int, step_dt: float, stop_at_second_bounce: bool = false) -> PackedVector3Array:
	var points := PackedVector3Array()
	var state := _flight.copy()
	state.heat = heat
	if native_forecasts and active and steps==360 and step_dt==1.0/90 and stop_at_second_bounce and _remaining==0:
		return _intercept_path(state)
	var elapsed := _remaining
	var bounces := bounce_count
	for i: int in steps:
		elapsed += step_dt
		while active and elapsed + 1e-9 >= DT:
			_step(state, DT, false)
			elapsed -= DT
		points.append(state.p)
		if stop_at_second_bounce and i > 0:
			var before := position if i == 1 else points[i - 2]
			if sampled_bounce(before, points[i - 1], state.p):
				bounces += 1
			if bounces >= 2:
				break
	return points

func _step(s: BallPhysics, dt: float, live: bool) -> void:
	_integrate(s, dt, live)

func _roll(s: BallPhysics, dt: float, live: bool) -> void:
	if s.roll(dt, nick_stop_speed, roll_deceleration):
		s.bounces = 2
		s.ended = true
		if live:
			bounced_floor.emit(s.p, 2, 0)
			double_bounced.emit(s.p)

func _integrate(s: BallPhysics, dt: float, live: bool) -> void:
	if s.resting:
		_roll(s, dt, live)
		return
	var reached_front_at_start := s.front
	s.v -= s.v * (drag * s.v.length() * dt) + Vector3.UP * gravity * dt
	# Between contacts this integrator has constant velocity after drag and
	# gravity. A segment ending well inside the court cannot hit a plane.
	if not live and dt > 1e-9:
		var endpoint := s.p + s.v * dt
		if INTERIOR.has_point(endpoint):
			s.p = endpoint
			return
	var remaining := dt
	for iteration: int in 8:
		if remaining <= 1e-9:
			break
		var time := remaining
		var axis := -1
		# Strict comparison preserves the source X, Z, Y tie order.
		for index: int in 3:
			var a := 0 if index == 0 else 3 - index
			var speed := s.v[a]
			if speed == 0:
				continue
			var plane := LOW[a] if speed < 0 else HIGH[a]
			var t := (plane - s.p[a]) / speed
			if t < time:
				time = maxf(0, t)
				axis = a
		s.p = CourtBounds.clamp_to_court(s.p + s.v * time)
		if axis < 0:
			break
		remaining -= time
		var incoming := s.v[axis]
		var wall := NEGATIVE[axis] if incoming < 0 else POSITIVE[axis]
		s.p[axis] = LOW[axis] if incoming < 0 else HIGH[axis]
		if live:
			_sweep.append(s.p)
		if s.first_contact == Vector3.INF:
			s.first_contact = s.p
			s.first_wall = wall
		var n := absf(incoming)
		if (reached_front_at_start and not s.ended and s.bounces == 0
				and CourtBounds.is_in_nick_zone(s.p, wall, nick_height_threshold) and _nick_angle(s.v)
				and _wins_nick(s, live)):
			s.v *= nick_rebound
			s.v[axis] *= -1
			s.v.y = 0
			s.resting = true
			s.nick_left = nick_window
			s.bounces = 1
			s.first_bounce = s.p
			if live:
				_wall_signal(s.p, wall, n)
				rolling_nick_triggered.emit(s.p)
			_roll(s, remaining, live)
			return
		var floor_hit := wall == "floor"
		if floor_hit and n < dead_speed:
			s.v.y = 0
			s.resting = true
			_contact(s, wall, n, live, true)
			return
		var restitution := (wall_restitution + heat_bonus * s.heat) * (1 - 0.003 * minf(n, 45))
		if floor_hit:
			restitution = (floor_restitution + heat_bonus * s.heat) * (1 - 0.004 * minf(n, 30))
			s.v *= floor_tangent
		elif wall != "ceiling":
			s.v *= wall_tangent
		s.v[axis] = -incoming * restitution
		_contact(s, wall, n, live, false)

func placement_quality(p: Vector3, v: Vector3) -> float:
	var span := CourtBounds._height(nick_height_threshold) - LOW.y
	var precision := 1.0 - clampf((p.y-LOW.y)/maxf(span, 1e-9), 0.0, 1.0)
	var horizontal := Vector2(v.x, v.z).length()
	var angle := rad_to_deg(atan2(-v.y, horizontal))
	var sharpness := clampf((angle-nick_min_angle)/maxf(1e-9, nick_max_angle-nick_min_angle), 0.0, 1.0)
	var pace := clampf((horizontal-nick_min_speed)/12.0, 0.0, 1.0)
	return precision * (0.6 + 0.2*sharpness + 0.2*pace)

func _wins_nick(s: BallPhysics, live: bool) -> bool:
	var chance := lerpf(nick_min_chance, nick_max_chance, placement_quality(s.p, s.v))
	if s.serve_roll>=0:
		return s.serve_roll < chance
	# Rally forecasts still wait for the authority to resolve the seam.
	if not authoritative or (not live and nick_rng_override < 0.0):
		return false
	var roll := nick_rng_override if nick_rng_override >= 0.0 else _nick_rng.randf()
	return roll < chance

func _nick_angle(v: Vector3) -> bool:
	var horizontal := Vector2(v.x, v.z).length()
	return v.y < 0 and horizontal >= nick_min_speed and -v.y >= horizontal * tan(deg_to_rad(nick_min_angle)) and -v.y <= horizontal * tan(deg_to_rad(nick_max_angle)) + 1e-9

func _wall_signal(p: Vector3, wall: String, n: float) -> void:
	match wall:
		"front": hit_front_wall.emit(p, n)
		"back": hit_back_wall.emit(p, n)
		"left", "right": hit_side_wall.emit(p, -1 if wall == "left" else 1, n)

func _contact(s: BallPhysics, wall: String, n: float, live: bool, dead: bool) -> void:
	if s.ended:
		return
	if live:
		_wall_signal(s.p, wall, n)
	if CourtBounds.is_out_of_bounds(s.p, wall):
		s.ended = true
		if live:
			went_out.emit(s.p, wall)
	elif wall == "front" and not s.front:
		if CourtBounds.is_tin_hit(s.p):
			s.ended = true
			if live:
				hit_tin.emit(s.p)
		else:
			s.front = true
	elif wall == "floor":
		if s.bounces==0:
			s.first_bounce = s.p
		s.bounces += 2 if dead else 1
		if live:
			bounced_floor.emit(s.p, s.bounces, n)
		if not s.front:
			s.ended = true
			if live:
				down_before_front.emit(s.p)
		elif s.bounces >= 2:
			s.ended = true
			if live:
				double_bounced.emit(s.p)

func aim_at_point(origin: Vector3, target: Vector3, speed: float) -> Vector3:
	var goal := CourtBounds.clamp_to_court(target)
	var virtual := goal
	var result := _low_arc(virtual - origin, speed)
	for attempt: int in 8:
		var trial := BallPhysics.new()
		trial.p = origin
		trial.v = result
		trial.heat = heat
		var skipped := 0
		if native_forecasts:
			var span := forecast_span(trial,1.0/120,480)
			if not span.is_empty():
				trial.p = span[-2]
				trial.v = span[-1]
				skipped = span.size()-1
		for tick: int in 480-skipped:
			_integrate(trial, 1.0 / 120, false)
			if trial.first_contact != Vector3.INF:
				break
		if trial.first_contact == Vector3.INF:
			break
		if trial.first_wall == "floor" and goal.y > 0.1:
			speed *= 1.12
		elif trial.first_contact.distance_to(goal) < 0.015:
			break
		else:
			virtual += goal - trial.first_contact
		result = _low_arc(virtual - origin, speed)
	return result

func _low_arc(offset: Vector3, speed: float) -> Vector3:
	var flat := Vector3(offset.x, 0, offset.z)
	var distance := maxf(0.05, flat.length())
	if gravity == 0:
		return offset.normalized() * speed
	var disc := -1.0
	speed = maxf(speed, 0.1)
	while true:
		disc = speed ** 4 - gravity * (gravity * distance * distance + 2 * offset.y * speed * speed)
		if disc >= 0 or speed >= 80:
			break
		speed *= 1.08
	var angle := atan((speed * speed - sqrt(disc)) / (gravity * distance)) if disc >= 0 else PI / 4
	return flat * (speed * cos(angle) / distance) + Vector3.UP * speed * sin(angle)

class_name BallPhysics
extends RefCounted

# One flight. No scene references, shared by live stepping and prediction.
var p: Vector3 = Vector3(0,1,5)
var v: Vector3
var heat: float = 0.0
var front: bool
var ended: bool
var resting: bool
var bounces: int
var serve_roll: float = -1.0
var first_bounce := Vector3.INF
var nick_left: float
var first_contact: Vector3 = Vector3.INF
var first_wall: String

func copy() -> BallPhysics:
	var result := BallPhysics.new()
	result.p = p
	result.v = v
	result.heat = heat
	result.front = front
	result.ended = ended
	result.resting = resting
	result.bounces = bounces
	result.serve_roll = serve_roll
	result.first_bounce = first_bounce
	result.nick_left = nick_left
	result.first_contact = first_contact
	result.first_wall = first_wall
	return result

func roll(dt: float, stop_speed: float, deceleration: float) -> bool:
	var speed := v.length()
	if speed > 0.0001:
		v *= 1.0 - minf(speed, deceleration * dt) / speed
		p += v * dt
		var bounded := CourtBounds.clamp_to_court(p)
		if bounded.x != p.x:
			v.x *= -0.4
		if bounded.z != p.z:
			v.z *= -0.4
		p = bounded
	p.y = CourtBounds.LOW.y
	if nick_left > 0:
		nick_left -= dt
		if nick_left <= 1e-9 or v.length() <= stop_speed:
			nick_left = 0
			return true
	return false


class_name CourtBounds
extends Resource

const WIDTH := 6.4
const LENGTH := 9.75
const CEILING := 5.64
const RADIUS := 0.02
const TIN := 0.48
const SERVICE := 1.78
const LINE := 0.05
const BOX := 1.6
const SHORT_Z := 5.49
const FRONT_OUT := 4.57
const BACK_OUT := 2.13
const LOW := Vector3(-WIDTH / 2 + RADIUS, RADIUS, RADIUS)
const HIGH := Vector3(WIDTH / 2 - RADIUS, CEILING - RADIUS, LENGTH - RADIUS)

static func get_side_wall_out_height(z: float) -> float:
	return FRONT_OUT - (FRONT_OUT - BACK_OUT) * z / LENGTH

# Match Standard-build Vector3 precision at inclusive line boundaries.
static func _height(value: float) -> float:
	return Vector3(0, value, 0).y

static func is_out_of_bounds(p: Vector3, wall: String) -> bool:
	match wall:
		"ceiling": return true
		"front": return p.y >= _height(FRONT_OUT)
		"back": return p.y >= _height(BACK_OUT)
		"left", "right": return p.y >= _height(get_side_wall_out_height(p.z))
	return false

static func is_tin_hit(p: Vector3) -> bool:
	return p.y <= _height(TIN)

static func is_in_nick_zone(p: Vector3, wall: String, height: float) -> bool:
	# The sweep snaps the contact to its exact plane. No proximity epsilon.
	if p.y < LOW.y or p.y > _height(height):
		return false
	match wall:
		"left": return p.x == LOW.x
		"right": return p.x == HIGH.x
		"back": return p.z == HIGH.z
	return false

static func clamp_to_court(p: Vector3) -> Vector3:
	return p.clamp(LOW, HIGH)

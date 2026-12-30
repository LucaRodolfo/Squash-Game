extends SquashAIController
## Each resource sets its own shot distribution, independently of movement skill.
enum Route { RAIL, CROSS, DROP, LOB, BOAST, KILL }
@export_group("Rally choices")
@export var rail_weight := 35.0
@export var cross_weight := 22.0
@export var drop_weight := 19.0
@export var lob_weight := 13.0
@export var boast_weight := 6.0
@export var kill_weight := 5.0
@export var hunt_winners := false

# Carry a bounded deficit across rallies when a rail was blocked. Each match
# receives a fresh resource so this history never crosses player boundaries.
var _rail_deficit := 0.0


func _plan_for(route: int, x: Vector3, opponent: SquashPlayer) -> Vector4:
	var side := 1.0 if x.x >= 0 else -1.0
	var open := -1.0 if opponent.position.x > 0 else 1.0
	match route:
		Route.RAIL:
			return Vector4(rng.randf_range(1.05, 1.48), side * 2.88, rng.randf_range(7.8, 8.7), 30)
		Route.CROSS:
			return Vector4(rng.randf_range(1.0, 1.48), -side * 2.68, 8.2, 30)
		Route.DROP:
			var lane := open if hunt_winners else (side if rng.randf() < 0.65 else -side)
			return Vector4(0.48 + margin[level], lane * 2.75, 0, 0)
		Route.LOB:
			return Vector4(rng.randf_range(3.25, 3.75), (open if hunt_winners else -side) * 2.48, 8.5, 13)
		Route.BOAST:
			return Vector4(0, side, 0, 25)
		_:
			return Vector4(0.56 + margin[level], open * 2.83, 0, 35)


func _pressure(opponent: SquashPlayer, route: int, x: Vector3) -> float:
	# The easiest interception anywhere along the flight bounds how hard
	# it is to return. Negative slack means even the best window is late.
	var best_slack := -INF
	var here := opponent.flat(opponent.position)
	for i: int in check.samples.size():
		var pos := check.samples[i]
		if not check.flags[i] or pos.y < 0.03 or pos.y > 2.25:
			continue
		var distance := maxf(0.0, here.distance_to(opponent.flat(pos)) - 1.12)
		var slack := (i + 1) * check.dt - 0.20 - distance / opponent.speed
		best_slack = maxf(best_slack, slack)
	var score := -clampf(best_slack, -2.0, 2.0)
	if best_slack < 0:
		score += 1.0
	if route == Route.KILL and (x.y < 0.55 or x.z > 6.5):
		score -= 0.36
	if route == Route.DROP and x.z > 7.0:
		score -= 0.15
	return score


func choose(c: PlayerInputChannel, x: Vector3, opponent: SquashPlayer) -> bool:
	solver.origin = x
	var mix := PackedFloat32Array([rail_weight, cross_weight, drop_weight, lob_weight, boast_weight, kill_weight])
	var available := 0
	var total := 0.0
	for i: int in mix.size():
		mix[i] = maxf(0.0, mix[i])
		available += int(mix[i] > 0)
		total += mix[i]
	if total == 0:
		return false
	var share := mix[Route.RAIL] / total
	if not hunt_winners and share > 0.5 and share < 1.0:
		var adjusted := clampf(share + 0.35 * _rail_deficit, 0.05, 0.99)
		mix[Route.RAIL] = (total - mix[Route.RAIL]) * adjusted / (1.0 - adjusted)
	var kinds := [Shot.DRIVE, Shot.DRIVE, Shot.DROP, Shot.LOB, Shot.BOAST, Shot.DRIVE]
	var best := -INF
	var selected := -1
	var plan_data := Vector4.ZERO
	for pass_id: int in 2:
		var pool := mix.duplicate()
		for attempt: int in available:
			var route := rng.rand_weighted(pool)
			if route < 0:
				break
			pool[route] = 0.0
			var candidate := _plan_for(route, x, opponent)
			var velocity := solver.planned(candidate, kinds[route])
			if velocity == Vector3.ZERO:
				continue
			check.trial(solver.ball, x, velocity, opponent, 0.39 if pass_id == 0 else 0.0)
			if check.obstacle or check.outcome != "two":
				continue
			var score := _pressure(opponent, route, x) if hunt_winners else 0.0
			if score > best:
				best = score
				selected = route
				plan_data = candidate
			# A clean winner with at least 150 ms to spare needs no further search.
			if not hunt_winners or best >= 1.15:
				break
		if selected >= 0:
			break
	if selected < 0:
		return false
	_rail_deficit = clampf(_rail_deficit + share - float(selected == Route.RAIL), -2.0, 3.0)
	c.shot_type = kinds[selected]
	c.style = Shot.DRIVE
	c.aim_dir = Vector2(signf(plan_data.y), 0)
	c.plan = plan_data
	return true

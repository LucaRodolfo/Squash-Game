extends RefCounted
## Match-only decisions for the offline Challenge roster. No training dependencies.
const Shot = PlayerInputChannel.Shot
var recent: Array[int] = []
var rank: int

func prepare(p: SquashPlayer, earned_seed: int) -> void:
	rank = earned_seed
	# The slider build is already applied. These are physical exceptions for CPUs only.
	if rank<=2:
		p.speed = 6.4
		p.bars = 7.0
		p.drive_speed = 38.0 if rank==1 else 34.25
		p.sigma = .036*pow(.25,1.3) if rank==1 else 0.0
		p.t_regen_rate *= 1.10
	elif rank<=4:
		p.bars *= 1.30
		p.t_regen_rate *= 1.10
	elif rank<=7:
		p.bars *= 1.20
		p.t_regen_rate *= 1.05
	elif rank<=10:
		p.bars *= 1.10
	p.reset_stamina()
	p.tutorial_strike.connect(_record)

func _record(_id: int, kind: int, _quality: float, _ratio: float, _speed: float, _heat: float, serving: bool) -> void:
	# Keep only actual contacts, not missed swings or serving choices.
	if not serving:
		recent.append(kind)
		if recent.size()>6:
			recent.pop_front()

func recover(ai: SquashAIController, m: MatchManager, p: SquashPlayer, inputs: PackedFloat32Array) -> void:
	# The meter only recharges when stationary. Give way to the incoming
	# player and the outgoing ball before looking for a safe place to rest.
	if p.stamina>=p.bars*.94 or p.lunging or p.dive>=0 or p.effort>0:
		return
	var rival := m.players[1-p.player_id]
	ai.recover(p,rival)
	var here := p.flat(p.position)
	var to_t := p.t_zone_center-here
	var other := p.flat(rival.position)
	var clear := ai.dodge==Vector2.ZERO and here.distance_to(other)>1.4
	if clear and ai.intercept.is_finite():
		clear = here.distance_to(Geometry2D.get_closest_point_to_segment(here,other,ai.intercept))>1.02
	var rest := clear and to_t.length()<p.t_zone_radius-.24
	var motion := Vector2.ZERO if rest else p.controls.move_dir
	inputs[0] = motion.x
	inputs[1] = motion.y
	inputs[2] = float(rest)
	inputs[3] = 0.0

func budget(ai: SquashAIController, m: MatchManager, p: SquashPlayer) -> void:
	var c := p.controls
	if not (c.extra_effort_triggered or c.lunge_triggered or c.dive_triggered):
		return
	var boost := c.extra_effort_triggered
	var dive := c.dive_triggered
	var lunge := c.lunge_triggered
	c.extra_effort_triggered = false
	c.lunge_triggered = false
	c.dive_triggered = false
	if m.last==p.player_id or not m.ball.active or p.dive>=0 or p.lunging or p.effort>0:
		return
	var delta := p.flat(m.ball.position-p.position)
	var gap := delta.length()
	var dying := m.ball.bounce_count==1 and m.ball.velocity.y<0 and m.ball.position.y<.55
	var urgent := dying or (not ai.feasible and ai.due<.26)
	# Avoid turning a routine shuffle or a change of direction into a paid move.
	if ai.feasible and not dying:
		return
	var reserve := p.fatigue_limit if not urgent else 0.0
	if dive and urgent and m.front and gap>p.dive_min and gap<=p.dive_max and m.ball.position.y<1.25 and p.stamina>=p.dive_cost:
		c.dive_triggered = true
		c.move_dir = delta.normalized()
	elif lunge and m.front and gap>1.02 and gap<p.lunge_range+.65 and (urgent or ai.due<.38) and p.stamina>=reserve+p.lunge_cost:
		c.lunge_triggered = true
	elif boost and ai.due>.25 and ai.due<1.4 and p.stamina>=reserve+p.effort_cost:
		var run := ai.target-p.flat(p.position)
		c.extra_effort_triggered = run.length()>1.8 and run.normalized().dot(c.move_dir)>.65

func vary_shot(m: MatchManager, p: SquashPlayer, rng: RandomNumberGenerator) -> void:
	var c := p.controls
	if not c.swing_released or p.swing>=0 or p.dive>=0 or m.last==p.player_id:
		return
	var rival := m.players[1-p.player_id]
	var x := m.ball.position
	var o := rival.position
	var tired := rival.stamina<rival.bars*.35
	var stretched := absf(x.x)>2.96 or x.y<.22 or p.stamina<p.fatigue_limit
	var forward := o.z<4.5 or rival.velocity.y < -2.2
	var deep := o.z>6.25 or rival.velocity.y>2.2
	var repeat := recent.count(c.shot_type)
	var streak := recent.size()>=2 and recent[-1]==c.shot_type and recent[-2]==c.shot_type
	var opening := (deep and x.z<6.5 and not stretched) or forward or tired
	var chance := .18 + (.16 if opening else 0.0) + (.08 if rank<=7 else 0.0)
	if not streak and repeat<4 and rng.randf()>=chance:
		return
	# Keep the learned shot as a preference. Recent repetition makes it
	# less attractive, but a defensive lob is always available under pressure.
	var options := PackedFloat32Array([1.5, .45, .65, .8])
	if forward:
		options[Shot.LOB] += 2.5
		options[Shot.DRIVE] += 1.7
	if deep:
		options[Shot.DROP] += 3.4
		options[Shot.BOAST] += 1.0
	if tired:
		options[Shot.DROP if o.z>5.3 else Shot.DRIVE] += 1.6
	if x.z>6.6 and absf(x.x)>1.65:
		options[Shot.BOAST] += 1.6
	if x.y>.65 and x.y<1.9 and m.ball.bounce_count==0:
		options[Shot.DRIVE] += 1.2
	if stretched:
		options[Shot.LOB] += 2.5
		options[Shot.DROP] *= .15
	if x.z>7.3 or x.y>1.9:
		options[Shot.DROP] *= .2
	options[c.shot_type] += 1.2
	for k: int in 4:
		options[k] /= 1.0+recent.count(k)*.85
	if streak:
		options[c.shot_type] *= .12
	var choice := rng.rand_weighted(options)
	if choice==c.shot_type:
		return
	# Use the same assisted shot resolver as a human. Never carry a lob's
	# precision target into a drive or a drop.
	var side := signf(x.x) if absf(x.x)>.2 else (1.0 if rng.randf()<.5 else -1.0)
	var lane := -signf(o.x) if absf(o.x)>.55 else side
	if choice==Shot.BOAST:
		lane = side
	elif choice==Shot.LOB and absf(o.x)<.55:
		lane = -side
	c.shot_type = choice
	c.style = Shot.DRIVE if choice==Shot.BOAST else choice
	c.aim_dir = Vector2(lane,0)
	c.target = Vector3.INF
	c.plan = Vector4.ZERO

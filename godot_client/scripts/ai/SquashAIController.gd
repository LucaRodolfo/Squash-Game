class_name SquashAIController
extends Resource

const Shot = PlayerInputChannel.Shot
@export_enum("Riley","Morgan","Casey") var level: int = 1
@export var speeds := Vector3(3.5,4.2,4.7)
@export var errors := Vector3(.04,.025,.015)
@export var reactions := Vector3(.36,.23,.16)
@export var lunges := Vector3(1e9,14,6)
@export var skill := Vector3(.25,.6,.92)
@export var volley := Vector3(.1,.4,.7)
@export var margin := Vector3(.3,.2,.13)
@export_range(.4,1.5,.01) var ai_serve_windup_min: float = .55
@export_range(.4,1.5,.01) var ai_serve_windup_max: float = .85
var rng := RandomNumberGenerator.new()
var wait_time: float
var replan: float
var due: float
var target: Vector2
var next_lunge: float
var serve_windup: float
var serve_at: float
var feasible: bool
var blocked: float
var recovery := FlightTrace.new()
var dodge := Vector2.ZERO
var intercept := Vector2.INF
var closest: float
var predictions: int
var check := FlightTrace.new()
var solver := ShotResolver.new()
var choices := PackedFloat32Array([0,0,0,0,0,0])

func assist(m: MatchManager,p: SquashPlayer,dt: float) -> void:
	wait_time -= dt
	replan -= dt
	if m.last==p.player_id:
		target = p.t_zone_center
	elif wait_time>0:
		return
	elif replan<=0:
		plan(p)
		replan = .07
	p.controls.move_dir = ((target-p.flat(p.position))*4).limit_length()
var weights := PackedFloat32Array([1,1,1,1,1,1])

func reset() -> void:
	serve_at = rng.randf_range(1.3,2)
	serve_windup = rng.randf_range(ai_serve_windup_min,maxf(ai_serve_windup_min,ai_serve_windup_max))
	wait_time = 0
	replan = 0
	due = 10
	feasible = false

func react() -> void:
	wait_time = reactions[level]
	blocked = 0
	replan = 0
	feasible = false

func plan(p: SquashPlayer) -> void:
	predictions += 1
	var b := p.ball
	var path := b.predict_trajectory(360,1.0/90,true)
	closest = INF
	dodge = Vector2.ZERO
	var legal := b.reached_front
	var bounce := b.bounce_count
	var prev := b.position
	var best := -INF
	var here := p.flat(p.position)
	feasible = false
	target = p.t_zone_center
	due = 10
	var top := p.speed*(.62+.38*minf(1,p.stamina/1.25))
	var acceleration := maxf(p.acceleration,1)
	# Only even samples are considered as targets or checked for clearance.
	var floor_path := PackedVector2Array()
	floor_path.resize(path.size())
	for k: int in path.size()-1:
		var x := path[k]
		var after := path[k+1]
		if x.z<=prev.z and after.z>x.z:
			legal = true
		if SquashBall.sampled_bounce(prev,x,after):
			bounce += 1
		prev = x
		if bounce>=2:
			break
		if k%2==0:
			floor_path[k] = p.flat(x)
		elif k>=27 or closest<INF:
			# Odd samples can only affect the first dodge in the first .3 s.
			continue
		if not legal or x.y<.02 or x.y>2.25:
			continue
		var t := (k+1)/90.0
		# A target can earn at most 0.3 seconds of slack. Once the dodge
		# window has closed, skip clearance if even that cannot win.
		var base := 1.0 if bounce else volley[level]*1.25+.12 if x.y>.25 and x.y<2.1 else -.35
		if k>=27 and best>=-10.0:
			var upper := base + (.3*.6-absf(x.y-.78)*.43-.18*t)
			if upper<=best:
				continue
		var offset := here-p.flat(x)
		var normal := p.flat(after-x).orthogonal().normalized()
		if normal==Vector2.ZERO:
			normal = Vector2.RIGHT
		if t<=.3 and minf(offset.length(),(offset+p.velocity*t).length())<.42 and t<closest:
			closest = t
			dodge = normal if offset.dot(normal)>=0 else -normal
		if k%2:
			continue
		if (-x.x*normal.x if absf(x.x)>.5 else offset.dot(normal))<0:
			normal = -normal
		var clear := -1.0
		var spot := floor_path[k]
		for j: int in 2:
			var candidate := (floor_path[k]+normal*.72).clamp(Vector2(-2.88,.5),Vector2(2.88,9.43))
			var gap := candidate.distance_to(floor_path[k])
			for a: int in range(maxi(0,k-60),k,2):
				if path[a].y<=1.9:
					gap = minf(gap,candidate.distance_to(floor_path[a]))
					# Further samples can only shrink the gap.
					if gap<=clear:
						break
			if gap>clear:
				spot = candidate
				clear = gap
			if clear>.5:
				break
			normal = -normal
		var approach := clampf(p.velocity.dot(here.direction_to(spot))/top,-1,1)
		var acceleration_time := (1-approach)/acceleration
		var slack := t-maxf(.065,here.distance_to(spot)/top+acceleration_time)
		var score := base
		score += minf(.3,slack)*.6-absf(x.y-.78)*.43-.18*t
		if absf(x.x)>3:
			score -= .35
		if x.z>9.35:
			score -= .5
		if slack<0:
			score = slack-10
		if score>best:
			best = score
			target = spot
			due = t
			feasible = slack>=0

# A release only reaches the racket after the swing startup.
func approaching_window(p: SquashPlayer,delta: Vector2) -> bool:
	if due>.12 or delta.length()>1.3+.065*(p.velocity.length()+p.ball.velocity.length()):
		return false
	var future := p.ball.predict_trajectory(1,.065)[0]
	return ShotResolver.in_window(.065,p.flat(future-p.position)-p.velocity*.065,future.y)

func choose(c: PlayerInputChannel,x: Vector3,opponent: SquashPlayer) -> bool:
	var o := opponent.position
	var side := 1 if x.x>=0 else -1
	var deep := int(o.z>6.3)
	var front := int(o.z<4.6)
	var near := int(x.z<3.6)
	weights[0] = 3+1.5*front
	weights[1] = 1.2+2*int(o.x*side>.4)+front
	weights[2] = .7+2.6*deep+1.2*near-.5*int(x.z>6.6)
	weights[3] = .3+2.2*near*front+.6*near
	weights[4] = (1.0 if x.z>6.6 and absf(x.x)>1.7 else .08)+.9*deep
	weights[5] = 1.1 if x.y>.6 and x.z<=6.6 else .15
	for j: int in 6:
		weights[j] = lerpf(1,weights[j],skill[level])
	solver.origin = x
	for pass_id: int in 2:
		for j: int in 6:
			choices[j] = weights[j]
		for attempt: int in 6:
			var k := rng.rand_weighted(choices)
			choices[k] = 0
			c.shot_type = Shot.DROP if k==2 else Shot.LOB if k==3 else Shot.BOAST if k==4 else Shot.DRIVE
			c.aim_dir = Vector2(-side if k==1 or k==3 else side,0)
			c.style = Shot.DRIVE
			match k:
				0: c.plan = Vector4(rng.randf_range(.95,1.5),side*2.8,rng.randf_range(7.7,8.8),30)
				1: c.plan = Vector4(rng.randf_range(1,1.5),-side*2.6,rng.randf_range(7.6,8.6),30)
				2: c.plan = Vector4(.48+margin[level],side*(2.7 if rng.randf()<.7 else -2.5),0,0)
				3: c.plan = Vector4(rng.randf_range(3.2,3.8),-side*2.4,8.5,13)
				4: c.plan = Vector4(0,side,0,25)
				5: c.plan = Vector4(.56+margin[level],side*2.8,0,35)
			var v := solver.planned(c.plan,c.shot_type)
			if v==Vector3.ZERO:
				continue
			# Prefer a clear lane, then accept any shot that misses the chest.
			check.trial(solver.ball,x,v,opponent,.39 if pass_id==0 else 0.0)
			if not check.obstacle:
				return true
	return false

func think(m: MatchManager,p: SquashPlayer,dt: float) -> void:
	var c := p.controls
	var o := m.players[1-p.player_id]
	c.swing_pressed = false
	c.swing_released = false
	c.swing_held = false
	c.extra_effort_triggered = false
	c.lunge_triggered = false
	c.dive_triggered = false
	c.move_dir = Vector2.ZERO
	next_lunge -= dt
	if m.state==MatchManager.State.SERVE_SETUP:
		if p.player_id==m.last:
			# Wait for the receiver before starting the timed preparation.
			c.swing_held = m.toss<0 and (p.serve_phase==SquashPlayer.ServePhase.SERVE_WINDUP or (
				m.elapsed>=serve_at-serve_windup and (o.velocity.length()<1.5 or m.elapsed>5)))
			if c.swing_held and p.serve_progress>=1:
				c.swing_held = false
				var roll := rng.randf()
				c.shot_type = Shot.LOB if roll<.45 else Shot.DROP if roll<.8 else Shot.DRIVE
				c.aim_dir = Vector2(rng.randf_range(-.4,.5),0)
				c.swing_released = true
		return
	wait_time -= dt
	replan -= dt
	due -= dt
	var here := p.flat(p.position)
	if m.live() and m.last!=p.player_id:
		if wait_time>0:
			return
		if replan<=0 and not (feasible and due<=.22 and due>=-.05):
			plan(p)
			replan = .07
		var d := p.flat(p.ball.position)-here
		c.swing_held = p.swing<0 and due<.36
		blocked = blocked+dt if m.referee.touching and target.distance_to(here)>.4 else 0.0
		if blocked>.4 and feasible and Geometry2D.get_closest_point_to_segment(p.flat(o.position),here,target).distance_to(p.flat(o.position))<.65:
			m.request_let(p.player_id)
			return
		var dying := p.ball.bounce_count==1 and p.ball.velocity.y<0 and p.ball.position.y<.32
		var leaving := d.length()>.95 and d.dot(p.flat(p.ball.velocity))>0
		var reachable := (d.length()<=1.18 and p.ball.position.y>=.02 and p.ball.position.y<=2.25) or approaching_window(p,d)
		if m.front and p.swing<0 and p.dive<0 and closest<=.3 and not reachable:
			c.move_dir = dodge
			return
		if m.front and p.swing<0 and p.dive<0 and reachable and (due<=.08 or dying or leaving or closest<=.3):
			solver.pace = p.drive_speed
			solver.ball = p.ball
			var forecast := p.ball.predict_trajectory(1,.06)
			c.swing_released = choose(c,forecast[0],o)
			if not c.swing_released:
				m.request_let(p.player_id)
				return
		if not feasible and next_lunge<=0 and level>0 and p.stamina>=1 and due<.4:
			c.dive_triggered = d.length()>p.dive_min and d.length()<=p.dive_max and p.stamina>=p.dive_cost
			c.lunge_triggered = not c.dive_triggered
			next_lunge = lunges[level]
		c.extra_effort_triggered = not feasible and due>.4 and p.stamina>2 and p.cooldown<=0 and p.effort<=0
	elif m.live():
		recover(p,o)
		return
	else:
		target = p.t_zone_center+Vector2(.6 if p.player_id else -.6,.4)
	var offset := target-here
	var away := here-p.flat(o.position)
	if away.length()<1 and away.dot(offset)<0:
		offset += away.orthogonal().normalized()
	c.move_dir = (offset/.35).limit_length()*(1.0 if m.live() else .5) if offset.length()>=.14 else Vector2.ZERO
	c.shuffle = offset.length()<.5 or not m.live()
	c.sprint_held = not c.shuffle




func repel(diff: Vector2,radius: float,strength: float) -> Vector2:
	if diff.length()>=radius:
		return Vector2.ZERO
	return diff.normalized()*strength*(1-diff.length()/radius)

func recover(p: SquashPlayer,o: SquashPlayer) -> void:
	var here := p.flat(p.position)
	var other := o.flat(o.position)
	if replan<=0:
		replan = .08
		recovery.simulate(p.ball,p.ball._flight.copy(),null,0.0,1.0/90)
		intercept = recovery.intercept(o)
		dodge = Vector2.ZERO
		for i: int in mini(63,recovery.samples.size()-1):
			var x := recovery.samples[i]
			if x.y>1.9 or not recovery.flags[i]:
				continue
			var d := here-p.flat(x)
			if d.length()<.55 or (d+p.velocity*((i+1)/90.0)).length()<.5:
				dodge = p.flat(recovery.samples[i+1]-x).orthogonal().normalized()
				if dodge.dot(d)<0:
					dodge = -dodge
				break
	if dodge!=Vector2.ZERO:
		p.controls.move_dir = dodge
		return
	var dir := p.t_zone_center-here
	var distance := dir.length()
	if absf(here.x)>1:
		dir.x *= 2.4
	dir = dir.normalized() if distance>.15 else Vector2.ZERO
	var push := repel(here-other,1.35,2)
	if push!=Vector2.ZERO:
		var tangent := push.orthogonal().normalized()
		push += tangent*(.9 if tangent.dot(dir)>=0 else -.9)
	if intercept!=Vector2.INF:
		var near := Geometry2D.get_closest_point_to_segment(here,other,intercept)
		if near.distance_to(other)>.05*other.distance_to(intercept):
			push += repel(here-near,.9,2.2)
		push += repel(here-intercept,1.5,2.6)
	p.controls.shuffle = push==Vector2.ZERO and distance<1.6
	p.controls.move_dir = (dir+push).normalized()*(minf(1,distance/.35) if push==Vector2.ZERO else 1.0)

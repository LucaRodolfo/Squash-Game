class_name SquashReferee
extends RefCounted

var turned: bool
var turn_side: int
var shot_turn: bool
var shot_further: bool
var attempts: int
var played_on: bool
var touching: bool
var since: float
var indirect: bool
var trace := FlightTrace.new()
var trial := FlightTrace.new()
var solver := ShotResolver.new()
var rule: String

func launch() -> void:
	shot_turn = turned
	shot_further = attempts>1
	turned = false
	turn_side = 0
	attempts = 0
	played_on = false
	since = 0
	indirect = false

func judge(could: bool,access: int,swing: int,wall: int,no_time: bool,clearing: bool,effort: bool,winning: bool) -> String:
	if access+swing+wall==0:
		return "NO LET  8.6.1"
	if not could:
		return "NO LET  8.6.2"
	if attempts>0:
		if no_time:
			return "LET  8.12.1"
		if wall==2:
			return "LET  8.11.1"
	if played_on:
		return "NO LET  8.6.3"
	if turned:
		if swing==2:
			return "STROKE  8.13.1"
		if no_time:
			return "LET  8.13.2"
		if wall==2:
			return "LET  8.11.1"
	if wall==2:
		return "STROKE  8.11.1"
	if wall==1:
		return "STROKE  8.11.3" if winning else "LET  8.11.3"
	if swing==2:
		return "STROKE  8.9.2"
	if swing==1:
		return "STROKE  8.9.1" if winning else "LET  8.9.1" if clearing else "STROKE  8.6.5"
	if access==1:
		return "NO LET  8.6.4"
	if not effort:
		return "NO LET  8.8.1"
	if winning:
		return "STROKE  8.6.7"
	return "LET  8.6.6" if clearing else "STROKE  8.6.5"

func assess(m: MatchManager,safety: bool,body: bool = false) -> void:
	var b := m.ball
	var i := 1-m.last
	var p := m.players[i]
	var q := m.players[m.last]
	trace.simulate(b,b._flight.copy())
	if not m.front and trace.outcome in ["down","out"]:
		m.fault(trace.outcome.to_upper()+"  8.5")
		return
	var ip := trace.intercept(p)
	var could := ip!=Vector2.INF and trace.front!=Vector3.INF
	var start := p.flat(p.position)
	var goal := ip if could else p.flat(trace.samples[-1]) if trace.samples.size()>0 else start
	var away := p.flat(q.position)-Geometry2D.get_closest_point_to_segment(p.flat(q.position),start,goal)
	var access := 0 if goal.distance_to(start)<=.25 else 2 if away.length()<.65 else 1 if away.length()<.85 else 0
	var gap := p.position.distance_to(q.position)
	var at_ball := m.front and p.flat(b.position).distance_to(start)<=1.55
	var swing := 0 if not at_ball else 2 if gap<.72 else 1 if gap<.95 else 0
	var wall := 0
	solver.origin = b.position
	solver.ball = b
	if at_ball:
		var target := p.controls.target
		var v := solver.make_shot(0,p.controls.aim_dir.x,.2) if target==Vector3.INF else b.aim_at_point(b.position,target,p.drive_speed)
		trial.trial(b,b.position,v,q)
		if trial.obstacle:
			wall = 2 if trial.walls==0 and (target==Vector3.INF or target.z<.1) else 1
	var winning := false
	if could:
		solver.origin = Vector3(ip.x,.5,ip.y)
		for j: int in 3:
			var ax := (.9 if j==0 else .95 if j==1 else -.8)*(1 if ip.x>=0 else -1)
			trial.trial(b,solver.origin,solver.make_shot(2 if j==0 else 0,ax,.2))
			if trial.outcome=="two" and trial.intercept(q,.3)==Vector2.INF:
				winning = true
				break
	var clearing := since<.55 or (q.velocity.length()>.8 and (q.velocity.dot(away.normalized())>.5 or access==0))
	var effort := touching or at_ball or (could and (start.distance_to(ip)<.6 or p.velocity.dot((ip-start).normalized())>1))
	rule = judge(could,access,swing,wall,since<.55,clearing,effort,winning)
	if rule.begins_with("STROKE"):
		m.tally[i].strokes += 1
		m.finish(i,rule)
	elif rule.begins_with("LET") or safety:
		m.finish(-1,rule if rule.begins_with("LET") else "LET  8.4")
	else:
		m.finish(m.last,"BODY  9.2.3" if body else rule)

func track(m: MatchManager,dt: float) -> void:
	since += dt
	var b := m.ball
	var i := 1-m.last
	var p := m.players[i]
	var gap := p.position.distance_to(m.players[m.last].position)
	touching = gap<=.6 or (touching and gap<=.65)
	var d := p.flat(b.position-p.position)
	if m.front and d.y>.12 and absf(d.x)>.12 and d.length()<2.2:
		var side := int(signf(d.x))
		if turn_side!=0 and turn_side!=side:
			turned = true
		turn_side = side
	elif d.y<=0:
		turn_side = 0
	for j: int in 2:
		if j==m.last and not m.front:
			continue
		if not b.hits_chest(m.players[j]):
			continue
		trace.simulate(b,b._flight.copy())
		var winner := -1
		if not m.front:
			if trace.outcome!="two" or shot_turn:
				winner = i
				rule = "9.1.5" if shot_turn else "9.1.1"
			elif shot_further:
				rule = "9.1.4"
			elif not indirect and trace.walls==0:
				winner = m.last
				rule = "9.1.2"
			else:
				rule = "9.1.3"
				if trace.intercept(p,.25)==Vector2.INF:
					winner = m.last
		elif j==i:
			assess(m,false,true)
			b._flight.v *= Vector3(.15,.3,.15)
			return
		elif attempts==0:
			rule = "9.2.1"
			winner = -1 if gap<.9 else i
		else:
			rule = "9.2.2"
			winner = -1 if trace.intercept(p)!=Vector2.INF else m.last
		b._flight.v *= Vector3(.15,.3,.15)
		if winner>=0:
			m.tally[winner].strokes += 1
		m.finish(winner,("LET  " if winner<0 else "BODY  ")+rule)
		return

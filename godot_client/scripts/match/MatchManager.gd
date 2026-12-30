class_name MatchManager
extends Node

enum State { PRE_MATCH, SERVE_SETUP, SERVE_LIVE, RALLY, POINT_OVER, GAME_OVER, MATCH_OVER, PAUSED }
const ServePhase = SquashPlayer.ServePhase
const HUMAN_WINDUP := .55
const STRIKE_TIME := .115
const RECOVERY_TIME := .32
signal serve_phase_changed(phase: ServePhase)
signal score_changed(points: Array[int], games: Array[int])
signal server_changed(server: int, box: int)
signal state_changed(phase: State)
signal rally_callout(message: String)
signal game_ended(winner: int)
signal match_ended(winner: int)

var replica: bool
var remote_input: bool
var referee := SquashReferee.new()
var rules := ScoringRules.new()
var state := State.PRE_MATCH
var previous: State
var players: Array[SquashPlayer]
var ball: SquashBall
var assist: bool
var helper := SquashAIController.new()
var landed: bool
var cpu: Array[SquashAIController] = [null,null]
var tutorial: TutorialDirector
signal course_complete
signal tutorial_windup(player: SquashPlayer, delta: float)
signal tutorial_landing(pos: Vector3)
signal tutorial_fault(reason: String)
var solo: bool
var celebrations: bool = true
var hits: int
var rallies: int
var longest: int
var speed: float
var peak: float
var last: int
var front: bool
var serve: bool
var elapsed: float
var live_time: float
var tally: Array[Dictionary] = []
var lets: int
var game: bool
var server: SquashPlayer
var serve_phase: ServePhase:
	get: return server.serve_phase if server else ServePhase.NONE
var release_queued: bool
var toss: float = -1
var serve_roll: float = -1.0
var locked_serve: BallPhysics
var serve_solver := ShotResolver.new()
var delivery: int
var lift: bool
var zone: float
var marker: float = -1
var stopped: bool
var power: bool
var skips: Array[bool] = [false,false]

func change(s: State) -> void:
	if state==State.SERVE_SETUP and s!=State.SERVE_SETUP and serve_phase!=ServePhase.SERVE_STRIKE:
		# Tutorial feeds leave setup without a serve.
		server.serve_phase = ServePhase.NONE
		ball.held_socket = null
	state = s
	elapsed = 0
	update_recovery_state()
	state_changed.emit(s)

func pause(on: bool) -> void:
	if on:
		previous = state
		state = State.PAUSED
	else:
		state = previous
	update_recovery_state()
	state_changed.emit(state)

func update_recovery_state() -> void:
	for p: SquashPlayer in players:
		p.set_recovery_enabled(live())

func start(b: SquashBall,pair: Array[SquashPlayer],first: int,format: int) -> void:
	helper.level = 2
	helper.reactions.z = .2
	ball = b
	players = pair
	rules.reset(first,format)
	ball.heat = 0.0
	for p: SquashPlayer in players:
		p.reset_stamina()
		p.managed = true
		p.set_physics_process(false)
		p.ball_struck.connect(strike)
		tally.append({"winners":0,"errors":0,"faults":0,"tins":0,"outs":0,"nicks":0,"strokes":0,"dives":0,"near":0.0})
		p.dive_started.connect(func(i: int) -> void: tally[i].dives += 1)
	ball.hit_front_wall.connect(wall)
	ball.hit_side_wall.connect(func(_x: Vector3,_s: int,_v: float) -> void: indirect())
	ball.hit_back_wall.connect(func(_x: Vector3,_v: float) -> void: indirect())
	ball.bounced_floor.connect(floor_hit)
	ball.hit_tin.connect(func(_x: Vector3) -> void: fault("TIN"))
	ball.went_out.connect(func(_x: Vector3,_w: String) -> void: fault("OUT"))
	ball.down_before_front.connect(func(_x: Vector3) -> void: fault("DOWN"))
	ball.double_bounced.connect(double_bounce)
	ball.rolling_nick_triggered.connect(nick)
	setup()

func setup(switching: bool = false) -> void:
	change(State.SERVE_SETUP)
	referee.launch()
	referee.touching = false
	if cpu[rules.server] and rules.choice and not solo and not switching:
		var ai := cpu[rules.server]
		rules.box = 1 if ai.rng.randf()<.5+.4*ai.skill[ai.level] else -1
	last = rules.server
	hits = 0
	landed = false
	front = false
	serve = true
	toss = -1
	release_queued = false
	locked_serve = null
	if not switching or not players[last].controls.swing_held:
		marker = -1
		power = false
		stopped = false
	for p: SquashPlayer in players:
		p.position = Vector3(2.35*rules.box,0,6.29) if p.player_id==last else Vector3(-1.05*rules.box,0,7.75)
		p.state = SquashPlayer.State.IDLE
		p.velocity = Vector2.ZERO
		p.swing = -1
		p.dive = -1
		p.lock = false
		p.lunging = false
		p.effort = 0
		p.bonus = 0
		p.cut = 0
		p.cut_cd = 0
		p.cooldown = 0
		p.lunge_cd = 0
		p.set_recovery_enabled(false)
		p.turn_window = 0
		p.memory = 0
		p.shuffled = false
		p.plant_time = 0
		p.wall_pressure = 0
		p.volley_boost = 0
		p.face = 0
		if switching and p.player_id==last and p.controls.swing_held:
			p.controls.yaw = atan2(-p.position.x,p.position.z)
			p.controls.target = Vector3.INF
		else:
			p.controls.bind(p.controls.channel,p.controls.device_id)
		p.reset_physics_interpolation()
		if cpu[p.player_id]:
			cpu[p.player_id].reset()
	ready_serve()
	server_changed.emit(last,rules.box)
	for i: int in 2:
		if rules.game_ball(i):
			rally_callout.emit("MATCH BALL" if rules.match_ball(i) else "GAME BALL")

func ready_serve() -> void:
	for p: SquashPlayer in players:
		p.serve_phase = ServePhase.NONE
	server = players[rules.server]
	server.serve_box = rules.box
	if ball.authoritative:
		serve_roll = ball.reserve_serve_roll()
	ball.hold_for_serve(server)
	set_serve_phase(ServePhase.SERVE_READY)

func set_serve_phase(phase: ServePhase) -> void:
	server.serve_phase = phase
	server.serve_progress = 0
	serve_phase_changed.emit(phase)

func windup_duration() -> float:
	var ai := cpu[server.player_id]
	return ai.serve_windup if ai else HUMAN_WINDUP

func advance_toss(dt: float) -> void:
	toss = minf(1,toss+dt/ball.serve_toss_duration)
	server.serve_progress = toss
	ball.sample_toss(toss)

func advance_finish(dt: float) -> void:
	if serve_phase==ServePhase.SERVE_STRIKE:
		server.serve_progress = minf(1,server.serve_progress+dt/STRIKE_TIME)
		if server.serve_progress>=1:
			set_serve_phase(ServePhase.SERVE_RECOVERY)
	elif serve_phase==ServePhase.SERVE_RECOVERY:
		server.serve_progress = minf(1,server.serve_progress+dt/RECOVERY_TIME)
		if server.serve_progress>=1:
			set_serve_phase(ServePhase.NONE)

func switch_box() -> void:
	if state==State.SERVE_SETUP and rules.choice and not release_queued:
		rules.box *= -1
		setup(true)

func live() -> bool:
	return state==State.SERVE_LIVE or state==State.RALLY

func strike(i: int,kind: int,v: float,_hand: bool) -> void:
	if replica:
		return
	referee.launch()
	helper.react()
	landed = false
	last = i
	front = false
	hits += 1
	speed = v/.44704
	peak = maxf(peak,speed)
	serve = hits==1
	for p: SquashPlayer in players:
		p.eligible = false
		if cpu[p.player_id]:
			cpu[p.player_id].react()

func indirect() -> void:
	if replica:
		return
	if not front:
		referee.indirect = true
	if serve and not front:
		fault("FAULT")

func wall(x: Vector3,_v: float) -> void:
	if replica:
		return
	if not live() or front or x.y>=4.57 or CourtBounds.is_tin_hit(x):
		return
	if serve and (x.y<=CourtBounds._height(1.83) or absf(x.x)>=CourtBounds._height(3.176)):
		fault("FAULT")
		return
	front = true
	if state==State.SERVE_LIVE:
		change(State.RALLY)

func floor_hit(x: Vector3,n: int,_v: float) -> void:
	if replica:
		return
	if not front:
		fault("DOWN")
	elif serve and not landed and (x.z<=CourtBounds._height(5.49) or x.x*rules.box>=CourtBounds._height(-.025)):
		fault("FAULT")
	elif tutorial and n==1:
		tutorial_landing.emit(x)
	landed = true

func nick(x: Vector3) -> void:
	if replica:
		return
	if not landed:
		floor_hit(x,1,0)
	if live():
		tally[last].nicks += 1
		rally_callout.emit("ROLLING NICK")

func double_bounce(_x: Vector3) -> void:
	if replica:
		return
	if not front:
		fault("DOWN")
	else:
		finish(last,"NOT UP" if referee.attempts>0 else "WINNER")

func fault(reason: String) -> void:
	if replica:
		return
	if not live():
		return
	if reason=="TIN":
		tally[last].tins += 1
	if reason=="OUT":
		tally[last].outs += 1
	tally[last].errors += 1
	if serve:
		tally[last].faults += 1
	finish(1-last,"FAULT  "+reason if serve and reason!="FAULT" else reason)

func request_let(i: int,safety: bool = false) -> void:
	if not live() or solo or i==last or ball.bounce_count>=2:
		return
	referee.assess(self,safety)

func finish(i: int,reason: String) -> void:
	if not live():
		return
	if tutorial and not tutorial.score_rallies:
		tutorial_fault.emit(reason)
		return
	change(State.POINT_OVER)
	rallies += 1
	longest = maxi(longest,hits)
	game = false
	if i<0:
		lets += 1
		rules.choice = false
	elif not solo:
		if reason=="WINNER" or reason=="NOT UP":
			tally[i].winners += 1
		game = rules.award(i)
		score_changed.emit(rules.points,rules.games)
		if game:
			game_ended.emit(i)
	if not solo and i>=0:
		reason += "    /    "+rules.score_call()
		if rules.points[0]==rules.target-1 and rules.points[0]==rules.points[1]:
			reason += "    •    Win by two"
	rally_callout.emit(reason)

func legal_foot(p: SquashPlayer) -> bool:
	for j: int in 2:
		var f := p.flat(p.position)+Vector2.from_angle(p.face)*(.2 if j else -.2)
		var x := f.x*rules.box
		if x>1.68 and x<=3.12 and f.y>5.57 and f.y<7.01:
			return true
	return false

# Solve once on release. Windup and toss may continue for many input frames.
func serve_launch() -> BallPhysics:
	var c := server.controls
	var shot := BallPhysics.new()
	shot.p = server.serve_contact()
	shot.serve_roll = serve_roll
	shot.heat = ball.heat_after_strike(serve_quality())
	serve_solver.ball = ball
	serve_solver.origin = shot.p
	serve_solver.serve_heat = shot.heat
	if c.target.is_finite():
		shot.v = serve_solver.serve_target(c.target,c.shot_type,power,rules.box)
	else:
		shot.v = serve_solver.serve(rules.box,c.shot_type==PlayerInputChannel.Shot.LOB,
			c.shot_type==PlayerInputChannel.Shot.DRIVE,c.aim_dir.x)
	return shot

func serve_quality() -> float:
	return 1.0 if power else .8

func service(p: SquashPlayer,dt: float) -> void:
	var c := p.controls
	if serve_phase!=ServePhase.SERVE_TOSS:
		ball.follow_hand()
		if c.swing_pressed and not release_queued:
			zone = randf_range(.30,.83)
			marker = 0
		if marker>=0 and not stopped and not release_queued:
			marker += dt*1.5
			if c.lunge_triggered:
				stopped = true
				power = pingpong(marker,1)>=zone and pingpong(marker,1)<=zone+.12
		if serve_phase==ServePhase.SERVE_READY and (c.swing_held or c.swing_pressed or c.swing_released):
			set_serve_phase(ServePhase.SERVE_WINDUP)
		if serve_phase!=ServePhase.SERVE_WINDUP:
			return
		if tutorial:
			tutorial_windup.emit(p,dt)
		if c.swing_released and not release_queued:
			# Keep quick taps and their aim while completing the full load.
			release_queued = true
			lift = c.shot_type==PlayerInputChannel.Shot.LOB
			locked_serve = serve_launch()
			p.velocity = Vector2.ZERO
			delivery = c.shot_type
		p.serve_progress = minf(1,p.serve_progress+dt/windup_duration())
		if release_queued and p.serve_progress>=1:
			p.velocity = Vector2.ZERO
			ball.release_serve(locked_serve.p)
			toss = 0
			set_serve_phase(ServePhase.SERVE_TOSS)
		return
	advance_toss(dt)
	if toss<1:
		return
	var origin := locked_serve.p
	var v := locked_serve.v
	var quality := serve_quality()
	var previous_heat := ball.heat
	ball.heat = locked_serve.heat
	ball.launch(origin,v,Vector3.ZERO)
	ball._flight.serve_roll = locked_serve.serve_roll
	set_serve_phase(ServePhase.SERVE_STRIKE)
	change(State.SERVE_LIVE)
	p.swing = .085
	p.struck = true
	if tutorial:
		p.tutorial_strike.emit(last,delivery,quality,p.stamina/p.bars,v.length(),ball.heat-previous_heat,true)
	p.contact_display.emit(quality,origin,v)
	p.ball_struck.emit(last,delivery,v.length(),true)
	if not legal_foot(p):
		fault("FOOT FAULT")

func _physics_process(dt: float) -> void:
	if state in [State.PAUSED,State.PRE_MATCH,State.MATCH_OVER]:
		return
	if tutorial and tutorial.tick(self,dt):
		return
	elapsed += dt
	advance_finish(dt)
	if state==State.POINT_OVER and elapsed>=1.9:
		if rules.finished:
			change(State.MATCH_OVER)
			match_ended.emit(rules.server)
		elif game:
			skips.fill(false)
			change(State.GAME_OVER)
		else:
			setup()
		return
	if state==State.GAME_OVER:
		if elapsed>=120 or ((skips[0] or cpu[0]!=null) and (skips[1] or cpu[1]!=null)):
			rules.next_game()
			ball.heat *= .33
			for p: SquashPlayer in players:
				p.reset_stamina()
			setup()
		return
	if live():
		live_time += dt
		if not solo and ball.active:
			referee.track(self,dt)
		if elapsed>=240:
			finish(-1,"LET")
	for p: SquashPlayer in players:
		var i := p.player_id
		if solo and i==1:
			continue
		var c := p.controls
		if cpu[i]:
			cpu[i].think(self,p,dt)
		else:
			c.serving = state==State.SERVE_SETUP and i==last
			if not (remote_input and i==1):
				c.poll()
				c.steer(p.position,p.face,dt)
			if assist and live() and c.move_dir==Vector2.ZERO and not c.shuffle:
				helper.assist(self,p,dt)
		p.eligible = live() and front and (solo or i!=last)
		if live() and p.on_t():
			tally[i].near += dt
		if state==State.SERVE_SETUP and i==last:
			service(p,dt)
			c.swing_released = false
			c.lunge_triggered = false
			if release_queued:
				continue
		if p.eligible and not solo and c.swing_released and p.position.distance_to(players[last].position)<.72 and p.flat(p.position-ball.position).length()<1.3:
			request_let(i,true)
			p.eligible = false
		if p.eligible and c.swing_released and p.swing<0:
			referee.attempts += 1
			if referee.touching or p.position.distance_to(players[last].position)<.95:
				referee.played_on = true
		p._physics_process(dt)
		if state==State.SERVE_SETUP and i==last:
			p.position.x = rules.box*clampf(p.position.x*rules.box,1.15,2.9)
			p.position.z = clampf(p.position.z,5.09,7.49)
			if p.velocity.length()<=1.4 and not c.shuffle:
				p.face = atan2(rules.box*.5-p.position.x,p.position.z)
	if not solo:
		var delta := players[0].position-players[1].position
		if delta.length()<.6:
			var push := (delta.normalized() if delta.length()>0 else Vector3.RIGHT)*(.6-delta.length())*.5
			for p: SquashPlayer in players:
				# A receiver walking into the box cannot move the strike point.
				if state==State.SERVE_SETUP and release_queued and p==server:
					push = -push
					continue
				var pos := p.clamp_point(p.flat(p.position+push))
				p.position = Vector3(pos.x,0,pos.y)
				push = -push
	if state==State.SERVE_SETUP and toss<0:
		ball.follow_hand()




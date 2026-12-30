class_name RulesTutorial
extends TutorialDirector

const Mark = CourtHighlightOverlay.Mark
enum Cue { TIN, OUT, SIDE, BACK, CLEAN, HIT, BOX, LOW, SHORT, WRONG, SERVE, SWITCH,
	DOWN, TWO, NICK, RETURN, DEUCE, ADVANTAGE, GAME, INTERVAL, PLAY, CLEAR, BODY, LET, STROKE }
const TITLES := ["Boundaries & the tin","Service & box alternation","Live rallies & rolling nicks","Scoring & match play","Body hits & interference"]
const SEQUENCE := [
	[Cue.TIN,Cue.OUT,Cue.SIDE,Cue.BACK,Cue.CLEAN,Cue.HIT,Cue.HIT],
	[Cue.BOX,Cue.LOW,Cue.SHORT,Cue.WRONG,Cue.SERVE,Cue.SWITCH],
	[Cue.DOWN,Cue.TWO,Cue.NICK,Cue.RETURN],
	[Cue.DEUCE,Cue.ADVANTAGE,Cue.GAME,Cue.INTERVAL,Cue.PLAY],
	[Cue.CLEAR,Cue.BODY,Cue.LET,Cue.STROKE]
]
var cue: Cue
var overlay := CourtHighlightOverlay.new()
var prompt: String
var clock: float
var reading: bool
var waiting: bool:
	get: return reading or delay>0
var info_only: bool:
	get: return cue in [Cue.BOX,Cue.SWITCH,Cue.DEUCE,Cue.ADVANTAGE,Cue.GAME,Cue.INTERVAL]
var launched: bool
var volley: bool
var points_played: int:
	get: return game.rules.points[0]+game.rules.points[1]

func begin(m: MatchManager) -> void:
	game = m
	m.add_child(self)
	m.add_child(overlay)
	hooks = {
		m.state_changed: state_changed, m.tutorial_fault: verdict,
		m.tutorial_landing: bounce, m.rally_callout: callout,
		m.players[0].tutorial_strike: contact, m.ball.hit_side_wall: side_wall,
		m.ball.hit_back_wall: back_wall, m.ball.hit_front_wall: front_wall, m.server_changed: server_update
	}
	for event: Signal in hooks:
		event.connect(hooks[event])
	reset_feed()

func stop() -> void:
	if is_instance_valid(overlay):
		overlay.hide()
	super.stop()

func skip() -> void:
	if not finished:
		skipped = skipped or progress<SEQUENCE[index].size()
		next_module()

func next_module() -> void:
	if index+1==SEQUENCE.size():
		stop()
		game.course_complete.emit()
		return
	index += 1
	progress = 0
	reset_feed()

func reset_feed() -> void:
	var m := game
	cue = SEQUENCE[index][progress]
	reading = true
	clock = 0
	delay = 0
	feedback = ""
	passed = false
	launched = false
	volley = false
	stroke = null
	Engine.time_scale = 1
	score_rallies = cue in [Cue.PLAY,Cue.BODY,Cue.LET,Cue.STROKE,Cue.CLEAR]
	m.solo = index!=4 and cue!=Cue.PLAY
	m.players[1].visible = not m.solo
	m.players[0].visible = index==4 or cue in [Cue.HIT,Cue.RETURN,Cue.BOX,Cue.SERVE,Cue.SWITCH,Cue.PLAY]
	m.ball.visible = false
	overlay.highlight([])
	m.rules.reset(0,m.rules.best_of)
	if cue in [Cue.DEUCE,Cue.ADVANTAGE,Cue.GAME]:
		m.rules.points = [10,10]
		if cue!=Cue.DEUCE:
			m.rules.award(0)
		if cue==Cue.GAME:
			m.rules.award(0)
	else:
		if cue==Cue.SWITCH:
			# Show the next setup for a server who wins the example rally.
			m.rules.award(0)
		else:
			m.rules.choice = cue==Cue.PLAY
		m.ball.heat = 0
		m.setup()
		for p: SquashPlayer in m.players:
			p.reset_stamina()
	if cue in [Cue.SERVE,Cue.PLAY]:
		m.ball.visible = true
	elif cue not in [Cue.BOX,Cue.SWITCH]:
		m.change(State.RALLY)
		m.serve = cue in [Cue.LOW,Cue.SHORT,Cue.WRONG]
		m.hits = 1
		m.ball.reset_ball(Vector3(0,1,5))
		if cue in [Cue.HIT,Cue.RETURN]:
			m.players[0].position = Vector3(0,0,CourtBounds.SHORT_Z)
			m.last = 1
			m.front = true
		elif index==4:
			m.players[0].position = Vector3(0,0,6)
			m.players[1].position = Vector3(.78,0,6) if cue==Cue.LET else Vector3(0,0,5.34 if cue==Cue.STROKE else 3.5)
		for p: SquashPlayer in m.players:
			p.reset_physics_interpolation()
	describe()

func advance() -> void:
	if finished or game.state==State.PAUSED or not waiting:
		return
	if reading and info_only:
		accept("")
	if passed:
		if progress==SEQUENCE[index].size():
			next_module()
		else:
			reset_feed()
		return
	if cue==Cue.PLAY and game.state==State.POINT_OVER:
		game.setup()
		feedback = ""
	elif delay>0:
		reset_feed()
	reading = false
	# Discard queued shots and consume the shared Space/A edge before polling.
	var controls := game.players[0].controls
	controls.bind(controls.channel,controls.device_id)
	controls.lunge_held = true
	if cue==Cue.STROKE:
		launch_demo()

func advance_label() -> String:
	if passed or info_only:
		return "Continue"
	if cue==Cue.PLAY and game.state==State.POINT_OVER:
		return "Next rally"
	if delay>0:
		return "Try again"
	if cue in [Cue.HIT,Cue.SERVE,Cue.RETURN,Cue.PLAY,Cue.STROKE]:
		return "Start drill"
	return "Play demo"

func describe() -> void:
	match cue:
		Cue.TIN:
			overlay.highlight([Mark.TIN])
			prompt = "Watch the low drive. The first front hit must clear the tin, including its top edge."
		Cue.OUT:
			overlay.highlight([Mark.FRONT])
			prompt = "On the out line is OUT. Stay below it on every wall."
		Cue.SIDE:
			overlay.highlight([Mark.SIDES])
			prompt = "The side limits slope down toward the back. A high shot has less room there."
		Cue.BACK:
			overlay.highlight([Mark.BACK])
			prompt = "The back limit is only 2.13 m. The ceiling is always out."
		Cue.CLEAN,Cue.HIT:
			overlay.highlight([Mark.WINDOW])
			prompt = "Watch this drive reach the cyan area before it touches the floor."
			if cue==Cue.HIT:
				prompt = "Hit the cyan window   •   %d / 2\nHold %s and release beside the ball."%[progress-5,"%ready"]
		Cue.BOX:
			overlay.highlight([Mark.RIGHT])
			prompt = "Start on the right. Keep at least one foot inside the box at contact."
		Cue.LOW:
			overlay.highlight([Mark.SERVICE])
			prompt = "Serve directly to the front. Clear the top of the service line and stay below out."
		Cue.SHORT:
			overlay.highlight([Mark.BACK_LEFT])
			prompt = "Unless volleyed, the first bounce must be beyond the short line in the opposite quarter."
		Cue.WRONG:
			overlay.highlight([Mark.BACK_LEFT])
			prompt = "Deep enough, but still on the right. From the right box, land to the left of the center line."
		Cue.SERVE:
			overlay.highlight([Mark.RIGHT,Mark.SERVICE,Mark.BACK_LEFT])
			prompt = "Serve right to back left. Hold %ready, aim above the service line and release."
		Cue.SWITCH:
			overlay.highlight([Mark.LEFT,Mark.BACK_RIGHT])
			prompt = "If you win, serve again from the left. Lose and the new server chooses a box."
		Cue.DOWN:
			prompt = "Side and back walls are legal before or after the front on returns. Floor first loses."
		Cue.TWO:
			prompt = "Volley before the bounce or return after one. Watch what happens at two."
		Cue.NICK:
			overlay.highlight([Mark.SEAM])
			prompt = "After the front, a low, angled side or back seam hit can roll flat. Placement and luck matter."
		Cue.RETURN:
			prompt = "Release %ready beside the ball before it bounces, or hit a side wall before the front."
		Cue.DEUCE:
			prompt = "Deuce   /   Point a rally. Either player can score. First to 11 with a two-point lead wins the game."
		Cue.ADVANTAGE:
			prompt = "One point ahead at deuce. Win one more to take the game."
		Cue.GAME:
			prompt = "Game won by two. Win 2 games in best of 3, or 3 in best of 5. Best of 1 takes one."
		Cue.INTERVAL:
			prompt = "Stamina carries across points. Between games it resets to 100% and heat keeps 33% of its final value."
		Cue.PLAY:
			prompt = "Play two points against Easy. Hold %ready and release to serve or return."
		Cue.CLEAR:
			prompt = "Only the chest blocks the ball. A shot past the legs or arms stays live."
		Cue.BODY:
			prompt = "A good direct drive clips the receiver’s chest before the front. Watch who scores."
		Cue.LET:
			prompt = "After the front, the ball hits the striker with the receiver close by and no attempt yet."
		Cue.STROKE:
			prompt = "Your swing is blocked. Press %let to appeal. The referee can award a stroke, let or no let."

func launch_demo() -> void:
	var m := game
	var b := m.ball
	var origin := Vector3(0,1.3,6)
	var goal := Vector3(0,1.45,.02)
	var speed := 13.0
	var rebound := false
	launched = true
	b.visible = true
	match cue:
		Cue.TIN: goal.y = .25
		Cue.OUT: goal.y = CourtBounds.FRONT_OUT+.005
		Cue.SIDE: goal = Vector3(3.18,3.25,7)
		Cue.BACK: goal = Vector3(1,2.35,9.73)
		Cue.HIT,Cue.RETURN:
			var pace := 7.4*tutorial_feed_speed_mult
			b.launch(Vector3(.74,1.24,m.players[0].position.z-pace*.62),Vector3(0,2.15,pace))
			b._flight.front = true
			return
		Cue.LOW,Cue.SHORT,Cue.WRONG:
			origin = Vector3(2.35,1.4,6.29)
			goal = Vector3(.55,1.55 if cue==Cue.LOW else 2.05,.02)
			speed = 10
			if cue==Cue.WRONG:
				goal = Vector3(2,2.3,.02)
				speed = 19
		Cue.DOWN: goal = Vector3(1,.02,2)
		Cue.NICK:
			origin = Vector3(1,.86,3)
			goal = Vector3(3.18,.036,4)
			speed = 10
			rebound = true
		Cue.CLEAR,Cue.BODY:
			var chest := m.players[1].chest_center()
			origin = chest+Vector3.BACK*2.4
			goal = chest
			if cue==Cue.CLEAR:
				origin.y = .22
				goal.y = .56
				speed = 17
		Cue.LET:
			origin = m.players[0].chest_center()-Vector3.BACK*3
			goal = m.players[0].chest_center()
			rebound = true
		Cue.STROKE:
			m.last = 1
			b.launch(Vector3(.64,1,5.9),Vector3(0,0,4))
			b._flight.front = true
			m.front = true
			b.active = false
			return
	var velocity := b._low_arc(goal-origin,speed) if index==4 else b.aim_at_point(origin,goal,speed)
	b.launch(origin,velocity)
	m.front = rebound
	b._flight.front = rebound
	if cue==Cue.NICK:
		# Reserve a successful draw only for this flight. Normal feeds retain live RNG.
		b._flight.serve_roll = 0

func server_update(_id: int, box: int) -> void:
	if cue==Cue.PLAY:
		if box>0:
			overlay.highlight([Mark.RIGHT,Mark.BACK_LEFT])
		else:
			overlay.highlight([Mark.LEFT,Mark.BACK_RIGHT])

func contact(id: int, kind: int, grade: float, ratio: float, speed: float, heat: float, serving: bool) -> void:
	if cue not in [Cue.HIT,Cue.RETURN,Cue.SERVE] or delay>0:
		return
	if stroke:
		miss("Let the shot land first.")
		return
	volley = game.players[0].animation_volley
	stroke = StrokeRecord.new()
	stroke.player = id
	stroke.shot_type = kind
	stroke.quality = grade
	stroke.stamina_ratio = ratio
	stroke.speed = speed
	stroke.heat_delta = heat
	stroke.serving = serving

func front_wall(pos: Vector3, _speed: float) -> void:
	if not game.front or delay>0:
		return
	if stroke:
		stroke.front = pos
		stroke.walls.append(&"front")
	elif cue in [Cue.CLEAN,Cue.CLEAR]:
		accept("IN   /   Clean front wall" if cue==Cue.CLEAN else "PLAY ON   /   Clear of the chest",1.6)

func bounce(pos: Vector3) -> void:
	if delay>0:
		return
	if cue==Cue.TWO:
		feedback = "ONE BOUNCE   /   Still playable"
	if not stroke or not stroke.front.is_finite():
		return
	stroke.landing = pos
	match cue:
		Cue.HIT: accept("IN   /   Clean drive")
		Cue.SERVE: accept("IN   /   Back left",1.4)
		Cue.RETURN:
			if volley or stroke.walls[0]==&"side":
				accept("Legal volley" if volley else "Legal boast")
			else:
				miss("Volley earlier or use the side wall first.")

func verdict(reason: String) -> void:
	if delay>0:
		return
	match cue:
		Cue.TIN,Cue.OUT,Cue.SIDE,Cue.BACK: accept(reason+"   /   Point lost",1.8)
		Cue.DOWN: accept(reason+"   /   Floor before front",2)
		Cue.LOW: accept(reason+"   /   Below service line",2)
		Cue.SHORT: accept(reason+"   /   Short of the quarter",2)
		Cue.WRONG: accept(reason+"   /   Wrong quarter",2)
		Cue.TWO: accept(reason+"   /   Two bounces lose the rally",1.8)
		Cue.SERVE:
			if reason.contains("FOOT"):
				miss("FOOT FAULT   /   Keep one foot in the right box.")
			elif game.rules.box!=1:
				miss("Use the right box.")
			elif not game.front:
				miss(reason+"   /   Aim directly above the service line.")
			else:
				miss(reason+"   /   Land deep in the back left.")
		Cue.HIT,Cue.RETURN:
			if not stroke:
				miss("Release when the ball reaches your side.")
			else:
				miss(reason+"   /   Clear the tin and stay below out.")
		_: miss(reason+"   /   Try again.")

func miss(reason: String) -> void:
	if delay<=0:
		feedback = reason
		Engine.time_scale = 1
		delay = 1.4

func callout(message: String) -> void:
	if delay>0:
		return
	if cue==Cue.NICK and message=="ROLLING NICK":
		accept(message+"   /   No upward bounce",2)
	elif game.state==State.POINT_OVER:
		feedback = message
		if cue==Cue.PLAY:
			if points_played==2:
				accept(message)
			else:
				reading = true
				game.ball.active = false
		elif index==4:
			if (cue==Cue.BODY and not message.begins_with("BODY  9.1.2")) or (cue==Cue.LET and not message.begins_with("LET  9.2.1")) or cue==Cue.CLEAR:
				miss(message)
				return
			var result := "Replay same box" if points_played==0 else "Your point" if game.rules.server==0 else "Easy scores"
			accept(message+"   /   "+result,3)

func tick(m: MatchManager,dt: float) -> bool:
	if finished or m.state==State.PAUSED or reading:
		return true
	# Keep the result until acknowledged. Let the nick finish rolling.
	if delay>0:
		if cue!=Cue.NICK or m.ball._flight.ended:
			m.ball.active = false
		return true
	clock += dt/Engine.time_scale
	if cue==Cue.PLAY:
		if m.state==State.SERVE_SETUP:
			feedback = ("You serve" if m.rules.server==0 else "Easy serves")+("   /   Right box" if m.rules.box>0 else "   /   Left box")
		elif m.live() and not feedback.is_empty():
			overlay.highlight([])
			feedback = ""
		return false
	if cue==Cue.SERVE:
		Engine.time_scale = tutorial_hit_time_scale
		return false
	if not launched:
		if clock>=.5:
			launch_demo()
		return true
	if cue in [Cue.HIT,Cue.RETURN]:
		Engine.time_scale = tutorial_contact_slowmo_scale if approaching() else tutorial_hit_time_scale
		return false
	if cue!=Cue.STROKE:
		Engine.time_scale = .38
		if index==4:
			m.referee.track(m,dt)
		if clock>8 and delay<=0:
			reset_feed()
	return true

extends Node

const Sound = preload("res://scripts/audio/AudioManager.gd")
const State = MatchManager.State
var sound: Sound
var game: MatchManager
var names: Array[String]
var pending_wall := -1.0
var pending_surface: StringName
var scored := false
var hand_out := false
var server := 0
var interval := false
var applause_pending := false
var power := false

class Foot:
	var velocity := Vector2.ZERO
	var stride := 0.0
	var split := 0.0
	var brake := 0.0
	var swing := false
	var slide := false
	var effort := false
	var lunge := false
	var stamina := 5.0

var feet: Array[Foot] = [Foot.new(),Foot.new()]

func attach(manager: MatchManager,audio: Sound,players: Array[String]) -> void:
	game = manager
	sound = audio
	names = players
	manager.add_child(self)
	attach_impacts(game.ball,audio)
	for p: SquashPlayer in game.players:
		p.ball_struck.connect(strike)
		p.dive_started.connect(launch)
		feet[p.player_id].stamina = p.stamina
	game.score_changed.connect(score)
	game.rally_callout.connect(callout)
	game.game_ended.connect(func(_i: int) -> void:
		interval = not game.rules.finished
		applause_pending = interval)
	game.match_ended.connect(func(_i: int) -> void: sound.applause(4.5))
	game.course_complete.connect(func() -> void: sound.applause(3))
	game.state_changed.connect(state_changed)
	game.server_changed.connect(setup)
	game.serve_phase_changed.connect(func(phase: SquashPlayer.ServePhase) -> void:
		if phase==SquashPlayer.ServePhase.SERVE_TOSS:
			sound.cue(&"click",.42))
	setup(game.rules.server,game.rules.box)
	if not game.solo:
		announce()

# Also used by the standalone player test, which has no MatchManager.
func attach_impacts(ball: SquashBall,audio: Sound) -> void:
	sound = audio
	process_physics_priority = 100
	ball.hit_front_wall.connect(func(pos: Vector3,speed: float) -> void: wall(pos,speed,&"front"))
	ball.hit_back_wall.connect(func(pos: Vector3,speed: float) -> void: wall(pos,speed,&"back"))
	ball.hit_side_wall.connect(func(pos: Vector3,_side: int,speed: float) -> void: wall(pos,speed,&"side"))
	ball.bounced_floor.connect(func(_pos: Vector3,_count: int,speed: float) -> void:
		if speed>0:
			sound.floor_hit(speed))
	ball.hit_tin.connect(tin)
	ball.rolling_nick_triggered.connect(nick)
	ball.went_out.connect(func(_pos: Vector3,surface: String) -> void:
		if surface=="ceiling":
			sound.wall(absf(ball.velocity.y),&"ceiling"))

func announce() -> void:
	sound.say("%s to serve, %s to receive. Best of %d games. Love-all"%[names[server],names[1-server],game.rules.best_of])

func setup(i: int,_box: int) -> void:
	server = i
	power = false
	for foot: Foot in feet:
		foot.velocity = Vector2.ZERO
		foot.split = 0
		foot.brake = 0
		foot.swing = false
	if interval:
		interval = false
		sound.say(game.rules.games_call(names)+". "+names[i]+" to serve. Love-all")

func state_changed(state: State) -> void:
	if state==State.PAUSED:
		sound.hush()
	elif state==State.GAME_OVER and applause_pending:
		applause_pending = false
		sound.applause(2.5)

func score(_points: Array[int],_games: Array[int]) -> void:
	scored = true
	hand_out = server!=game.rules.server
	server = game.rules.server

func callout(message: String) -> void:
	if game.state!=State.POINT_OVER:
		return
	var reason := message.get_slice("    /",0).get_slice("  ",0)
	# Rule 9.2.3 may forward an interference ruling without the BODY prefix.
	var contact := reason=="BODY" or message.contains("  9.")
	if game.front and game.ball.position.y<1.8 and (reason=="LET" or reason=="STROKE"):
		var receiver := game.players[1-game.last]
		contact = contact or receiver.flat(game.ball.position-receiver.position).length()<.28
	if contact:
		sound.cue(&"body")
		sound.cue(&"body_air")
	if game.solo:
		return
	var r := game.rules
	var words := ""
	match reason:
		"LET": words = "Let. " if contact or message.contains("8.4") or message.begins_with("LET    /") else "Yes, let. "
		"STROKE": words = "Stroke to "+names[server]+". "
		"BODY":
			if message.contains("9.1.1"):
				words = "Down. "
			elif message.contains("9.1.2") or message.contains("9.1.3") or message.contains("9.2.1"):
				words = "Stroke to "+names[server]+". "
		"WINNER": pass
		"TIN": words = "Down. "
		"FOOT FAULT": words = "Fault. "
		_: words = reason.capitalize()+". "
	if scored and hand_out and not game.game:
		words += "Hand out. "
	words += r.score_call()
	if game.game:
		if r.finished:
			words += ", match to %s, %d %s to %s"%[names[server],r.games[server],"game" if r.games[server]==1 else "games",r.number(r.games[1-server])]
		else:
			words += ", game to "+names[server]+". "+r.games_call(names)
	elif scored:
		if r.points[0]==10 and r.points[1]==10:
			words += ". A player must win by 2 points"
		elif r.game_ball(server):
			words += ". Match ball" if r.match_ball(server) else ". Game ball"
	scored = false
	sound.say(words)

# A wall event precedes its tin/nick classification in the same physics step.
func wall(_pos: Vector3,speed: float,surface: StringName) -> void:
	flush_wall()
	pending_wall = speed
	pending_surface = surface

func flush_wall() -> void:
	if pending_wall>=0:
		sound.wall(pending_wall,pending_surface)
		pending_wall = -1

func tin(_pos: Vector3) -> void:
	pending_wall = -1
	sound.tin()

func nick(_pos: Vector3) -> void:
	pending_wall = -1
	sound.nick()

func strike(i: int,_shot: int,speed: float,_forehand: bool) -> void:
	feet[1-i].split = .26
	if game.players[i].dive>=0:
		sound.cue(&"save")
		sound.cue(&"save_air")
	else:
		if game.serve:
			sound.cue(&"swish")
			feet[i].swing = true
		sound.hit(speed)

func launch(i: int) -> void:
	sound.cue(&"launch",minf(1,.55+game.players[i].velocity.length()/14))
	sound.cue(&"launch_air")

func _physics_process(dt: float) -> void:
	flush_wall()
	if game==null:
		return
	if game.power and not power:
		sound.click()
	power = game.power
	for i: int in (1 if game.solo else 2):
		movement(game.players[i],feet[i],dt)

# Some movement events only exist as state transitions in the native player.
func movement(p: SquashPlayer,f: Foot,dt: float) -> void:
	var i := p.player_id
	var speed := p.velocity.length()
	var gain := minf(1,.55+speed/14)
	var slide := p.dive>=p.land
	if slide and not f.slide:
		sound.cue(&"slide_air",gain)
		sound.cue(&"slide")
	if p.swing>=0 and not f.swing:
		sound.cue(&"swish")
	if p.effort>0 and not f.effort:
		sound.squeak(i)
		sound.cue(&"effort",gain)
	if p.lunge_cd>0 and not f.lunge and p.dive<0:
		sound.squeak(i)
	var c := p.controls
	var tired := c.extra_effort_triggered and p.cooldown<=0 and c.move_dir.length()>p.input_threshold and f.stamina<p.effort_cost
	if game.ball.active and game.ball.bounce_count<2:
		tired = tired or (c.lunge_triggered and p.lunge_cd<=0 and f.stamina<p.lunge_cost)
		if c.dive_triggered and f.stamina<p.dive_cost:
			var offset := p.flat(game.ball.position-p.position)
			var direction := c.move_dir if c.move_dir.length()>p.input_threshold else f.velocity
			tired = tired or (offset.length()>p.dive_min and offset.length()<=p.dive_max and direction.normalized().dot(offset.normalized())>=p.dive_dot)
	if tired and p.dive<0 and not p.lunging:
		sound.cue(&"exhausted")
	f.stamina = p.stamina
	f.slide = slide
	f.effort = p.effort>0
	f.lunge = p.lunge_cd>0
	f.swing = p.swing>=0
	f.brake = maxf(0,f.brake-dt)
	var old := f.velocity.length()
	var braking := old>=2.25 and f.velocity.dot(p.velocity-f.velocity)<=-32*old*dt
	f.velocity = p.velocity
	if not p.lunging and p.bonus<=1 and f.brake==0 and (braking or p.cut>p.cut_duration-dt):
		f.brake = .24
		sound.squeak(i)
	var landing := f.split>.26*.52 and f.split-dt<=.26*.52
	f.split = maxf(0,f.split-dt)
	if p.lunging:
		return
	var shuffle := p.shuffled
	var plant := 0.0 if shuffle else .23
	var rate := minf(3.6,speed/.8) if shuffle else minf(2.32,speed/(1.48+1.17*clampf((speed-1.4)/3,0,1)))
	var reverse := not shuffle and p.velocity.dot(Vector2(sin(p.face),-cos(p.face)))<-.3*speed
	var before := fposmod(f.stride-plant,1)<.5
	f.stride = fposmod(f.stride+dt*(-rate if reverse else rate),1)
	if not game.live() or f.brake>0 or Engine.time_scale>4:
		return
	if landing and speed<1.7:
		sound.squeak(i,.52)
	elif before!=(fposmod(f.stride-plant,1)<.5) and speed>1.15 and sound.rng.randf()<(.56 if shuffle else .33):
		sound.squeak(i,minf(.77,.32+.09*speed))

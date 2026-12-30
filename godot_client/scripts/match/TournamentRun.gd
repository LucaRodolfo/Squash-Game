extends Node
## One accelerated court at a time. Matches keep the native fixed step and referee.
const DRAW := [16,15,8,9,4,12,3,13,5,10,1,14,2,7,6,11]
const HUMAN := TournamentBracket.HUMAN
signal changed
var bracket := TournamentBracket.new()
var registry := CPURosterRegistry.new()
var stage := 0
var court: MatchManager
var fixture := -1
var playing := false

func _ready() -> void:
	if not registry.pin_tournament() or not bracket.initialize(registry.get_all_cpus()):
		set_process(false)
		return
	for i: int in 8:
		var game: Dictionary = bracket.rounds[0][i]
		game.a = bracket.entrants[DRAW[i*2]]
		game.b = bracket.entrants[DRAW[i*2+1]]

func human_game() -> Dictionary:
	for game: Dictionary in bracket.rounds[stage]:
		if game.winner=="" and game.a==HUMAN:
			return game
	return {}

func submit(winner: int, score: Vector2i) -> void:
	var game := human_game()
	if not playing or game.is_empty():
		return
	playing = false
	game.score = score
	bracket.record_result(stage,bracket.rounds[stage].find(game),game.a if winner==0 else game.b)
	changed.emit()

func _start(game: Dictionary) -> void:
	court = MatchManager.new()
	court.process_mode = Node.PROCESS_MODE_DISABLED
	add_child(court)
	var ball := SquashBall.new()
	court.add_child(ball)
	var pair: Array[SquashPlayer] = []
	for i: int in 2:
		var p := SquashPlayer.new()
		p.player_id = i
		p.ball = ball
		var profile := registry.get_cpu_by_id(game.a if i==0 else game.b)
		court.cpu[i] = registry.spawn(profile,p,randi())
		MLPolicyController.bind_channel(court,p)
		court.add_child(p)
		p.set_process_input(false)
		pair.append(p)
	court.start(ball,pair,randi_range(0,1),1)
	game.score = Vector2i.ZERO
	changed.emit()

func _process(_dt: float) -> void:
	if bracket.champion!="" or get_tree().paused:
		return
	var matches := bracket.rounds[stage]
	if not court:
		for i: int in matches.size():
			var pending: Dictionary = matches[i]
			if pending.winner=="" and pending.a!=HUMAN:
				fixture = i
				_start(pending)
				return
		if human_game().is_empty() and stage<3:
			stage += 1
			changed.emit()
		return
	var game: Dictionary = matches[fixture]
	var until := Time.get_ticks_usec() + (2500 if playing else 12000)
	while Time.get_ticks_usec()<until:
		court.ball._physics_process(SquashBall.DT)
		court._physics_process(SquashBall.DT)
		var score := Vector2i(court.rules.points[0],court.rules.points[1])
		if score!=game.score:
			game.score = score
			if court.rules.finished:
				bracket.record_result(stage,fixture,game.a if score.x>score.y else game.b)
				court.free()
				court = null
				fixture = -1
			changed.emit()
			return

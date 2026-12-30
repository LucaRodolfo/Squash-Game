extends SceneTree

func _initialize() -> void:
	if OS.get_environment("REPORT")!="1":
		quit(0)
	else:
		run.call_deferred()

func run() -> void:
	for levels: Vector2i in [Vector2i(0,0),Vector2i(1,1),Vector2i(2,2),Vector2i(0,2),Vector2i(1,2)]:
		var rallies := 0
		var longest := 0
		var steps := 0
		var wins := Vector2i.ZERO
		var totals := {"shots":0}
		var reasons: Dictionary[String,int] = {}
		for trial: int in range(1,4):
			seed(101*trial)
			var m := MatchManager.new()
			var ball := SquashBall.new()
			m.add_child(ball)
			var players: Array[SquashPlayer] = []
			for i: int in 2:
				var p := SquashPlayer.new()
				var ai := SquashAIController.new()
				ai.level = levels[i]
				ai.rng.seed = 101*trial+i
				m.cpu[i] = ai
				p.speed = ai.speeds[ai.level]
				p.sigma = ai.errors[ai.level]
				p.ball = ball
				p.player_id = i
				players.append(p)
				m.add_child(p)
				p.ball_struck.connect(func(_id: int,_shot: int,_speed: float,_right: bool) -> void: totals.shots += 1)
			root.add_child(m)
			m.rally_callout.connect(func(s: String) -> void:
				if m.state==MatchManager.State.POINT_OVER:
					var key := s.get_slice("    /    ",0)
					reasons[key] = reasons.get(key,0)+1
			)
			m.start(ball,players,randi_range(0,1),3)
			for step: int in 600000:
				steps += 1
				ball._physics_process(1.0/240)
				m._physics_process(1.0/240)
				if m.state==MatchManager.State.MATCH_OVER:
					break
			if not m.rules.finished:
				printerr("Unfinished match ",levels,trial)
				m.free()
				quit(1)
				return
			wins[m.rules.server] += 1
			rallies += m.rallies
			longest = maxi(longest,m.longest)
			m.free()
		print("Tiers %s wins %s rallies %d shots/rally %.1f longest %d min/match %.1f endings %s"%[levels,wins,rallies,float(totals.shots)/rallies,longest,steps/43200.0,reasons])
	quit(0)

extends SceneTree
## Full CPU games, with controlled human results for both tournament paths.
const App = preload("res://scripts/Main.gd")
var failed := false
var seen := {}
var started := 0
var changes := 0

func _initialize() -> void:
	run.call_deferred()

func check(ok: bool, label: String) -> void:
	if not ok:
		failed = true
		printerr("FAIL ",label)

func verify_player(m: MatchManager, seat: int, profile: CPUProfile) -> void:
	var bot := m.cpu[seat] as MLPolicyController
	var actor := m.players[seat]
	check(bot!=null and bot.version==2 and bot._matrices.size()==3 and not bot.external,profile.name+" weights")
	if not bot:
		return
	var cfg: Dictionary = profile.training_config.inference_config
	check(bot.level==2 and bot.cadence==cfg.reaction_ticks and is_equal_approx(bot.temperature,cfg.temperature),profile.name+" inference")
	check(actor.get_meta("cpu_id")==profile.id and actor.controls is MLPolicyController.MatchInput,profile.name+" channel")
	var rank := profile.seed
	var legs := CPUProfile.slider(profile.stat_endurance_speed)
	var power := CPUProfile.slider(profile.stat_accuracy_strength)
	var capacity := 1.30 if rank<=4 else 1.20 if rank<=7 else 1.10 if rank<=10 else 1.0
	var regen := 1.10 if rank<=4 else 1.05 if rank<=7 else 1.0
	check(bot.tactics!=null and bot.tactics.rank==rank,"tactics enabled")
	check(is_equal_approx(actor.speed,6.4 if rank<=2 else 4+2.4*legs),profile.name+" legs")
	check(is_equal_approx(actor.bars,7.0 if rank<=2 else (7-4*legs)*capacity),profile.name+" tank")
	check(is_equal_approx(actor.t_regen_rate,.5*regen),profile.name+" regen")
	check(is_equal_approx(actor.drive_speed,38.0 if rank==1 else 34.25 if rank==2 else 23+15*power),profile.name+" power")
	check(is_equal_approx(actor.sigma,.036*pow(.25 if rank==1 else 0.0 if rank==2 else power,1.3)),profile.name+" accuracy")
	var obs := bot.observe(m,seat)
	check(obs.size()==80 and is_equal_approx(obs[41],(actor.speed-5.2)/1.2),"observed speed")
	seen[profile.id] = true

func play_human(app: App, win: bool) -> void:
	var tour := app.tournament
	var game := tour.human_game()
	var profile := tour.registry.get_cpu_by_id(game.b)
	var screen := app.panel as App.DrawScreen
	check(screen.launch.visible and screen.identity(game.b).contains(profile.name.to_upper()),"bracket identity")
	screen.launch.pressed.emit()
	var m := app.manager
	var human := m.players[0]
	check(is_equal_approx(human.bars,7-4*app.settings.values.legs) and is_equal_approx(human.speed,4+2.4*app.settings.values.legs) and is_equal_approx(human.t_regen_rate,.5),"unchanged human stats")
	check(app.names[1]==profile.name and m.rules.best_of==1 and tour.playing,"human fixture")
	verify_player(m,1,profile)
	# Feed the referee a 10-all game, then two points for the desired side.
	for i: int in 20:
		m.rules.award(i%2)
	var winner := 0 if win else 1
	m.rules.award(winner)
	check(not m.rules.finished,"win by two")
	m.change(MatchManager.State.RALLY)
	m.finish(winner,"WINNER")
	m._physics_process(2.0)
	check(paused and not tour.playing and app.panel.name=="PostMatchScreen","results")
	app.back()
	check(app.panel is App.DrawScreen and not paused and not app.manager,"return to draw")
	check(game.score==(Vector2i(12,10) if win else Vector2i(10,12)),"record player score")

func run() -> void:
	seed(40217)
	var win := OS.get_cmdline_user_args().has("--human-wins")
	var app := (load("res://scenes/Main.tscn") as PackedScene).instantiate() as App
	root.add_child(app)
	app.settings.values.courtIntro = false
	app.settings.values.replay = false
	app.settings.values.celebrations = false
	app.menu()
	for item: Control in app.panel.items:
		if item is Button and item.text=="TOURNAMENT":
			item.pressed.emit()
			break
	var tour := app.tournament
	if not tour:
		quit(1)
		return
	tour.set_process(false)
	tour.changed.connect(func() -> void: changes += 1)
	var field := tour.registry.get_cpus_by_seed()
	check(field.size()==15 and tour.human_game().b==field[14].id,"seed 15 opener")
	var ids := {}
	for game: Dictionary in tour.bracket.rounds[0]:
		ids[game.a] = true
		ids[game.b] = true
	check(ids.size()==16 and ids.has("human"),"distinct bracket")
	var deadline := Time.get_ticks_msec()+180000
	var played := 0
	while tour.bracket.champion=="" and not failed and Time.get_ticks_msec()<deadline:
		if not tour.human_game().is_empty():
			play_human(app,win)
			played += 1
			continue
		var starting := not tour.court
		tour._process(0)
		if starting and tour.court:
			started += 1
			var live: Dictionary = tour.bracket.rounds[tour.stage][tour.fixture]
			check(live.score==Vector2i.ZERO and tour.court.rules.best_of==1,"CPU match start")
			verify_player(tour.court,0,tour.registry.get_cpu_by_id(live.a))
			verify_player(tour.court,1,tour.registry.get_cpu_by_id(live.b))
	check(tour.bracket.champion!="" and (tour.bracket.champion=="human")==win,"champion")
	check(started==(11 if win else 14) and played==(4 if win else 1),"all fixtures played")
	check(seen.size()==15 and not (app.panel as App.DrawScreen).launch.visible,"all models and final state")
	var points := 0
	for r: int in 4:
		var matches := tour.bracket.rounds[r]
		for i: int in matches.size():
			var game: Dictionary = matches[i]
			var score: Vector2i = game.get("score",Vector2i.ZERO)
			print(game.a," ",score," ",game.b," -> ",game.winner)
			check(maxi(score.x,score.y)>=11 and absi(score.x-score.y)>=2 and game.winner==(game.a if score.x>score.y else game.b),"score")
			if game.a!="human":
				points += score.x+score.y
			if r<3:
				var next: Dictionary = tour.bracket.rounds[r+1][i>>1]
				check(game.winner==(next.a if i%2==0 else next.b),"advance")
	check(changes==points+started+played+3,"live score updates")
	print("TOURNAMENT ",tour.bracket.champion," models=",seen.size()," CPU matches=",started," CPU points=",points," failures=",failed)
	app.menu()
	check(app.tournament==null and app.roster_cpu_id=="","leave tournament")
	app.cleanup()
	app.process_mode = Node.PROCESS_MODE_DISABLED
	app.soundtrack.stop()
	app.soundtrack.stream = null
	app.sound.set_process(false)
	for voice: Node in app.sound.get_children():
		if voice is AudioStreamPlayer:
			voice.stop()
			voice.stream = null
	app.sound.fx = null
	app.sound.ui = null
	await create_timer(.45,true,false,true).timeout
	app.free()
	OS.delay_msec(150)
	quit(int(failed))

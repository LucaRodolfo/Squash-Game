extends SceneTree
# Menu and roster data only. Never launch a match or load a policy.
const App = preload("res://scripts/Main.gd")
const Lobby = preload("res://scripts/ui/MatchLobby.gd")
var failures := 0

func _initialize() -> void:
	run.call_deferred()

func check(ok: bool, label: String) -> void:
	if not ok:
		failures += 1
		printerr("FAIL ",label)

func run() -> void:
	var app := (load("res://scenes/Main.tscn") as PackedScene).instantiate() as App
	root.add_child(app)
	await process_frame
	for item: Control in app.panel.items:
		if item is Button and item.text=="RANKED":
			item.pressed.emit()
			break
	await process_frame
	check(app.panel is Lobby,"ranked lobby opened")
	var setup := app.panel as Lobby
	if setup:
		check(setup.rank_button.text.contains("#1 "),"first seed")
		setup.cycle_rank(-1)
		check(setup.rank_button.text.contains("#15 "),"wrap to 15")
		setup.cycle_rank(1)
		check(setup.rank_index==0,"wrap to 1")
		setup.leave.emit()
		await process_frame
		check(app.panel.home and not app.ranked_match,"back to menu")
	var registry := CPURosterRegistry.new()
	var data: Array = JSON.parse_string(FileAccess.get_file_as_string(CPURosterRegistry.PATH))
	var by_seed := {}
	for row: Dictionary in data:
		by_seed[int(row.seed)] = row
	var promoted: Dictionary = by_seed[14]
	var champion: Dictionary = by_seed[1]
	promoted.seed = 1
	promoted.tier = "FINAL BOSS"
	champion.seed = 14
	champion.tier = "Club Contender"
	check(registry.load_entries(data),"seed change preserves individual training and builds")
	var bracket := TournamentBracket.new()
	check(bracket.initialize(registry.get_all_cpus()),"draw")
	check(bracket.entrants[1]==promoted.id and bracket.entrants[14]==champion.id,"draw follows results")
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
	# Give the dummy audio driver time to finish releasing menu voices.
	await create_timer(.4,true,false,true).timeout
	print("Menu and seed checks complete. Failures ",failures)
	quit(1 if failures else 0)

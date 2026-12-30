extends SceneTree

# Also runs externally against an isolated --main-pack, including the Steam
# pack which deliberately omits this script and the developer scenes.
const App = preload("res://scripts/Main.gd")
const Music = preload("res://scripts/audio/MusicManager.gd")
var failed: bool

func check(ok: bool, message: String) -> void:
	if not ok:
		push_error(message)
		failed = true

func _initialize() -> void:
	run.call_deferred()

func check_resources(folder: String) -> void:
	# Enumerate logical names, including imported/remapped resources.
	for entry: String in ResourceLoader.list_directory(folder):
		var path: String = folder.path_join(entry)
		if entry.ends_with("/"):
			check_resources(path)
		elif entry.get_extension() in ["gdshader", "tscn", "tres", "res", "glb", "svg", "webp"]:
			check(ResourceLoader.load(path) != null, path)

func run() -> void:
	var steam_pack: bool = OS.has_feature("bageled_steam")
	var app_id: int = SteamBootstrap.launch_app_id()
	var helper: bool = FileAccess.file_exists(OS.get_executable_path().get_base_dir().path_join("steam_appid.txt"))
	check((app_id == 480) == (not steam_pack or helper), "Spacewar packaging")
	check(Engine.has_singleton("Steam") and ClassDB.class_exists("SteamMultiplayerPeer"), "Native Steam extension")
	for method: String in ["steamInitEx", "isSteamRunning", "run_callbacks", "initRelayNetworkAccess",
			"createLobby", "setLobbyData", "requestLobbyList", "addRequestLobbyListStringFilter",
			"addRequestLobbyListDistanceFilter", "joinLobby", "getLobbyOwner", "getLobbyMemberByIndex",
			"activateGameOverlayInviteDialog", "leaveLobby", "steamShutdown"]:
		check(ClassDB.class_has_method("Steam", method), method)
	for callback: String in ["join_requested", "lobby_created", "lobby_match_list", "lobby_joined", "lobby_kicked"]:
		check(ClassDB.class_has_signal("Steam", callback), callback)
	check(not NetworkManager.instance.steam.available and NetworkManager.instance.make_transport() is ENetTransport, "Headless fallback")
	if steam_pack or OS.has_feature("bageled_dev"):
		# With --main-pack the editor can also see loose files beside the pack.
		if not helper:
			check(not FileAccess.file_exists("res://steam_appid.txt"), "Local AppID in PCK")
		check(not FileAccess.file_exists("res://export_presets.cfg"), "Export settings in PCK")
		check(ResourceLoader.exists("res://scenes/Stage1LookDev.tscn") != steam_pack, "Developer scene filter")
		check(ResourceLoader.exists("res://scripts/tests/test_stage4_match.gd") != steam_pack, "Test script filter")
	var roster := CPURosterRegistry.new()
	check(roster.pin_tournament() and roster.get_all_cpus().size()==15,"Tournament roster and 15 playable policies")
	var history: Array = JSON.parse_string(FileAccess.get_file_as_string("res://assets/devlog.json"))
	check(history[0].title.begins_with("Version %s — " % ProjectSettings.get_setting("application/config/version")),"Dev Log matches build version")
	for folder: String in ["shaders", "resources", "scenes", "assets/ui"]:
		check_resources("res://" + folder)
	for court: String in App.World.COURTS:
		check(load("res://assets/courts/court_%s.glb" % court) is PackedScene, court)
	for track: String in Music.TRACKS.values():
		check(ResourceLoader.exists("res://assets/audio/music/" + track), track)
	for path: String in ["res://assets/ui/menu_portraits.json", "res://assets/devlog.json", "res://assets/lessons.json"]:
		check(JSON.parse_string(FileAccess.get_file_as_string(path)) != null, path)
	var app: App = preload("res://scenes/Main.tscn").instantiate() as App
	var cfg: SettingsManager = app.settings
	cfg.path = "user://export_%d_%d.cfg" % [OS.get_process_id(), Time.get_ticks_usec()]
	var defaults: Dictionary = cfg.values.duplicate()
	check(not FileAccess.file_exists(cfg.path), "Fresh profile")
	root.add_child(app)
	check(cfg.values == defaults and app.playable_courts.size() == 4, "First launch and four courts")
	app.title()
	var deadline: int = Time.get_ticks_msec() + 15000
	while not app.waiting.is_empty() and Time.get_ticks_msec() < deadline:
		await process_frame
	check(app.loaded.size() == 3, "Threaded loading of both rigs and selected court")
	app.menu()
	app.log_screen()
	check(cfg.save() == OK, "Writable user preferences")
	DirAccess.remove_absolute(ProjectSettings.globalize_path(cfg.path))
	cfg.path = "res://blocked.cfg"
	check(cfg.save() == ERR_INVALID_PARAMETER, "Read-only project")
	cfg.path = "user://../blocked.cfg"
	check(cfg.save() == ERR_INVALID_PARAMETER, "Preferences stay inside user data")
	# Let the dummy mixer release any active voices before quitting.
	app.set_process(false)
	app.soundtrack.stop()
	app.soundtrack.stream = null
	app.sound.set_process(false)
	for voice: Node in app.sound.get_children():
		if voice is AudioStreamPlayer:
			voice.stop()
			voice.stream = null
	app.sound.fx = null
	app.sound.ui = null
	await create_timer(.5).timeout
	app.free()
	await create_timer(.35).timeout
	print("Stage 6C export ", "FAILED" if failed else "PASSED", " Steam preset=", steam_pack, " AppID override=", app_id)
	quit(int(failed))

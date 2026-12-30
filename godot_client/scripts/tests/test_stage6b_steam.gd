extends SceneTree

var failed: bool

func _initialize() -> void:
	run.call_deferred()

func check(ok: bool, description: String) -> void:
	if not ok:
		failed = true
		printerr("FAIL ", description)

func run() -> void:
	var bootstrap := SteamBootstrap.new()
	var steam_transport := SteamTransport.new()
	var achievements := SteamAchievements.new()
	var adapter: RefCounted = preload("res://scripts/net/OnlineUIAdapter.gd").new()
	root.add_child(bootstrap)
	root.add_child(achievements)
	check(not bootstrap.available and not bootstrap.production_app_id_active, "Headless Steam bypass")
	check(steam_transport.peer == null and steam_transport.join_room("ABC123") != OK, "Unavailable Steam is safe")
	check(adapter != null, "Adapter instantiation")
	check(Engine.has_singleton("Steam") and ClassDB.class_exists("SteamMultiplayerPeer"), "GodotSteam extension loaded")
	check(ClassDB.class_has_method("Steam", "getAppID"), "Active AppID API")
	for method: String in ["create_host", "create_client", "get_steam_id_for_peer_id"]:
		check(ClassDB.class_has_method("SteamMultiplayerPeer", method), "Peer API " + method)
	var net: NetworkManager = root.get_node("NetService") as NetworkManager
	check(not net.steam.available and net.make_transport() is ENetTransport, "Default ENet fallback")
	net.host_room({}, 28752)
	check(net.transport is ENetTransport and net.state == NetworkManager.State.HOSTING, "ENet host")
	net.leave_room()
	check(net.state == NetworkManager.State.OFFLINE and net.transport == null, "Reset")
	bootstrap.queue_free()
	achievements.queue_free()
	await process_frame
	for script: String in ["test_stage6a_netcode.gd", "test_stage4_match.gd"]:
		var output: Array = []
		var exit_code: int = OS.execute(OS.get_executable_path(), ["--headless", "--quit", "--quit-after", "0", "--path", ProjectSettings.globalize_path("res://"), "--script", "res://scripts/tests/" + script], output, true)
		var log_text: String = "".join(output)
		print(log_text)
		check(exit_code == 0 and not log_text.contains("ERROR") and not log_text.contains("WARNING"), script)
	print("Stage 6B Steam fallback ", "FAILED" if failed else "PASSED")
	quit(1 if failed else 0)

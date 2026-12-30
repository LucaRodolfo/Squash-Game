class_name SteamBootstrap
extends Node

signal invite_requested(lobby_id: int)
signal shutting_down

# Zero lets Steam identify a Store launch. Only opt into 480 for local tests.
const APP_ID_SETTING: String = "steam/initialization/app_data/app_id"
const DEV_APP_ID: int = 480
var api: Object
var available: bool
var production_app_id_active: bool
var embedded_callbacks: bool
var pending_invite: int

static func launch_app_id() -> int:
	if OS.has_feature("bageled_dev") or (OS.has_feature("editor") and not OS.has_feature("bageled_steam")):
		return DEV_APP_ID
	var helper: String = OS.get_executable_path().get_base_dir().path_join("steam_appid.txt")
	if FileAccess.file_exists(helper) and FileAccess.get_file_as_string(helper).strip_edges() == str(DEV_APP_ID):
		return DEV_APP_ID
	return int(ProjectSettings.get_setting(APP_ID_SETTING, 0))

func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	if DisplayServer.get_name() == "headless" or not Engine.has_singleton("Steam") or not ClassDB.class_exists("SteamMultiplayerPeer"):
		return
	api = Engine.get_singleton("Steam")
	if not bool(api.isSteamRunning()):
		return
	var app_id: int = launch_app_id()
	embedded_callbacks = bool(ProjectSettings.get_setting("steam/initialization/processes/embed_callbacks", false))
	var result: Dictionary = api.steamInitEx(app_id, embedded_callbacks)
	available = int(result.get("status", -1)) == 0
	if not available:
		return
	var runtime_app_id: int = int(api.getAppID())
	production_app_id_active = runtime_app_id == app_id and app_id > 0 and app_id != DEV_APP_ID
	api.initRelayNetworkAccess()
	api.connect("join_requested", _join_requested)
	var args: PackedStringArray = OS.get_cmdline_args() + OS.get_cmdline_user_args()
	var index: int = args.find("+connect_lobby")
	if index >= 0 and index + 1 < args.size():
		pending_invite = args[index + 1].to_int()
	presence("In Menu")

func _process(_delta: float) -> void:
	if available and not embedded_callbacks:
		api.run_callbacks()

func _join_requested(lobby_id: int, _friend_id: int) -> void:
	if lobby_id > 0:
		invite_requested.emit(lobby_id)

func presence(activity: String, lobby_id: int = 0) -> void:
	if available:
		api.setRichPresence("status", activity)
		api.setRichPresence("connect", "+connect_lobby %d" % lobby_id if lobby_id > 0 else "")

func _exit_tree() -> void:
	if available:
		shutting_down.emit()
		api.clearRichPresence()
		api.steamShutdown()
		available = false

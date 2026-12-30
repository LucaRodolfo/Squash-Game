extends RefCounted

signal changed
signal start_requested
var code: String
var host: bool
var status: String
var ready: bool
var peer: String
var peer_ready: bool
var invite: String
var local_name: String = "YOU"
var steam_mode: bool
var options: Dictionary = {}

func listen() -> void:
	if not NetworkManager.instance.changed.is_connected(sync):
		NetworkManager.instance.changed.connect(sync)

func open(value: String, creating: bool, port: int = NetworkTransport.DEFAULT_PORT) -> void:
	host = creating
	listen()
	if host:
		NetworkManager.instance.host_room(options,port)
	else:
		NetworkManager.instance.join_room(value,options)
	sync()

func sync() -> void:
	code = NetworkManager.instance.code
	status = NetworkManager.instance.status + ("   /   %d ms"%NetworkManager.instance.rtt_ms if NetworkManager.instance.state==NetworkManager.State.IN_LOBBY else "")
	ready = NetworkManager.instance.ready_flags[NetworkManager.instance.local_index()]
	if not code.is_empty():
		options.female = NetworkManager.instance.rigs[NetworkManager.instance.local_index()]
	peer_ready = NetworkManager.instance.ready_flags[1-NetworkManager.instance.local_index()]
	peer = "HOST" if not host else ("GUEST" if NetworkManager.instance.guest != 0 else "Waiting for opponent")
	steam_mode = NetworkManager.instance.transport is SteamTransport
	local_name = "YOU"
	if steam_mode:
		local_name = NetworkManager.instance.steam_transport.persona_name().left(14)
		var opponent: String = NetworkManager.instance.steam_transport.opponent_name()
		if not opponent.is_empty():
			peer = opponent.left(14)
	for key: String in ["court","bestOf","pace","prediction","replay"]:
		if NetworkManager.instance.options.has(key):
			options[key] = NetworkManager.instance.options[key]
	invite = NetworkManager.instance.transport.get_invite_address() if NetworkManager.instance.transport else code
	changed.emit()

func set_option(key: String,value: Variant) -> void:
	options[key] = value
	NetworkManager.instance.set_option(key,value)

func toggle_ready() -> void:
	NetworkManager.instance.toggle_ready()

func leave() -> void:
	NetworkManager.instance.leave_room()




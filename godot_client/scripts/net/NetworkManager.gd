class_name NetworkManager
extends Node

static var instance: NetworkManager
const TRANSPORT: Script = preload("res://scripts/net/ENetTransport.gd")

enum State { OFFLINE, HOSTING, CONNECTING, IN_LOBBY, IN_MATCH }
signal changed
signal match_started
signal disconnected(message: String)
signal invite_requested(lobby_id: int)

var steam := SteamBootstrap.new()
var steam_transport := SteamTransport.new()
var use_enet: bool

var state: State = State.OFFLINE
var transport: NetworkTransport
var guest: int
var guest_handshake: bool
var code: String
var status: String
var options: Dictionary = {}
var rigs: Array[bool] = [false, true]
var profiles: Array[Dictionary] = [{},{}]
var ready_flags: Array[bool] = [false, false]
var rematch_flags: Array[bool] = [false, false]
var connection_deadline: int
var rtt_ms: int
var next_ping: int
var last_contact: int
var match_node: Node
var match_epoch: int

func _ready() -> void:
	instance = self
	process_mode = Node.PROCESS_MODE_ALWAYS
	if multiplayer is SceneMultiplayer:
		(multiplayer as SceneMultiplayer).server_relay = false
	multiplayer.peer_connected.connect(_peer_connected)
	multiplayer.peer_disconnected.connect(_peer_disconnected)
	multiplayer.connected_to_server.connect(_connected)
	multiplayer.connection_failed.connect(_failed)
	multiplayer.server_disconnected.connect(_failed)
	add_child(steam)
	if steam.available:
		steam_transport.configure(steam.api)
		steam.shutting_down.connect(_close_steam)
		steam_transport.opened.connect(_transport_opened)
		steam_transport.failed.connect(_steam_failed)
		steam.invite_requested.connect(func(id: int) -> void: invite_requested.emit(id))

func _close_steam() -> void:
	if transport == steam_transport:
		state = State.OFFLINE
		transport.leave_room()
		transport = null

func make_transport() -> NetworkTransport:
	return steam_transport if steam.available and not use_enet else TRANSPORT.new() as NetworkTransport

func _steam_failed(message: String) -> void:
	if transport == steam_transport:
		leave_room(message)

func _transport_opened() -> void:
	if transport == null or transport.peer == null:
		return
	code = transport.room_code
	multiplayer.multiplayer_peer = transport.peer
	if transport.is_host():
		state = State.HOSTING
		status = "WAITING FOR OPPONENT"
	else:
		state = State.CONNECTING
		status = "CONNECTING"
		connection_deadline = Time.get_ticks_msec() + 8000
	if transport == steam_transport:
		steam.presence("In Lobby", steam_transport.lobby_id)
	changed.emit()

func invite_friend() -> void:
	if transport == steam_transport:
		steam_transport.invite_friend()

func join_invite(id: int, values: Dictionary) -> void:
	if steam.available:
		use_enet = false
		_join("", values, id)


func is_host() -> bool:
	return transport != null and transport.is_host()

func local_index() -> int:
	return 0 if is_host() else 1

func host_room(values: Dictionary, port: int = NetworkTransport.DEFAULT_PORT) -> void:
	leave_room()
	options = values.duplicate()
	options.bestOf = 3 if int(options.get("bestOf",5))==3 else 5
	options.court = clampi(int(options.get("court",0)),0,3)
	options.pace = clampf(float(options.get("pace",1.0)),.5,1)
	profiles[0] = clean_profile(values,0)
	rigs[0] = bool(values.get("female", false))
	transport = make_transport()
	if transport == steam_transport:
		profiles[0].name = steam_transport.persona_name().left(14)
	state = State.CONNECTING
	status = "CREATING ROOM"
	connection_deadline = Time.get_ticks_msec() + (15000 if transport == steam_transport else 8000)
	if transport.host_room(port) != OK:
		leave_room("Could not open room")
		return
	if transport.peer:
		_transport_opened()
	else:
		changed.emit()

func join_room(value: String, values: Dictionary) -> void:
	_join(value, values, 0)

func _join(value: String, values: Dictionary, lobby_id: int) -> void:
	leave_room()
	options = values.duplicate()
	profiles[1] = clean_profile(values,1)
	rigs[1] = bool(values.get("female", true)) if values.get("characterChosen",false) else true
	transport = make_transport()
	if transport == steam_transport:
		profiles[1].name = steam_transport.persona_name().left(14)
	state = State.CONNECTING
	status = "CONNECTING"
	connection_deadline = Time.get_ticks_msec() + (15000 if transport == steam_transport else 8000)
	var result: Error = steam_transport.join_invite(lobby_id) if lobby_id > 0 else transport.join_room(value)
	if result != OK:
		leave_room("Invalid room code or address, or Steam request still pending")
		return
	if transport.peer:
		_transport_opened()
	else:
		changed.emit()

func _process(_dt: float) -> void:
	var now: int = Time.get_ticks_msec()
	if state in [State.IN_LOBBY,State.IN_MATCH] and now>=next_ping:
		next_ping = now+1000
		if last_contact>0 and now-last_contact>8000:
			leave_room("DISCONNECTED · Opponent timed out")
			return
		_ping.rpc_id(guest if is_host() else 1,now)
	if state == State.CONNECTING and Time.get_ticks_msec() > connection_deadline:
		leave_room("DISCONNECTED · Room unavailable or full")

func leave_room(message: String = "") -> void:
	state = State.OFFLINE
	match_node = null
	match_epoch = 0
	guest = 0
	guest_handshake = false
	ready_flags.fill(false)
	rematch_flags.fill(false)
	if transport:
		transport.leave_room()
		transport = null
	multiplayer.multiplayer_peer = null
	code = ""
	status = message
	steam.presence("In Menu")
	rtt_ms = 0
	last_contact = 0
	Engine.time_scale = 1.0
	changed.emit()
	if not message.is_empty():
		disconnected.emit(message)

func _failed() -> void:
	if state != State.OFFLINE:
		leave_room("DISCONNECTED · Room unavailable or full")

func _peer_disconnected(id: int) -> void:
	if state != State.OFFLINE and (id == guest or id == 1):
		leave_room("DISCONNECTED · Opponent left / match forfeited" if state==State.IN_MATCH else "DISCONNECTED · Opponent left")

func _peer_connected(id: int) -> void:
	if is_host():
		if transport == steam_transport and not steam_transport.admits_peer(id):
			transport.reject_peer(id)
			return
		if guest != 0:
			reject_extra_peer(id)
			return
		guest = id
		last_contact = Time.get_ticks_msec()
		next_ping = 0
		state = State.IN_LOBBY
		status = "CONNECTED"
		changed.emit()

func reject_extra_peer(id: int) -> void:
	var active_transport: NetworkTransport = transport
	_room_full.rpc_id(id)
	await get_tree().create_timer(.2,true,false,true).timeout
	if transport==active_transport and id in multiplayer.get_peers():
		transport.reject_peer(id)

@rpc("authority","reliable")
func _room_full() -> void:
	if not is_host() and state in [State.CONNECTING,State.IN_LOBBY]:
		leave_room("ROOM FULL · The host already has an opponent")

func _connected() -> void:
	last_contact = Time.get_ticks_msec()
	next_ping = 0
	state = State.IN_LOBBY
	status = "CONNECTED"
	_set_guest.rpc_id(1, rigs[1], false, profiles[1])
	changed.emit()

func unit(value: Variant) -> float:
	return clampf(float(value),0,1) if (value is float or value is int) and is_finite(float(value)) else .5

func clean_profile(values: Dictionary, index: int) -> Dictionary:
	var label: String = str(values.get("name","")).strip_edges().left(14)
	var power_value: float = unit(values.get("power",.5))
	var legs_value: float = unit(values.get("legs",.5))
	return {"name": label if not label.is_empty() else "P%d"%(index+1), "power": clampf(power_value,0,1) if is_finite(power_value) else .5, "legs": clampf(legs_value,0,1) if is_finite(legs_value) else .5, "aimMode": clampi(int(values.get("aimMode",0)),0,1)}

func set_option(key: String, value: Variant) -> void:
	if key == "female":
		rigs[local_index()] = bool(value)
		ready_flags[local_index()] = false
	elif key == "name" and transport == steam_transport:
		return
	elif key in ["name","power","legs","aimMode"]:
		profiles[local_index()][key] = value
		profiles[local_index()] = clean_profile(profiles[local_index()],local_index())
		options[key] = value
		ready_flags[local_index()] = false
	elif is_host() and key in ["court", "bestOf", "prediction", "pace"]:
		options[key] = value
		ready_flags.fill(false)
	else:
		return
	_update()

func toggle_ready() -> void:
	if state != State.IN_LOBBY and state != State.HOSTING:
		return
	ready_flags[local_index()] = not ready_flags[local_index()]
	_update()

func _update() -> void:
	if is_host():
		_publish()
	elif state == State.IN_LOBBY:
		_set_guest.rpc_id(1, rigs[1], ready_flags[1], profiles[1])
	changed.emit()

@rpc("any_peer", "reliable")
func _set_guest(rig: bool, ready_value: bool, profile: Dictionary) -> void:
	if not is_host() or multiplayer.get_remote_sender_id() != guest or state != State.IN_LOBBY:
		return
	guest_handshake = true
	rigs[1] = rig
	profiles[1] = clean_profile(profile,1)
	if transport == steam_transport:
		profiles[1].name = steam_transport.opponent_name().left(14)
	ready_flags[1] = ready_value
	_publish()

func _publish() -> void:
	changed.emit()
	if guest != 0 and guest_handshake:
		_lobby.rpc_id(guest, int(options.get("court", 0)), int(options.get("bestOf", 5)), bool(options.get("prediction", true)), float(options.get("pace", 1.0)), bool(options.get("replay",false)), rigs, ready_flags, profiles)
		if ready_flags[0] and ready_flags[1]:
			_begin.rpc_id(guest)
			_begin()

@rpc("authority", "reliable")
func _lobby(court: int, best_of: int, prediction: bool, pace: float, replay_enabled: bool, models: Array[bool], flags: Array[bool], player_profiles: Array[Dictionary]) -> void:
	options.merge({"court":court,"bestOf":best_of,"prediction":prediction,"pace":pace,"replay":replay_enabled}, true)
	rigs.assign(models)
	profiles.assign(player_profiles)
	ready_flags.assign(flags)
	changed.emit()

@rpc("authority", "reliable")
func _begin() -> void:
	match_epoch += 1
	state = State.IN_MATCH
	steam.presence("In Match — %s" % SettingsManager.OPTIONS.court[int(options.get("court", 0))])
	rematch_flags.fill(false)
	match_started.emit()

func request_rematch() -> void:
	if state != State.IN_MATCH:
		return
	if is_host():
		rematch_flags[0] = true
		_try_rematch()
	else:
		_rematch.rpc_id(1)

@rpc("any_peer", "reliable")
func _rematch() -> void:
	if is_host() and multiplayer.get_remote_sender_id() == guest and state == State.IN_MATCH:
		rematch_flags[1] = true
		_try_rematch()

func _try_rematch() -> void:
	if rematch_flags[0] and rematch_flags[1]:
		_begin.rpc_id(guest)
		_begin()

@rpc("any_peer", "unreliable_ordered")
func player_input(epoch: int, seq: int, values: PackedFloat32Array) -> void:
	if epoch == match_epoch and is_host() and multiplayer.get_remote_sender_id() == guest and is_instance_valid(match_node):
		match_node.receive_input(seq, values)

@rpc("authority", "unreliable_ordered")
func match_snapshot(epoch: int, seq: int, values: PackedFloat32Array) -> void:
	if epoch == match_epoch and is_instance_valid(match_node):
		match_node.receive_snapshot(seq, values)

@rpc("authority", "reliable")
func match_event(epoch: int, seq: int, kind: String, args: Array) -> void:
	if epoch == match_epoch and is_instance_valid(match_node):
		match_node.receive_event(seq,kind,args)

@rpc("any_peer", "reliable")
func match_action(action: String) -> void:
	if is_host() and multiplayer.get_remote_sender_id() == guest and is_instance_valid(match_node):
		var game: MatchManager = match_node.game
		match action:
			"skip": game.skips[1] = true
			"replay_skip":
				if is_instance_valid(match_node.replay):
					match_node.replay.request_stop()
			"let": game.request_let(1)
			"box":
				if game.rules.server == 1:
					game.switch_box()


func _exit_tree() -> void:
	if transport:
		transport.leave_room()
	instance = null

@rpc("any_peer", "unreliable")
func _ping(sent: int) -> void:
	var sender: int = multiplayer.get_remote_sender_id()
	if sender == (guest if is_host() else 1):
		last_contact = Time.get_ticks_msec()
		_pong.rpc_id(sender,sent)

@rpc("any_peer", "unreliable")
func _pong(sent: int) -> void:
	if multiplayer.get_remote_sender_id() == (guest if is_host() else 1):
		last_contact = Time.get_ticks_msec()
		rtt_ms = clampi(last_contact-sent,0,8000)
		if transport:
			transport.rtt_ms = rtt_ms
		changed.emit()



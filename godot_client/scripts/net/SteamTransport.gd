class_name SteamTransport
extends NetworkTransport

signal opened
signal failed(message: String)

const GAME_TAG: String = "bageled_squash"
const LOBBY_TYPE_PUBLIC: int = 2
const LOBBY_COMPARISON_EQUAL: int = 0
const LOBBY_DISTANCE_FILTER_WORLDWIDE: int = 3
const RESULT_OK: int = 1
const CHAT_ROOM_ENTER_RESPONSE_SUCCESS: int = 1
const ALPHABET: String = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
enum Pending { NONE, CREATE, SEARCH, JOIN }

var steam: Object
var lobby_id: int
var pending: Pending
var cancelled: bool
var requested_lobby: int

func configure(api: Object) -> void:
	steam = api
	steam.connect("lobby_created", _created)
	steam.connect("lobby_match_list", _found)
	steam.connect("lobby_joined", _joined)
	steam.connect("lobby_kicked", _kicked)

func host_room(_port: int = DEFAULT_PORT) -> Error:
	if not steam or pending != Pending.NONE:
		return ERR_BUSY
	hosting = true
	cancelled = false
	room_code = ""
	for i: int in 6:
		room_code += ALPHABET[randi_range(0, ALPHABET.length() - 1)]
	pending = Pending.CREATE
	steam.createLobby(LOBBY_TYPE_PUBLIC, 2)
	return OK

func join_room(value: String) -> Error:
	if not steam or pending != Pending.NONE:
		return ERR_BUSY
	var normalized: String = value.strip_edges().to_upper()
	if normalized.length() != 6:
		return ERR_INVALID_PARAMETER
	for character: String in normalized:
		if not ALPHABET.contains(character):
			return ERR_INVALID_PARAMETER
	cancelled = false
	room_code = normalized
	pending = Pending.SEARCH
	steam.addRequestLobbyListStringFilter("game", GAME_TAG, LOBBY_COMPARISON_EQUAL)
	steam.addRequestLobbyListStringFilter("room_code", room_code, LOBBY_COMPARISON_EQUAL)
	steam.addRequestLobbyListDistanceFilter(LOBBY_DISTANCE_FILTER_WORLDWIDE)
	steam.requestLobbyList()
	return OK

func join_invite(id: int) -> Error:
	if not steam or pending != Pending.NONE or id <= 0:
		return ERR_BUSY
	cancelled = false
	requested_lobby = id
	pending = Pending.JOIN
	steam.joinLobby(id)
	return OK

func _created(result: int, id: int) -> void:
	if pending != Pending.CREATE:
		return
	pending = Pending.NONE
	if cancelled:
		if result == RESULT_OK:
			steam.leaveLobby(id)
		return
	if result != RESULT_OK:
		failed.emit("Could not create Steam lobby")
		return
	lobby_id = id
	var socket: MultiplayerPeer = ClassDB.instantiate("SteamMultiplayerPeer") as MultiplayerPeer
	if socket == null or int(socket.call("create_host", 0)) != OK:
		failed.emit("Could not open Steam relay")
		return
	socket.call("set_server_relay", false)
	peer = socket
	if not bool(steam.setLobbyData(id, "game", GAME_TAG)) or not bool(steam.setLobbyData(id, "room_code", room_code)):
		failed.emit("Could not publish Steam room")
		return
	opened.emit()

func _found(lobbies: Array) -> void:
	if pending != Pending.SEARCH:
		return
	pending = Pending.NONE
	if cancelled:
		return
	if lobbies.size() != 1:
		failed.emit("Steam room unavailable or code ambiguous")
		return
	join_invite(int(lobbies[0]))

func _joined(id: int, _permissions: int, _locked: bool, response: int) -> void:
	if pending != Pending.JOIN or id != requested_lobby:
		return
	pending = Pending.NONE
	if cancelled:
		if response == CHAT_ROOM_ENTER_RESPONSE_SUCCESS:
			steam.leaveLobby(id)
		return
	if response != CHAT_ROOM_ENTER_RESPONSE_SUCCESS:
		failed.emit("Steam room unavailable or full")
		return
	lobby_id = id
	if str(steam.getLobbyData(id, "game")) != GAME_TAG:
		failed.emit("This Steam lobby belongs to a different game")
		return
	var found_code: String = str(steam.getLobbyData(id, "room_code"))
	if not room_code.is_empty() and room_code != found_code:
		failed.emit("Steam room code changed")
		return
	room_code = found_code
	var owner: int = int(steam.getLobbyOwner(id))
	var socket: MultiplayerPeer = ClassDB.instantiate("SteamMultiplayerPeer") as MultiplayerPeer
	if owner == int(steam.getSteamID()) or socket == null or int(socket.call("create_client", owner, 0)) != OK:
		failed.emit("Could not connect to Steam relay")
		return
	peer = socket
	opened.emit()

func _kicked(id: int, _admin: int, _disconnected: int) -> void:
	if id == lobby_id and id != 0:
		failed.emit("Disconnected from Steam lobby")

func leave_room() -> void:
	cancelled = pending != Pending.NONE
	super()
	if lobby_id and steam:
		if bool(steam.getLobbyOwner(lobby_id) == steam.getSteamID()):
			steam.setLobbyJoinable(lobby_id, false)
		steam.leaveLobby(lobby_id)
	lobby_id = 0
	if pending != Pending.JOIN:
		requested_lobby = 0
	rtt_ms = 0

func invite_friend() -> void:
	if hosting and lobby_id:
		steam.activateGameOverlayInviteDialog(lobby_id)

func persona_name() -> String:
	return str(steam.getPersonaName()) if steam else ""

func opponent_name() -> String:
	if lobby_id:
		var own_id: int = int(steam.getSteamID())
		for i: int in int(steam.getNumLobbyMembers(lobby_id)):
			var member: int = int(steam.getLobbyMemberByIndex(lobby_id, i))
			if member != own_id:
				return str(steam.getFriendPersonaName(member))
	return ""

func admits_peer(peer_id: int) -> bool:
	if not peer or not lobby_id:
		return false
	var steam_id: int = int(peer.call("get_steam_id_for_peer_id", peer_id))
	for index: int in int(steam.getNumLobbyMembers(lobby_id)):
		if int(steam.getLobbyMemberByIndex(lobby_id, index)) == steam_id:
			return true
	return false


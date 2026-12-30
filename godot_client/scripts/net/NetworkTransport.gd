class_name NetworkTransport
extends RefCounted

const DEFAULT_PORT: int = 27848

var peer: MultiplayerPeer
var room_code: String
var hosting: bool
var rtt_ms: int

func host_room(_port: int) -> Error:
	return ERR_UNAVAILABLE

func join_room(_code_or_addr: String) -> Error:
	return ERR_UNAVAILABLE

func leave_room() -> void:
	if peer:
		peer.close()
	peer = null
	room_code = ""
	hosting = false

func reject_peer(id: int) -> void:
	if peer:
		peer.disconnect_peer(id)

func is_host() -> bool:
	return hosting

func get_invite_address() -> String:
	return room_code

func get_rtt_ms() -> int:
	return rtt_ms


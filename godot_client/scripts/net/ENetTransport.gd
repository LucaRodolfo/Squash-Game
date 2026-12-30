class_name ENetTransport
extends NetworkTransport

const DIGITS: String = "BCDFGHJKLMNPQRSTVWXZ"

static func encode_port(port: int) -> String:
	var code: String = ""
	for i: int in 4:
		code = DIGITS[port % DIGITS.length()] + code
		port = floori(float(port) / float(DIGITS.length()))
	return code

static func decode_port(code: String) -> int:
	var port: int = 0
	for ch: String in code.to_upper():
		var digit: int = DIGITS.find(ch)
		if digit < 0:
			return -1
		port = port * DIGITS.length() + digit
	return port if port > 0 and port <= 65535 else -1

func get_invite_address() -> String:
	return "127.0.0.1:%d"%decode_port(room_code) if hosting else room_code

func host_room(port: int = DEFAULT_PORT) -> Error:
	var enet := ENetMultiplayerPeer.new()
	# One admitted guest and one short-lived connection for explicit room-full rejection.
	var result: Error = enet.create_server(port, 2)
	if result == OK:
		peer = enet
		hosting = true
		room_code = encode_port(port)
	return result

func join_room(code_or_addr: String) -> Error:
	var address: String = code_or_addr.strip_edges()
	var port: int = DEFAULT_PORT
	if address.length() == 4 and not address.contains("."):
		port = decode_port(address)
		address = "127.0.0.1"
	elif address.contains(":"):
		var parts: PackedStringArray = address.split(":")
		if parts.size() != 2 or not parts[1].is_valid_int():
			return ERR_INVALID_PARAMETER
		address = parts[0]
		port = parts[1].to_int()
	if address.is_empty() or port <= 0 or port > 65535:
		return ERR_INVALID_PARAMETER
	var enet := ENetMultiplayerPeer.new()
	var result: Error = enet.create_client(address, port)
	if result == OK:
		peer = enet
		room_code = code_or_addr.strip_edges().to_upper()
	return result



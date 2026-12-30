class_name SideSelect
extends RefCounted

const EMPTY := -4
var seats: Array[int] = [EMPTY,EMPTY]
var ready: Array[bool] = [false,false]
var girls: Array[bool] = [false,true]
var pads := PackedInt32Array()
var tilted: Dictionary[int,bool] = {}

func sync(ids: PackedInt32Array) -> void:
	pads = ids
	for i: int in 2:
		if seats[i]>=0 and not pads.has(seats[i]):
			seats[i] = EMPTY
			ready.fill(false)
		if pads.size()>=2 and seats[i] in [-2,-1]:
			for id: int in pads:
				if not seats.has(id):
					seats[i] = id
					ready.fill(false)
					break

func act(id: int,action: String) -> String:
	if (id>=0 and not pads.has(id)) or (id<0 and pads.size()>=2):
		return ""
	var i := seats.find(id)
	if action=="left" or action=="right":
		var side := int(action=="right")
		if i==-1 and seats[side]==EMPTY:
			seats[side] = id
			ready.fill(false)
		elif i!=-1 and side!=i:
			seats[i] = EMPTY
			ready.fill(false)
	elif i!=-1:
		if action=="back" and not ready[i]:
			seats[i] = EMPTY
			ready.fill(false)
		elif action=="back" or action=="ready":
			ready[i] = not ready[i]
		elif action=="model" and not ready[i]:
			girls[i] = not girls[i]
			if seats[1-i]==EMPTY:
				girls[1-i] = not girls[i]
		elif action=="difficulty" and seats[1-i]==EMPTY:
			return "difficulty"
	elif action=="back" and seats==[EMPTY,EMPTY]:
		return "back"
	if ready.has(true) and (ready[0] or seats[0]==EMPTY) and (ready[1] or seats[1]==EMPTY):
		return "play"
	return ""

func event(e: InputEvent) -> String:
	if e is InputEventJoypadMotion:
		if e.axis>JOY_AXIS_LEFT_Y:
			return ""
		if absf(e.axis_value)<.3:
			tilted[e.device] = false
		if absf(e.axis_value)<.55 or tilted.get(e.device,false):
			return ""
		tilted[e.device] = true
		return act(e.device,"model" if e.axis==JOY_AXIS_LEFT_Y else "left" if e.axis_value<0 else "right")
	if not e.is_pressed() or e.is_echo():
		return ""
	if e is InputEventKey:
		var kb := -2 if e.keycode in [KEY_A,KEY_D,KEY_W,KEY_S,KEY_Q,KEY_E,KEY_SPACE] else -1
		match e.keycode:
			KEY_A,KEY_LEFT: return act(kb,"left")
			KEY_D,KEY_RIGHT: return act(kb,"right")
			KEY_W,KEY_S,KEY_UP,KEY_DOWN: return act(kb,"model")
			KEY_SPACE,KEY_ENTER: return act(kb,"ready")
			KEY_Q,KEY_BACKSPACE: return act(kb,"back")
			KEY_E,KEY_SLASH: return act(kb,"difficulty")
	if e is InputEventJoypadButton:
		match e.button_index:
			JOY_BUTTON_DPAD_LEFT: return act(e.device,"left")
			JOY_BUTTON_DPAD_RIGHT: return act(e.device,"right")
			JOY_BUTTON_DPAD_UP,JOY_BUTTON_DPAD_DOWN,JOY_BUTTON_LEFT_SHOULDER,JOY_BUTTON_RIGHT_SHOULDER: return act(e.device,"model")
			JOY_BUTTON_A: return act(e.device,"ready")
			JOY_BUTTON_B: return act(e.device,"back")
			JOY_BUTTON_Y: return act(e.device,"difficulty")
	return ""

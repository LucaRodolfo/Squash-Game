class_name PlayerInputChannel
extends RefCounted

enum Channel { NONE, KB_1, KB_2, GAMEPAD }
enum Shot { DRIVE, BOAST, DROP, LOB }
# Shared with the tutorial. Gameplay polls physical inputs directly.
const TAP_MS := 260
const PAUSE_KEY := KEY_ESCAPE
const PAUSE_PAD := JOY_BUTTON_START
const BOX_KEY := KEY_TAB
const BOX_PAD := JOY_BUTTON_LEFT_SHOULDER
const PRIMARY := MOUSE_BUTTON_LEFT
const BANK := MOUSE_BUTTON_RIGHT
const MOVE_UP := KEY_W
const MOVE_LEFT := KEY_A
const MOVE_DOWN := KEY_S
const MOVE_RIGHT := KEY_D
const SHUFFLE_KEY := KEY_SHIFT
const LUNGE_KEY := KEY_SPACE
const READY_KEY := KEY_F
const DROP_KEY := KEY_Q
const LOB_KEY := KEY_E
const BOAST_KEY := KEY_CTRL
const LUNGE_PAD := JOY_BUTTON_A
const LOB_PAD := JOY_BUTTON_B
const DROP_PAD := JOY_BUTTON_X
const PS_BOAST_PAD := JOY_BUTTON_X
const BOAST_PAD := JOY_BUTTON_RIGHT_SHOULDER
const SHUFFLE_AXIS := JOY_AXIS_TRIGGER_LEFT
const READY_AXIS := JOY_AXIS_TRIGGER_RIGHT
var channel: Channel = Channel.NONE
var device_id: int
var move_dir: Vector2
var aim_dir: Vector2
var sprint_held: bool
var shuffle: bool
var extra_effort_triggered: bool
var lunge_triggered: bool
var lunge_held: bool
var dive_triggered: bool
var swing_pressed: bool
var swing_held: bool
var swing_released: bool
var shot_type: int
var style: int
var last_shift: int = -1000
var last_lunge: int = -1000
var shift: bool
var ctrl: bool
var rt: bool
var tilted: bool
var boast: bool
var bumper: bool
var mouse: int
var swipe: Vector2
var key_ready: bool
var pending: bool
var ps: bool
var plan := Vector4.ZERO
var precision: bool
var serving: bool
var sensitivity: float = 1
var yaw: float
var height: float
var motion: Vector2
var latched: int
var target := Vector3.INF

func steer(pos: Vector3,face: float,dt: float) -> void:
	if not (precision or serving) or channel==Channel.NONE:
		target = Vector3.INF
		motion = Vector2.ZERO
		return
	if swing_pressed or (swing_released and target==Vector3.INF):
		yaw = atan2(-pos.x,pos.z) if serving else face
		height = 2.285 if serving else 1.3
		latched = Shot.DRIVE
	if not swing_held and not swing_released:
		target = Vector3.INF
		motion = Vector2.ZERO
		return
	if channel==Channel.GAMEPAD:
		var v := stick(JOY_AXIS_RIGHT_X,JOY_AXIS_RIGHT_Y)
		if v.length()>=.12:
			var k := (.3+.7*v.length())*sensitivity*dt
			yaw += v.x*2*k
			height -= v.y*3.8*k
		if button(DROP_PAD):
			latched = Shot.DROP
		if button(LOB_PAD):
			latched = Shot.LOB
		shot_type = latched
	else:
		yaw += motion.x*.0023*sensitivity
		height -= motion.y*.0065*sensitivity
		shot_type = Shot.DROP if key(KEY_COMMA if channel==Channel.KB_2 else DROP_KEY) else Shot.LOB if key(KEY_PERIOD if channel==Channel.KB_2 else LOB_KEY) else Shot.DRIVE
	motion = Vector2.ZERO
	height = clampf(height,.03,5.59)
	var ray := Vector3(sin(yaw),0,-cos(yaw))
	var tx := ((3.18 if ray.x>0 else -3.18)-pos.x)/ray.x if absf(ray.x)>.00001 else INF
	var tz := ((9.73 if ray.z>0 else .02)-pos.z)/ray.z if absf(ray.z)>.00001 else INF
	target = pos+ray*minf(tx,tz)
	target.y = height
	if tx<tz and not serving:
		shot_type = Shot.BOAST

func bind(kind: Channel, id: int = 0) -> void:
	plan = Vector4.ZERO
	target = Vector3.INF
	motion = Vector2.ZERO
	serving = false
	channel = kind
	device_id = id
	ps = false
	if kind == Channel.GAMEPAD:
		var label := Input.get_joy_name(id).to_lower()
		for token: String in ["054c","sony","playstation","dualsense","dualshock","wireless controller"]:
			if label.contains(token):
				ps = true
	move_dir = Vector2.ZERO
	aim_dir = Vector2.ZERO
	swing_pressed = false
	swing_released = false
	dive_triggered = false
	lunge_triggered = false
	extra_effort_triggered = false
	shift = false
	ctrl = false
	mouse = 0
	key_ready = false
	pending = false
	rt = false
	tilted = false
	swing_held = false
	shuffle = false
	lunge_held = false
	last_shift = -1000
	last_lunge = -1000

func event(e: InputEvent) -> void:
	if channel == Channel.KB_1:
		if e is InputEventMouseButton and (e.button_index == PRIMARY or e.button_index == BANK):
			if e.pressed:
				mouse = e.button_index
				swipe = Vector2.ZERO
			elif mouse == e.button_index:
				pending = true
		if e is InputEventMouseMotion and mouse and not pending:
			swipe += e.relative*sensitivity
			motion += e.relative
	if e is InputEventKey and (channel == Channel.KB_1 or channel == Channel.KB_2):
		if e.keycode == (KEY_SLASH if channel==Channel.KB_2 else READY_KEY) and not e.echo:
			if not e.pressed and key_ready:
				pending = true
			key_ready = e.pressed
		if (e.location == KEY_LOCATION_RIGHT) == (channel == Channel.KB_2):
			if e.keycode == SHUFFLE_KEY:
				shift = e.pressed
			if e.keycode == BOAST_KEY:
				ctrl = e.pressed

func key(k: Key) -> bool:
	return Input.is_physical_key_pressed(k)

func button(b: JoyButton) -> bool:
	return Input.is_joy_button_pressed(device_id,b)

func stick(x: JoyAxis,y: JoyAxis) -> Vector2:
	var v := Vector2(Input.get_joy_axis(device_id,x),Input.get_joy_axis(device_id,y))
	return v.normalized()*clampf((v.length()-.15)/.85,0,1)

func gesture(v: Vector2, bank: bool) -> void:
	aim_dir = v.normalized() if v.length() >= 14 else Vector2.ZERO
	if absf(aim_dir.x) < .41421356*absf(aim_dir.y):
		aim_dir.x = 0
	style = Shot.DRIVE
	if absf(aim_dir.y) >= .41421356*absf(aim_dir.x) and aim_dir.y != 0:
		style = Shot.LOB if aim_dir.y < 0 else Shot.DROP
	shot_type = Shot.BOAST if bank else style

func poll() -> void:
	if channel == Channel.NONE:
		return
	var old := swing_held
	var was := shuffle
	var lunging := lunge_held
	swing_released = false
	if channel == Channel.GAMEPAD:
		move_dir = stick(JOY_AXIS_LEFT_X,JOY_AXIS_LEFT_Y)+Vector2(int(button(JOY_BUTTON_DPAD_RIGHT))-int(button(JOY_BUTTON_DPAD_LEFT)),int(button(JOY_BUTTON_DPAD_DOWN))-int(button(JOY_BUTTON_DPAD_UP)))
		shuffle = Input.get_joy_axis(device_id,SHUFFLE_AXIS) > (.3 if shuffle else .5)
		lunge_held = button(LUNGE_PAD)
		var trigger := Input.get_joy_axis(device_id,READY_AXIS) > (.3 if rt else .5)
		var bank := button(PS_BOAST_PAD if ps else BOAST_PAD)
		if trigger and not rt:
			swing_held = true
			tilted = false
			boast = bank
			swipe = Vector2.ZERO
		elif bank and not bumper:
			boast = not boast
		bumper = bank
		rt = trigger
		if swing_held:
			var v := stick(JOY_AXIS_RIGHT_X,JOY_AXIS_RIGHT_Y)
			if v.length() >= (.12 if precision or serving else .35):
				tilted = true
				swipe = v*80
			gesture(swipe,boast)
			swing_released = (tilted and v.length() <= .06) or (not tilted and not rt)
			swing_held = rt and not swing_released
	else:
		var two := channel == Channel.KB_2
		move_dir = Vector2(int(key(KEY_RIGHT if two else MOVE_RIGHT))-int(key(KEY_LEFT if two else MOVE_LEFT)),int(key(KEY_DOWN if two else MOVE_DOWN))-int(key(KEY_UP if two else MOVE_UP)))
		shuffle = shift
		lunge_held = key(KEY_ENTER if two else LUNGE_KEY)
		swing_held = key(KEY_SLASH if two else READY_KEY)
		if mouse:
			gesture(swipe,mouse == BANK)
			swing_held = not pending
			if pending:
				mouse = 0
		else:
			aim_dir = move_dir.limit_length()
			style = Shot.DROP if key(KEY_COMMA if two else DROP_KEY) else Shot.LOB if key(KEY_PERIOD if two else LOB_KEY) else Shot.DRIVE
			shot_type = Shot.BOAST if ctrl else style
		swing_released = pending or (old and not swing_held)
		pending = false
	move_dir = move_dir.limit_length()
	sprint_held = not shuffle and move_dir != Vector2.ZERO
	swing_pressed = swing_held and not old
	var now := Time.get_ticks_msec()
	extra_effort_triggered = shuffle and not was and now-last_shift <= TAP_MS
	if shuffle and not was:
		last_shift = now
	lunge_triggered = lunge_held and not lunging
	dive_triggered = lunge_triggered and now-last_lunge <= TAP_MS
	if lunge_triggered:
		last_lunge = now

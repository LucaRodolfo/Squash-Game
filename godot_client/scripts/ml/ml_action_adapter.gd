# godot_client/scripts/ml/ml_action_adapter.gd
extends RefCounted

# State for double-tap detection
var _last_shuffle_rise_tick: int = -1000
var _last_lunge_rise_tick: int = -1000
var _prev_shuffle_held: bool = false
var _prev_lunge_held: bool = false
var _prev_swing_held: bool = false

func reset() -> void:
	_last_shuffle_rise_tick = -1000
	_last_lunge_rise_tick = -1000
	_prev_shuffle_held = false
	_prev_lunge_held = false
	_prev_swing_held = false

func apply(m: MatchManager, seat: int, action: PackedFloat32Array, tick: int) -> void:
	var values := PackedFloat32Array()
	values.resize(8)
	if action.size()==8:
		for i: int in 8:
			values[i] = clampf(action[i],-1,1) if is_finite(action[i]) else 0.0
	write(m,seat,values,tick)

func write(m: MatchManager, seat: int, a: PackedFloat32Array, tick: int) -> void:
	var c := m.players[seat].controls
	c.move_dir = Vector2(a[0],a[1]).limit_length()
	c.shuffle = a[2]>.5
	c.sprint_held = c.move_dir!=Vector2.ZERO and not c.shuffle
	c.lunge_held = a[3]>.5
	c.swing_held = a[4]>.5
	c.swing_pressed = c.swing_held and not _prev_swing_held
	c.swing_released = not c.swing_held and _prev_swing_held
	c.lunge_triggered = c.lunge_held and not _prev_lunge_held
	var rising := c.shuffle and not _prev_shuffle_held
	c.extra_effort_triggered = rising and recent(tick-_last_shuffle_rise_tick)
	c.dive_triggered = c.lunge_triggered and recent(tick-_last_lunge_rise_tick)
	if rising:
		_last_shuffle_rise_tick = tick
	if c.lunge_triggered:
		_last_lunge_rise_tick = tick
	_prev_shuffle_held = c.shuffle
	_prev_lunge_held = c.lunge_held
	_prev_swing_held = c.swing_held
	c.serving = m.state==MatchManager.State.SERVE_SETUP and m.rules.server==seat
	var shot := PlayerInputChannel.Shot
	c.shot_type = clampi(floori(2*a[5]+2),0,3)
	if c.serving and c.shot_type==shot.BOAST:
		c.shot_type = shot.DRIVE
	c.style = shot.DRIVE if c.shot_type==shot.BOAST else c.shot_type
	c.aim_dir = Vector2(a[6],0)
	c.plan = Vector4.ZERO
	var base := 2.285 if c.serving else 1.3
	c.target = Vector3.INF if c.shot_type==shot.BOAST else Vector3(3.18*a[6],clampf(base+2*a[7],.03,5.59),.02)

func recent(gap: int) -> bool:
	return gap>0 and gap*1000<=PlayerInputChannel.TAP_MS*240

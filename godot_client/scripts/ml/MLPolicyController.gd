class_name MLPolicyController
extends SquashAIController
## Optional replacement for a private match's CPU slot. No scene registration.

const Observations = preload("res://scripts/ml/ml_obs_builder.gd")
const Actions = preload("res://scripts/ml/ml_action_adapter.gd")
const Tactics = preload("res://scripts/ml/TournamentTactics.gd")
var tactics: Tactics
const V1 := [40,32,32,8]
const V2 := [80,32,32,12]
static var _native_dense := false

# Only the headless court opts in. Keep the original loop on other platforms.
static func enable_native_dense() -> bool:
	const PATH := "res://.native/dense.gdextension"
	if OS.get_name() != "Windows" or Engine.get_architecture_name() != "x86_64":
		return false
	if not ClassDB.class_exists(&"SquashDense"):
		if not FileAccess.file_exists(PATH) or not FileAccess.file_exists("res://.native/squash_dense.dll"):
			return false
		if GDExtensionManager.load_extension(PATH) != GDExtensionManager.LOAD_STATUS_OK:
			return false
	_native_dense = ClassDB.class_has_method(&"SquashDense",&"sums")
	return _native_dense

var widths := V1
var version := 1
var external := false
var temperature := 0.0
var cadence := 8
var _obs := PackedFloat32Array()
var _first := PackedFloat32Array()
var _second := PackedFloat32Array()
var _input := PackedFloat32Array()
var _last_box_rally := -1

class MatchInput extends PlayerInputChannel:
	# Main routes these two human requests outside poll(), through the referee.
	signal box_requested
	signal let_requested(seat: int)

static func bind_channel(m: MatchManager, player: SquashPlayer) -> void:
	var channel := MatchInput.new()
	channel.box_requested.connect(m.switch_box)
	channel.let_requested.connect(m.request_let)
	player.controls = channel


var _builder := Observations.new()
var _adapter := Actions.new()
var _matrices: Array[PackedFloat32Array] = []
var _biases: Array[PackedFloat32Array] = []
var _held := PackedFloat32Array()
var _tick: int


func _vector(data: Variant, width: int) -> PackedFloat32Array:
	var result := PackedFloat32Array()
	if not data is Array or data.size() != width:
		return result
	for value: Variant in data:
		if not (value is int or value is float) or not is_finite(float(value)):
			return PackedFloat32Array()
		result.append(float(value))
		if not is_finite(result[-1]) or absf(result[-1])>1e6:
			return PackedFloat32Array()
	return result


func load_policy(path: String, cache: Dictionary = {}) -> bool:
	# A failed load unloads any stale policy and restores native CPU behavior.
	_matrices.clear()
	_biases.clear()
	var loaded := _read_layers(path,cache)
	reset()
	return loaded


func _read_layers(path: String, cache: Dictionary) -> bool:
	var file := FileAccess.open(path, FileAccess.READ)
	if file == null:
		return false
	var content := file.get_as_text()
	file.close()
	# Compare the full text, including when two exports share a timestamp.
	# Controllers keep independent state. Only the validated layers are reused.
	if cache.has(path) and cache[path].content == content:
		var entry: Dictionary = cache[path]
		version = entry.version
		widths = V2 if version==2 else V1
		_matrices = entry.matrices.duplicate()
		_biases = entry.biases.duplicate()
		return true
	var parser := JSON.new()
	var status := parser.parse(content)
	if status != OK or not parser.data is Dictionary:
		return false
	var schema: Variant = parser.data.get("version",1)
	if schema!=1 and schema!=2:
		return false
	version = int(parser.data.get("version",1))
	widths = V2 if version==2 else V1
	var layers: Variant = parser.data.get("layers")
	if not layers is Array or layers.size() != widths.size() - 1:
		return false

	var matrices: Array[PackedFloat32Array] = []
	var biases: Array[PackedFloat32Array] = []
	for i: int in layers.size():
		var layer: Variant = layers[i]
		if not layer is Dictionary:
			return false
		var inputs: int = widths[i]
		var outputs: int = widths[i + 1]
		var rows: Variant = layer.get("w")
		var bias := _vector(layer.get("b"), outputs)
		if bias.is_empty() or not rows is Array or rows.size() != outputs:
			return false
		var matrix := PackedFloat32Array()
		for row: Variant in rows:
			var vector := _vector(row, inputs)
			if vector.is_empty():
				return false
			matrix.append_array(vector)
		matrices.append(matrix)
		biases.append(bias)
	_matrices = matrices
	_biases = biases
	if cache.size() >= 48:
		cache.clear()
	cache[path] = {"content":content, "version":version, "matrices":matrices.duplicate(), "biases":biases.duplicate()}
	return true


func copy_policy(source: MLPolicyController) -> void:
	# Only immutable weights are shared. Inputs, RNG and rally state stay local.
	version = source.version
	widths = source.widths
	_matrices = source._matrices.duplicate()
	_biases = source._biases.duplicate()
	reset()

func configure_inference(config: Dictionary) -> void:
	temperature = config.temperature
	cadence = int(config.reaction_ticks)

func reset() -> void:
	_tick = 0
	_adapter.reset()
	if _matrices.is_empty() and not external:
		super.reset()
		return
	serve_windup = MatchManager.HUMAN_WINDUP
	_obs.resize(widths[0])
	_first.resize(32)
	_second.resize(32)
	if not external or _held.is_empty():
		_held.resize(widths[3])
		_held.fill(0)
	_input.resize(8)
	_input.fill(0)
	due = 10
	replan = 0
	feasible = false
	closest = INF
	dodge = Vector2.ZERO

func observe(m: MatchManager, seat: int) -> PackedFloat32Array:
	if version==1:
		_builder.fill(m,seat,_obs)
	else:
		_builder.extended(m,seat,_obs)
		_obs[76] = clampf(1-(_tick-_adapter._last_shuffle_rise_tick)/62.4,0,1)
		_obs[77] = clampf(1-(_tick-_adapter._last_lunge_rise_tick)/62.4,0,1)
		_obs[78] = float(_adapter._prev_swing_held)
		_obs[79] = clampf(due,-1,1)
	return _obs

func _dense(i: int, x: PackedFloat32Array, out: PackedFloat32Array) -> void:
	var matrix := _matrices[i]
	var bias := _biases[i]
	if _native_dense:
		var sums: PackedFloat64Array = ClassDB.class_call_static(&"SquashDense",&"sums",matrix,x,bias)
		if sums.size() == bias.size():
			if i < 2:
				for row: int in bias.size():
					out[row] = tanh(sums[row])
			else:
				for row: int in bias.size():
					var total := sums[row]
					if temperature > 0:
						total += rng.randfn(0,temperature)
					out[row] = clampf(total,-1,1)
			return
		_native_dense = false
	var k := 0
	for row: int in bias.size():
		var total := bias[row]
		for col: int in x.size():
			total += matrix[k]*x[col]
			k += 1
		if i<2:
			out[row] = tanh(total)
		else:
			if temperature>0:
				total += rng.randfn(0,temperature)
			out[row] = clampf(total,-1,1)

func predict(obs: PackedFloat32Array) -> PackedFloat32Array:
	if _matrices.is_empty() or obs.size()!=widths[0]:
		return PackedFloat32Array()
	for value: float in obs:
		if not is_finite(value) or absf(value)>1:
			return PackedFloat32Array()
	_dense(0,obs,_first)
	_dense(1,_first,_second)
	_dense(2,_second,_held)
	return _held

func think(m: MatchManager, p: SquashPlayer, dt: float) -> void:
	if _matrices.is_empty() and not external:
		super.think(m,p,dt)
		return
	if not m.live() and m.state!=MatchManager.State.SERVE_SETUP:
		p.controls.move_dir = Vector2.ZERO
		p.controls.swing_released = false
		p.controls.lunge_triggered = false
		p.controls.extra_effort_triggered = false
		p.controls.dive_triggered = false
		return
	due -= dt
	replan -= dt
	if _tick%cadence==0:
		if not external:
			predict(observe(m,p.player_id))
		if version==2:
			_decide(m,p)
			if tactics and m.live() and m.last==p.player_id:
				tactics.recover(self,m,p,_input)
	if version==1:
		_adapter.write(m,p.player_id,_held,_tick)
	else:
		_adapter.write(m,p.player_id,_input,_tick)
		_aim(m,p)
		if tactics and m.live():
			tactics.budget(self,m,p)
			tactics.vary_shot(m,p,rng)
	_tick += 1

# Residual PPO. Use only the native public trajectory planner for a contact
# reference. The model controls interception, pace, recovery and release.
func _decide(m: MatchManager, p: SquashPlayer) -> void:
	var a := _held
	_input.fill(0)
	_input[5] = a[5]
	_input[6] = a[6]
	_input[7] = a[7]
	var channel := p.controls as MatchInput
	# Direct rally controls allow pre-swinging, manual cut timing, and
	# releasing a paid lunge without ready held for the native auto-rail.
	if m.live() and a[10]<-.85:
		for i: int in 5:
			_input[i] = a[i]
		return
	if m.state==MatchManager.State.SERVE_SETUP:
		if m.last!=p.player_id or m.release_queued:
			return
		if channel and m.rules.choice and _last_box_rally!=m.rallies:
			_last_box_rally = m.rallies
			if m.rules.box*a[11]<0:
				channel.box_requested.emit()
				return
		_input[0] = a[0]*.16
		_input[1] = a[1]*.16
		# A stopped power marker cannot advance. Never wait on it or on an
		# unstarted meter when the swing was already held at setup.
		var wait_for_power := a[4]>.5 and not m.stopped and m.marker>=0 and m.marker<.98
		_input[4] = float(p.serve_progress<clampf(.8+.2*a[4],.6,1.0) or wait_for_power)
		_input[3] = float(m.marker>=0 and not m.stopped and absf(pingpong(m.marker,1)-m.zone-.06-a[3]*.15)<.049)
		return
	var here := p.flat(p.position)
	var receiving := m.solo or m.last!=p.player_id
	var aim_spot := p.t_zone_center
	var ball_delta := p.flat(m.ball.position)-here
	if receiving:
		if replan<=0 and not (feasible and due<=.22 and due>=-.05):
			volley[level] = clampf(.82+.55*a[10],0,1.3)
			plan(p)
			replan = .065
		aim_spot = target
		var release_at := .095+.08*a[4]
		var close := (ball_delta.length()<=1.26 and m.ball.position.y<=2.35) or approaching_window(p,ball_delta)
		var dying := m.ball.bounce_count==1 and m.ball.velocity.y<0 and m.ball.position.y<.32
		var leaving := ball_delta.length()>.95 and ball_delta.dot(p.flat(m.ball.velocity))>0
		var fire := m.front and close and (due<=release_at or dying or leaving or closest<=.3)
		_input[4] = float(p.swing<0 and p.dive<0 and (not fire or not _adapter._prev_swing_held))
		if not feasible and due<.4 and a[3]>-.2:
			_input[3] = float(not _adapter._prev_lunge_held)
		if channel and m.referee.touching and m.referee.since>.25 and a[11]>.3:
			channel.let_requested.emit(p.player_id)
	else:
		if replan<=0:
			recover(p,m.players[1-p.player_id])
		if dodge!=Vector2.ZERO:
			aim_spot = here+dodge
		elif intercept.is_finite():
			var near := Geometry2D.get_closest_point_to_segment(here,p.flat(m.players[1-p.player_id].position),intercept)
			aim_spot += repel(here-near,.9,2.2)
	var offset := aim_spot-here
	var away := here-p.flat(m.players[1-p.player_id].position)
	if not m.solo and away.length()<1 and away.dot(offset)<0:
		offset += away.orthogonal().normalized()
	var motion := (offset/.35).limit_length()+Vector2(a[0],a[1])*1.1
	# Suppress small steering corrections only when committing to shuffle
	# near a feasible intercept. Deliberate steering always cancels a plant.
	var settle := receiving and feasible and a[2]>.45 and offset.length()<.22
	if (settle and Vector2(a[0],a[1]).length()<.45) or (offset.length()<.16 and Vector2(a[0],a[1]).length()<.32):
		motion = Vector2.ZERO
	if receiving and not feasible and a[3]>.35 and ball_delta.length()<=p.dive_max:
		motion = ball_delta.normalized()
	motion = motion.limit_length()
	_input[0] = motion.x
	_input[1] = motion.y
	_input[2] = float(a[2]>.45 or (offset.length()<.55 and a[2]>-.4))
	if receiving and not feasible and due>.4 and a[2]>.1 and p.cooldown<=0:
		_input[2] = float(not _adapter._prev_shuffle_held)
	if a[3]>.65:
		_input[3] = float(not _adapter._prev_lunge_held)

func _aim(m: MatchManager, p: SquashPlayer) -> void:
	var c := p.controls
	var a := _held
	if c.serving:
		# Human precision serve with centre-wall aim as the policy origin.
		c.target = Vector3(2.2*a[6],clampf(2.285+1.8*a[7],.03,5.59),.02)
		return
	if not m.live():
		return
	if c.shot_type==Shot.BOAST:
		c.style = Shot.DROP if a[9]<-.33 else Shot.LOB if a[9]>.33 else Shot.DRIVE
	if a[8]<.25:
		c.target = Vector3.INF
		c.aim_dir.x = 0 if absf(a[6])<.25 else signf(a[6])
	else:
		var height := clampf(1.3+a[7]*(4.29 if a[7]>0 else 1.27),.03,5.59)
		if a[8]>.8:
			c.target = Vector3(a[6]*3.18,height,9.73)
		elif c.shot_type==Shot.BOAST:
			c.target = Vector3(-3.18 if a[6]<0 else 3.18,height,4.875+4.85*a[9])
		else:
			c.target = Vector3(3.18*a[6],height,.02)

extends SceneTree
## Locked cumulative contracts. Missing implementations are allowed only beyond the gate.
const DIR := "res://scripts/ml/"
const FILES: Array[String] = [
	"ml_obs_builder", "ml_action_adapter", "ml_reward", "ml_env_runner",
	"ml_tcp_server", "ml_env_server", "", "", "ml_policy_controller"
]
const S := MatchManager.State
const SHOT := PlayerInputChannel.Shot
class ErrorCapture extends Logger:
	var seen: bool = false
	var mutex := Mutex.new()

	func _log_error(_function: String, _file: String, _line: int, _code: String,
			_reason: String, _notify: bool, kind: int, _traces: Array[ScriptBacktrace]) -> void:
		if kind != ERROR_TYPE_WARNING:
			mutex.lock()
			seen = true
			mutex.unlock()


var failed: bool = false
var stage: int = 0


func _initialize() -> void:
	run.call_deferred()


func check(ok: bool, label: String) -> void:
	if not ok:
		failed = true
		printerr("FAIL ML ", label)


func module(index: int) -> Object:
	var source: Script = load(DIR + FILES[index - 1] + ".gd") as Script
	return source.new()


func fixture() -> MatchManager:
	var m := MatchManager.new()
	m.process_mode = Node.PROCESS_MODE_DISABLED
	root.add_child(m)
	var b := SquashBall.new()
	b._nick_rng.seed = 43
	m.add_child(b)
	var pair: Array[SquashPlayer] = []
	for i: int in 2:
		var p := SquashPlayer.new()
		p.player_id = i
		p.ball = b
		m.add_child(p)
		pair.append(p)
	m.remote_input = true
	m.start(b, pair, 1, 1)
	return m


# Exercise the real input seam even before the first ML file exists.
func native_serve() -> Vector3:
	seed(42)
	var m := fixture()
	var c := m.server.controls
	c.shot_type = SHOT.DRIVE
	c.target = Vector3(0, 2.285, .02)
	for tick: int in 360:
		c.swing_held = tick < 8
		c.swing_pressed = tick == 0
		c.swing_released = tick == 8
		m.ball._physics_process(SquashBall.DT)
		m._physics_process(SquashBall.DT)
		if tick == 15:
			check(m.release_queued and not m.ball.active, "real queued release")
		if m.front or m.state == S.POINT_OVER:
			break
	check(m.front and m.ball.reached_front and m.state == S.RALLY, "native precision serve")
	check(m.ball.velocity.z > 0 and is_equal_approx(m.ball.heat, .055), "native rebound and heat")
	var position_after_wall := m.ball.position
	m.free()
	return position_after_wall


func bounded(obs: PackedFloat32Array) -> void:
	check(obs.size() == 40, "expected 40 floats")
	for i: int in obs.size():
		var signed_index := i in [0, 2, 3, 6, 8, 9, 12, 15, 16, 17, 25, 30, 31, 32, 38, 39]
		check(is_finite(obs[i]) and obs[i] <= 1 and obs[i] >= (-1 if signed_index else 0),
				"observation range at %d" % i)


func observations(m: MatchManager) -> void:
	var builder := module(1)
	var p := m.players[1]
	var o := m.players[0]
	p.position = Vector3(0, 0, 5.49)
	p.velocity = Vector2(4.25, -8.5)
	p.stamina = p.bars * .6
	o.position = Vector3(-1.6, 0, 7.8)
	o.velocity = Vector2(-1.7, .85)
	m.rules.box = -1
	m.ball.launch(Vector3(1.6, 2.82, 4.875), Vector3(30, -15, -90))
	m.ball.heat = .37
	m.ball._flight.bounces = 1
	m.ball._flight.front = true
	var expected := PackedFloat32Array([
		0, 5.49/9.75, .5, -1, .6, 1, -.5, .8, -.2, .1, 1, 0,
		.5, .5, .5, .5, -.25, -1, .37, .5, 1, 0, 1, 1, 1, -1,
		1.0/7, .2, 0, 0, -1, -1, -.318, .002, .002, .318, .562, .973, -1, -1])
	var obs: PackedFloat32Array = builder.call("build", m, 1)
	bounded(obs)
	for i: int in mini(obs.size(), 40):
		check(is_equal_approx(obs[i], expected[i]), "index %d expected %f got %f" % [i, expected[i], obs[i]])
	m.marker = 1.3
	m.zone = .42
	m.release_queued = true
	m.front = true
	p.serve_progress = .35
	o.swing = .21
	o.dive = o.finish * .4
	obs = builder.call("build", m, 0)
	bounded(obs)
	for i: int in 6:
		check(is_equal_approx(obs[i], expected[i+6]) and is_equal_approx(obs[i+6], expected[i]),
				"reverse player perspective %d" % i)
	check(obs[21] == 1 and obs[23] == 0 and obs[24] == 0 and obs[29] == 1, "seat flags")
	check(is_equal_approx(obs[28], .35) and is_equal_approx(obs[30], .7)
			and is_equal_approx(obs[31], .42) and is_equal_approx(obs[38], .5)
			and is_equal_approx(obs[39], .4), "serve and timer scales")
	m.ball.heat = NAN
	p.velocity = Vector2(INF, -INF)
	obs = builder.call("build", m, 1)
	bounded(obs)
	check(obs[2] == 0 and obs[3] == 0 and obs[18] == 0, "nonfinite sanitization")
	check(is_nan(m.ball.heat) and is_inf(p.velocity.x), "observation must be read-only")


func actions(m: MatchManager) -> void:
	var adapter := module(2)
	var p := m.players[1]
	var c := p.controls
	var before := p.position
	var held := PackedFloat32Array([9, -9, 1, 1, 1, -.3, 8, -8])
	var idle := PackedFloat32Array([0, 0, 0, 0, 0, -1, 0, 0])
	adapter.call("reset")
	adapter.call("apply", m, 1, held, 0)
	check(c.move_dir.is_equal_approx(Vector2(1, -1).normalized()) and c.shuffle and not c.sprint_held, "movement")
	check(c.lunge_triggered and c.lunge_held and c.swing_pressed and c.swing_held
			and not c.dive_triggered and not c.extra_effort_triggered, "first edges")
	check(c.shot_type == SHOT.DRIVE and c.target.is_equal_approx(Vector3(3.18, .285, .02)), "serve aim")
	adapter.call("apply", m, 1, held, 1)
	check(not c.lunge_triggered and not c.swing_pressed, "held edge replay")
	adapter.call("apply", m, 1, idle, 2)
	check(c.swing_released and not c.swing_held and not c.lunge_held, "release")
	adapter.call("apply", m, 1, idle, 3)
	check(not c.swing_released, "release repeated")
	m.change(S.RALLY)
	adapter.call("apply", m, 1, held, 62)
	check(c.dive_triggered and c.extra_effort_triggered and c.lunge_triggered, "62 ticks is a double tap")
	check(c.shot_type == SHOT.BOAST and c.aim_dir == Vector2.RIGHT and c.target == Vector3.INF, "boast")
	adapter.call("apply", m, 1, idle, 63)
	adapter.call("apply", m, 1, held, 125)
	check(not c.dive_triggered and not c.extra_effort_triggered, "63 ticks expires")
	adapter.call("reset")
	adapter.call("apply", m, 1, held, 126)
	check(not c.dive_triggered and not c.extra_effort_triggered and c.swing_pressed, "reset edge history")
	for i: int in 4:
		held[5] = -.75 + .5*i
		adapter.call("apply", m, 1, held, 127+i)
		check(c.shot_type == i and c.plan == Vector4.ZERO, "shot bin %d" % i)
	held[0] = INF
	held[1] = NAN
	adapter.call("apply", m, 1, held, 131)
	check(c.move_dir == Vector2.ZERO and c.target.is_finite(), "invalid movement")
	adapter.call("apply", m, 1, PackedFloat32Array([1]), 132)
	check(c.move_dir == Vector2.ZERO and not c.swing_held and not c.shuffle, "wrong length")
	check(p.position == before and p.stamina == p.bars and not m.ball.active, "controls only")


func reward_is(r: Object, expected: float, label: String) -> void:
	var value: Variant = r.call("sample")
	check(value is float and is_finite(value) and is_equal_approx(value, expected),
			"%s expected %s got %s" % [label, expected, value])


func rewards() -> void:
	for outcome: String in ["TIN", "OUT", "double", "win", "let"]:
		var m := fixture()
		m.change(S.RALLY)
		m.serve = false
		m.hits = 2
		var r := module(3)
		r.call("bind_match", m, 1)
		check(not r.call("terminal"), "early terminal")
		reward_is(r, 0, "neutral")
		m.players[1].contact_display.emit(.96, Vector3.ZERO, Vector3.FORWARD)
		reward_is(r, .02, "Perfect")
		m.wall(Vector3(0, 1, .02), 20)
		reward_is(r, .03, "legal front")
		reward_is(r, 0, "no repeated wall or Perfect")
		m.players[1].position = Vector3(0, 0, 5.49)
		m.players[1].stamina *= .5
		reward_is(r, 0, "T gain and stamina cost cancel")
		m.players[0].position = Vector3(0, 0, 5.49)
		reward_is(r, -.01, "opponent enters T")
		m.players[0].position = Vector3(2, 0, 8)
		reward_is(r, .01, "opponent forced off T")
		match outcome:
			"TIN", "OUT": m.fault(outcome)
			"double":
				m.last = 0
				m.ball._flight.bounces = 2
				m.double_bounce(Vector3.ZERO)
			"win": m.finish(1, "WINNER")
			"let": m.finish(-1, "LET")
		check(r.call("terminal") == true, "POINT_OVER " + outcome)
		reward_is(r, 1 if outcome == "win" else 0 if outcome == "let" else -1.1, outcome)
		reward_is(r, 0, "terminal paid twice")
		m.free()


func frame(data: Dictionary, ticks: int, reset: bool = false) -> void:
	check(data.has("obs") and data.get("info", {}).get("ticks", -1) == ticks, "frame tick %d" % ticks)
	bounded(PackedFloat32Array(data.obs))
	if not reset:
		check((data.reward is float or data.reward is int) and is_finite(data.reward), "step reward")
		check(data.terminated is bool and data.truncated is bool and not (data.terminated and data.truncated),
				"step flags")


func cycles() -> void:
	var runner := module(4)
	var trace: Array[String] = []
	var action := PackedFloat32Array([0, 0, 0, 0, 0, -1, 0, 0])
	check(runner.call("step", action).has("error"), "step before reset")
	for trial: int in 2:
		var data: Dictionary = runner.call("reset", 42)
		frame(data, 0, true)
		var m: MatchManager = runner.get("manager") as MatchManager
		check(m.remote_input and not m.replica and m.cpu[0] != null and m.cpu[1] == null
				and m.rules.server == 1 and m.ball.heat == 0, "offline authority and seats")
		check(is_equal_approx(m.players[1].speed, 5.2) and is_equal_approx(m.players[0].speed, 4.2),
				"Main.gd profile speeds")
		var flew := false
		var result: Array[String] = [JSON.stringify(data)]
		for j: int in 100:
			action[4] = 1 if j == 0 else 0
			data = runner.call("step", action)
			var done: bool = data.terminated or data.truncated
			var ticks: int = data.info.ticks
			check(ticks > j*8 and ticks <= (j+1)*8, "tick budget")
			frame(data, ticks if done else (j+1)*8)
			result.append(JSON.stringify(data))
			if j == 1:
				check(m.release_queued and m.serve_phase == SquashPlayer.ServePhase.SERVE_WINDUP,
						"quick release locked during windup")
			flew = flew or (m.ball.active and m.ball.velocity.length() > 1 and m.ball.heat > 0)
			if done:
				check(m.state == S.POINT_OVER and data.terminated, "point should terminate")
				check(runner.call("step", action).has("error"), "post-terminal step")
				break
		check(flew, "expected real service and flight")
		if trial == 0:
			trace = result
		else:
			check(trace == result, "same seed and actions changed the trace")
	var idle: Dictionary = runner.call("reset", 42)
	action.fill(0)
	for j: int in 450:
		idle = runner.call("step", action)
		if idle.terminated or idle.truncated:
			break
	frame(idle, 3600)
	check(idle.truncated and not idle.terminated, "idle timeout")
	check(runner.call("step", action).has("error"), "step after timeout")
	var other: Dictionary = runner.call("reset", 43)
	frame(other, 0, true)
	check(other.obs[24] == 0, "odd seed CPU serve")
	runner.call("close")
	runner.call("close")


func protocol() -> void:
	var server := module(5)
	var hello: Dictionary = server.call("handle", {"op":"hello"})
	check(hello.get("v") == 1 and hello.get("obs_size") == 40 and hello.get("action_size") == 8,
			"hello dimensions")
	var step := {"op":"step", "action":[0,0,0,0,0,0,0,0]}
	check(server.call("handle", step).has("error"), "reset required")
	frame(server.call("handle", {"op":"reset", "seed":42.0}), 0, true)
	for bad: Dictionary in [{}, {"op":"other"}, {"op":"reset","seed":-1}, {"op":"reset","seed":.5},
			{"op":"step","action":[1]}, {"op":"step","action":[0,0,0,0,0,0,0,NAN]},
			{"op":"step","action":[0,0,0,0,0,0,0,"0"]}]:
		check(server.call("handle", bad).has("error"), "invalid request accepted")
	frame(server.call("handle", step), 8)
	check(server.call("handle", {"op":"close"}).get("ok") == true, "close handshake")
	server.call("close")


func policy_check() -> void:
	var policy := module(9)
	check(policy is SquashAIController, "controller must fit MatchManager.cpu")
	var path := "user://ml-test-%d.json" % OS.get_process_id()
	var layers: Array[Dictionary] = []
	for size: Vector2i in [Vector2i(40,32), Vector2i(32,32), Vector2i(32,8)]:
		var rows: Array[Array] = []
		var bias: Array[float] = []
		for row: int in size.y:
			var weights: Array[float] = []
			weights.resize(size.x)
			weights.fill(0.0)
			weights[0] = 1.0 if row == 0 else 0.0
			rows.append(weights)
			bias.append(2.0 if row == 1 and size.y == 8 else 0.0)
		layers.append({"w":rows, "b":bias})
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_string(JSON.stringify({"layers":layers}))
	file.close()
	check(policy.call("load_policy", path) == true, "valid weights rejected")
	var m := fixture()
	var obs: PackedFloat32Array = module(1).call("build", m, 1)
	var output: PackedFloat32Array = policy.call("predict", obs)
	check(output.size() == 8 and is_equal_approx(output[0], tanh(tanh(obs[0]))) and output[1] == 1,
			"tanh hidden layers and clipped mean")
	policy.call("reset")
	policy.call("think", m, m.players[1], SquashBall.DT)
	check(m.players[1].controls.move_dir.is_equal_approx(Vector2(output[0], 1).normalized()),
			"policy drives real controls")
	m.free()
	file = FileAccess.open(path, FileAccess.WRITE)
	file.store_string('{"layers":[]}')
	file.close()
	check(policy.call("load_policy", path) == false, "invalid weights")
	DirAccess.remove_absolute(ProjectSettings.globalize_path(path))


func run() -> void:
	var initial_orphans := Node.get_orphan_node_ids().size()
	var initial_children := root.get_child_count()
	var required := OS.get_environment("ML_STAGE")
	if not required.is_empty():
		check(required.is_valid_int() and int(required) in range(10), "invalid gate stage")
		stage = int(required)
	else:
		for i: int in FILES.size():
			if FILES[i] != "" and FileAccess.file_exists(DIR + FILES[i] + ".gd"):
				stage = i+1
	for i: int in FILES.size():
		if FILES[i] == "":
			continue
		var path := DIR + FILES[i] + ".gd"
		check(FileAccess.file_exists(path) == (i < stage), "wrong stage or missing " + path)
		if i < stage and FileAccess.file_exists(path):
			var source: Script = load(path) as Script
			check(source != null and source.can_instantiate(), "compile " + path)
	if failed:
		quit(1)
		return
	var log_capture := ErrorCapture.new()
	OS.add_logger(log_capture)
	var first := native_serve()
	check(first == native_serve(), "seeded native serve drift")
	var m := fixture()
	check(m.server == m.players[1] and m.rules.box == 1 and m.state == S.SERVE_SETUP, "live fixture")
	check(m.serve_phase == SquashPlayer.ServePhase.SERVE_READY and m.ball.heat == 0
			and is_equal_approx(SquashBall.DT, 1.0/240), "native reset and timebase")
	if stage >= 1:
		observations(m)
	m.free()
	if stage >= 2:
		m = fixture()
		actions(m)
		m.free()
	if stage >= 3:
		rewards()
	if stage >= 4:
		cycles()
	if stage >= 5:
		protocol()
	if stage >= 9:
		policy_check()
	OS.remove_logger(log_capture)
	check(not log_capture.seen, "engine or script error during test")
	check(root.get_child_count() == initial_children, "subtree leaked")
	check(Node.get_orphan_node_ids().size() == initial_orphans, "orphan node leak")
	if not failed:
		print("ML_BRIDGE_OK stage=", stage)
	quit(1 if failed else 0)

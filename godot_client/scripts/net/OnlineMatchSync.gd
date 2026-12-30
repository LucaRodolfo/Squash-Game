class_name OnlineMatchSync
extends Node

const Phase = SquashPlayer.ServePhase
# A snapshot may overtake a reliable phase event on either transport.
# Associate it with the last setup/windup/toss/strike in the ordered stream.
const SERVE_SEQUENCE := 58
var serve_sequence: int
var windup_seconds: float
var pending_events: Array[Array] = []
var game: MatchManager
var replay: Node
var remote_replay: bool
var host: bool
var tick: int
var received_tick: int = -1
var heat_tick: int = -1
var minimum_snapshot: int
var accumulator: float
var remote: PlayerInputChannel
var data := PackedFloat32Array()
var serve_input_locked: bool
var input_packet := PackedFloat32Array()
var target := PackedFloat32Array()
var input_edges := PackedInt32Array()
var received_edges := PackedInt32Array()
var last_input_at: int

func attach(manager: MatchManager, replay_system: Node = null) -> void:
	game = manager
	host = NetworkManager.instance.is_host()
	replay = replay_system
	if replay:
		replay.network_guest = not host
		if host:
			replay.playback_started.connect(func() -> void: send_event("replay_start",[]))
			replay.playback_finished.connect(func() -> void: send_event("replay_stop",[]))
		else:
			replay.skip_requested.connect(func() -> void: NetworkManager.instance.match_action.rpc_id(1,"replay_skip"))
	NetworkManager.instance.match_node = self
	process_physics_priority = 100
	data.resize(SERVE_SEQUENCE+1)
	input_packet.resize(15)
	input_edges.resize(5)
	received_edges.resize(5)
	if host:
		remote = game.players[1].controls
		game.remote_input = true
		game.score_changed.connect(func(_p: Array[int], _g: Array[int]) -> void: send_event("score", [game.rules.points,game.rules.games,game.rules.history,game.rules.server,game.rules.finished,game.tally,game.rallies,game.longest,game.lets,game.peak,game.live_time]))
		game.state_changed.connect(func(s: int) -> void: send_event("state", [s]))
		game.server_changed.connect(send_ready)
		game.serve_phase_changed.connect(send_phase)
		send_ready(game.rules.server,game.rules.box)
		game.rally_callout.connect(func(message: String) -> void: send_event("call", [message]))
		game.game_ended.connect(func(i: int) -> void: send_event("game", [i]))
		game.match_ended.connect(func(i: int) -> void: send_event("match", [i]))
		for player: SquashPlayer in game.players:
			player.ball_struck.connect(func(i: int,k: int,v: float,f: bool) -> void: send_event("strike", [i,k,v,f,game.ball.heat]))
			player.contact_display.connect(func(quality: float, origin: Vector3, outgoing: Vector3) -> void: send_event("contact",[player.player_id,quality,origin,outgoing,player.wall_pressure,player.volley_boost,player.plant_time]))
		game.ball.hit_front_wall.connect(func(pos: Vector3,v: float) -> void: send_event("front", [pos,v]))
		game.ball.hit_side_wall.connect(func(pos: Vector3,s: int,v: float) -> void: send_event("side", [pos,s,v]))
		game.ball.hit_back_wall.connect(func(pos: Vector3,v: float) -> void: send_event("back", [pos,v]))
		game.ball.bounced_floor.connect(func(pos: Vector3,n: int,v: float) -> void: send_event("floor", [pos,n,v]))
		game.ball.hit_tin.connect(func(pos: Vector3) -> void: send_event("tin", [pos]))
		game.ball.went_out.connect(func(pos: Vector3,w: String) -> void: send_event("out", [pos,w]))
		game.ball.rolling_nick_triggered.connect(func(pos: Vector3) -> void: send_event("nick", [pos]))
	else:
		game.replica = true
		game.set_physics_process(false)
		game.ball.authoritative = false
		game.ball.set_physics_process(false)

func send_ready(index: int, box: int) -> void:
	serve_sequence += 1
	send_event("serve",[index,box,game.rules.points,game.rules.games,game.rules.history,
		game.rules.choice,game.rules.interval,game.players[0].position,game.players[1].position,serve_sequence,game.serve_roll])

func send_phase(phase: Phase) -> void:
	var ball := game.ball
	match phase:
		Phase.SERVE_WINDUP:
			serve_sequence += 1
			send_event("windup",[serve_sequence,game.windup_duration()])
		Phase.SERVE_TOSS:
			serve_sequence += 1
			send_event("toss",[serve_sequence,game.server.position,ball.release_point,ball.contact_point,
				ball.serve_toss_duration,ball.serve_toss_height])
		Phase.SERVE_STRIKE:
			serve_sequence += 1
			send_event("serve_strike",[serve_sequence,ball.position,ball.velocity,ball.heat])

func send_event(kind: String, args: Array) -> void:
	if NetworkManager.instance.guest != 0:
		NetworkManager.instance.match_event.rpc_id(NetworkManager.instance.guest,NetworkManager.instance.match_epoch,tick,kind,args)

func _physics_process(dt: float) -> void:
	if NetworkManager.instance.state != NetworkManager.State.IN_MATCH:
		return
	if (is_instance_valid(replay) and replay.active) or remote_replay:
		return
	if host:
		if Time.get_ticks_msec() - last_input_at > 300:
			remote.move_dir = Vector2.ZERO
			remote.swing_held = false
			remote.lunge_held = false
			remote.shuffle = false
		remote.swing_pressed = false
		remote.swing_released = false
		remote.lunge_triggered = false
		remote.dive_triggered = false
		remote.extra_effort_triggered = false
	else:
		var p: SquashPlayer = game.players[1]
		var c: PlayerInputChannel = p.controls
		c.serving = game.state == MatchManager.State.SERVE_SETUP and game.rules.server == 1
		c.poll()
		c.steer(p.position,p.face,dt)
		# Monotonic edge counters repeat in every packet so an isolated lost
		# datagram cannot erase a swing release, dive, or lunge.
		input_edges[0] += int(c.swing_pressed)
		input_edges[1] += int(c.swing_released)
		input_edges[2] += int(c.lunge_triggered)
		input_edges[3] += int(c.dive_triggered)
		input_edges[4] += int(c.extra_effort_triggered)
		# Repeat release aim with the edge counter until the host takes over.
		if not c.serving:
			serve_input_locked = false
		if not serve_input_locked:
			input_packet[2] = c.aim_dir.x
			input_packet[3] = c.aim_dir.y
			input_packet[4] = c.shot_type
			input_packet[11] = c.target.x
			input_packet[12] = c.target.y
			input_packet[13] = c.target.z
			serve_input_locked = c.serving and c.swing_released
		advance_serve(dt)
		present(dt)
	accumulator += dt / maxf(0.01,Engine.time_scale)
	if accumulator < 1.0 / 60.0:
		return
	accumulator = 0.0
	tick += 1
	if host:
		snapshot()
	else:
		var c: PlayerInputChannel = game.players[1].controls
		input_packet[0] = c.move_dir.x
		input_packet[1] = c.move_dir.y
		input_packet[5] = int(c.shuffle) | (int(c.swing_held)<<1) | (int(c.lunge_held)<<2)
		for i: int in 5:
			input_packet[6+i] = input_edges[i]
		input_packet[14] = c.style
		NetworkManager.instance.player_input.rpc_id(1,NetworkManager.instance.match_epoch,tick,input_packet)

func receive_input(seq: int, values: PackedFloat32Array) -> void:
	if not host or seq <= received_tick or values.size() != 15:
		return
	for i: int in 11:
		if not is_finite(values[i]):
			return
	received_tick = seq
	last_input_at = Time.get_ticks_msec()
	remote.move_dir = Vector2(values[0],values[1]).limit_length()
	remote.aim_dir = Vector2(values[2],values[3]).limit_length()
	remote.shot_type = int(clampf(values[4],0,3))
	remote.style = int(clampf(values[14],0,3)) if is_finite(values[14]) else 0
	var held: int = int(clampf(values[5],0,7))
	remote.shuffle = bool(held & 1)
	remote.swing_held = bool(held & 2)
	remote.lunge_held = bool(held & 4)
	remote.sprint_held = not remote.shuffle
	remote.swing_pressed = remote.swing_pressed or values[6]>received_edges[0]
	remote.swing_released = remote.swing_released or values[7]>received_edges[1]
	remote.lunge_triggered = remote.lunge_triggered or values[8]>received_edges[2]
	remote.dive_triggered = remote.dive_triggered or values[9]>received_edges[3]
	remote.extra_effort_triggered = remote.extra_effort_triggered or values[10]>received_edges[4]
	for i: int in 5:
		received_edges[i] = maxi(received_edges[i],int(clampf(values[6+i],0,16777215)))
	var aim: Vector3 = Vector3(values[11],values[12],values[13])
	remote.target = aim.clamp(Vector3(-3.18,0,0),Vector3(3.18,5.59,9.75)) if aim.is_finite() else Vector3.INF

func snapshot() -> void:
	var b: SquashBall = game.ball
	for j: int in 3:
		data[j] = b.position[j]
		data[3+j] = b.velocity[j]
	data[6] = b.heat
	data[SERVE_SEQUENCE] = serve_sequence
	# A negative value is a
	# rolling ball, with the remaining nick time following the flag.
	data[7] = -1.0-b._flight.nick_left if b.active and b._flight.resting else float(b.active)
	data[8] = game.state
	data[9] = game.rules.server
	data[10] = game.rules.box
	data[11] = game.elapsed
	data[12] = game.marker
	data[13] = game.zone
	data[14] = int(game.power)
	data[15] = int(game.stopped)
	data[16] = game.hits
	data[17] = game.speed
	data[18] = game.ball.bounce_count
	data[19] = int(game.ball.reached_front)
	for i: int in 2:
		var p: SquashPlayer = game.players[i]
		var o: int = 20 + i*19
		data[o] = p.position.x
		data[o+1] = p.position.z
		data[o+2] = p.velocity.x
		data[o+3] = p.velocity.y
		data[o+4] = p.face
		data[o+5] = p.stamina
		data[o+6] = p.state
		data[o+7] = p.swing
		data[o+8] = p.dive
		data[o+9] = p.kind
		data[o+10] = p.effort
		data[o+11] = p.cut
		# The low two bits are unchanged. Pack the host's plant timer in milliseconds.
		data[o+12] = int(p.shuffled) | (int(p.regenerating)<<1) | (roundi(p.plant_time*1000)<<2)
		data[o+13] = int(p.lunging)
		data[o+14] = p.heading.x
		data[o+15] = p.heading.y
		data[o+16] = p.style
		data[o+17] = p.controls.aim_dir.x
		data[o+18] = p.controls.aim_dir.y
	NetworkManager.instance.match_snapshot.rpc_id(NetworkManager.instance.guest,NetworkManager.instance.match_epoch,tick,data)

func receive_snapshot(seq: int, values: PackedFloat32Array) -> void:
	if host or seq <= received_tick or seq < minimum_snapshot or values.size() != data.size():
		return
	received_tick = seq
	target = values

func present(dt: float) -> void:
	if target.size()!=data.size() or int(target[SERVE_SEQUENCE])!=serve_sequence:
		return
	var weight: float = 1.0-exp(-30.0*dt)
	var b: SquashBall = game.ball
	var pos := Vector3(target[0],target[1],target[2])
	var setup := game.state==MatchManager.State.SERVE_SETUP
	if not setup:
		b.position = pos if b.position.distance_to(pos)>1.2 else b.position.lerp(pos,weight)
		b._flight.p = b.position
		b._flight.v = Vector3(target[3],target[4],target[5])
	if received_tick>heat_tick:
		b.heat = target[6]
		b._flight.heat = b.heat
	b.active = bool(target[7])
	b._flight.resting = target[7]<0
	b._flight.nick_left = maxf(0.0,-1.0-target[7])
	game.state = int(target[8]) as MatchManager.State
	game.rules.server = int(target[9])
	game.rules.box = int(target[10])
	game.elapsed = target[11]
	game.marker = target[12]
	game.zone = target[13]
	game.power = bool(target[14])
	game.stopped = bool(target[15])
	game.hits = int(target[16])
	game.speed = target[17]
	b._flight.bounces = int(target[18])
	b._flight.front = bool(target[19])
	for i: int in 2:
		var p: SquashPlayer = game.players[i]
		var o: int = 20+i*19
		var ppos := Vector3(target[o],0,target[o+1])
		if setup and p==game.server and game.serve_phase==Phase.SERVE_TOSS:
			ppos = p.position
		elif i == 1 and target[o+8]<0:
			var delta: Vector2 = p.controls.move_dir * p.speed * dt
			var predicted: Vector2 = p.clamp_point(p.flat(p.position)+delta)
			p.position = Vector3(predicted.x,0,predicted.y)
		# During a locked dive, pose, facing and root belong to the same tick.
		var diving := target[o+8]>=0
		p.position = ppos if diving or p.position.distance_to(ppos)>1.0 else p.position.lerp(ppos,weight)
		p.velocity = Vector2(target[o+2],target[o+3])
		p.face = target[o+4] if diving else lerp_angle(p.face,target[o+4],weight)
		p.stamina = target[o+5]
		p.state = int(target[o+6]) as SquashPlayer.State
		p.swing = target[o+7]
		p.dive = target[o+8]
		p.kind = int(target[o+9])
		p.effort = target[o+10]
		p.cut = target[o+11]
		var flags := int(target[o+12])
		p.shuffled = bool(flags & 1)
		p.plant_time = clampi(flags>>2,0,250)*.001
		p.regenerating = game.live() and bool(flags & 2)
		p.lunging = bool(target[o+13])
		p.heading = Vector2(target[o+14],target[o+15])
		p.style = int(target[o+16])
		if i==0:
			p.controls.aim_dir = Vector2(target[o+17],target[o+18])

	if setup:
		b.follow_hand()

# Run the held pose and the analytic toss locally, even between snapshots.
# If reliable packets bunch up, keep contact, impact and score in order
# behind the visible preparation instead of skipping straight to flight.
func advance_serve(dt: float) -> void:
	var p := game.server
	match game.serve_phase:
		Phase.SERVE_WINDUP:
			p.serve_progress = minf(1,p.serve_progress+dt/windup_seconds)
		Phase.SERVE_TOSS:
			game.advance_toss(dt)
		Phase.SERVE_STRIKE, Phase.SERVE_RECOVERY:
			game.advance_finish(dt)
	while not pending_events.is_empty() and not wait_for_pose(pending_events[0][1]):
		var event: Array = pending_events.pop_front()
		apply_event(event[0],event[1],event[2])

func wait_for_pose(kind: String) -> bool:
	return game.server.serve_progress<1 and ((kind=="toss" and game.serve_phase==Phase.SERVE_WINDUP)
		or (kind=="serve_strike" and game.serve_phase==Phase.SERVE_TOSS))

func receive_event(seq: int, kind: String, a: Array) -> void:
	if not pending_events.is_empty() or wait_for_pose(kind):
		pending_events.append([seq,kind,a])
	else:
		apply_event(seq,kind,a)

func apply_event(seq: int, kind: String, a: Array) -> void:
	if kind in ["state","serve","replay_start","replay_stop"]:
		minimum_snapshot = maxi(minimum_snapshot,seq+1)
		if received_tick < minimum_snapshot:
			target.clear()
	match kind:
		"replay_start":
			remote_replay = true
			if is_instance_valid(replay):
				replay.start()
		"replay_stop":
			remote_replay = false
			if is_instance_valid(replay):
				replay.stop()
		"score":
			game.rules.points.assign(a[0])
			game.rules.games.assign(a[1])
			game.rules.history.assign(a[2])
			game.rules.server = a[3]
			game.rules.finished = a[4]
			game.tally.assign(a[5])
			game.rallies = a[6]
			game.longest = a[7]
			game.lets = a[8]
			game.peak = a[9]
			game.live_time = a[10]
			game.score_changed.emit(game.rules.points,game.rules.games)
		"state": game.change(a[0])
		"serve":
			serve_input_locked = false
			serve_sequence = a[9]
			game.serve_roll = a[10] if a.size()>10 else -1.0
			game.toss = -1
			for i: int in 2:
				var p := game.players[i]
				p.position = a[7+i]
				p.velocity = Vector2.ZERO
				p.reset_physics_interpolation()
			game.rules.server = a[0]
			game.rules.box = a[1]
			if game.rules.server==1 and game.players[1].controls.swing_held:
				var guest := game.players[1]
				guest.controls.yaw = atan2(-guest.position.x,guest.position.z)
				guest.controls.target = Vector3.INF
			game.last = a[0]
			game.rules.points.assign(a[2])
			game.rules.games.assign(a[3])
			game.rules.history.assign(a[4])
			game.rules.choice = a[5]
			game.rules.interval = a[6]
			game.ready_serve()
			game.server_changed.emit(a[0],a[1])
		"windup":
			serve_sequence = a[0]
			windup_seconds = a[1]
			game.set_serve_phase(Phase.SERVE_WINDUP)
		"toss":
			serve_sequence = a[0]
			game.server.position = a[1]
			game.server.velocity = Vector2.ZERO
			game.ball.release_serve(a[3])
			game.ball.release_point = a[2]
			game.ball.sample_toss(0)
			game.ball.serve_toss_duration = a[4]
			game.ball.serve_toss_height = a[5]
			game.toss = 0
			game.set_serve_phase(Phase.SERVE_TOSS)
		"serve_strike":
			serve_sequence = a[0]
			if a.size()>3:
				game.ball.heat = a[3]
				heat_tick = seq
			game.ball.launch(a[1],a[2])
			game.ball._flight.serve_roll = game.serve_roll
			game.set_serve_phase(Phase.SERVE_STRIKE)
		"call": game.rally_callout.emit(a[0])
		"game": game.game_ended.emit(a[0])
		"match": game.match_ended.emit(a[0])
		"strike":
			# Capture the host temperature on the exact replay contact frame,
			# even when the next unreliable flight snapshot has not arrived.
			if a.size()>4 and received_tick<=seq:
				game.ball.heat = a[4]
				game.ball._flight.heat = game.ball.heat
				heat_tick = seq
			game.players[a[0]].ball_struck.emit(a[0],a[1],a[2],a[3])
		"contact":
			var striker := game.players[a[0]]
			if a.size()>=7:
				striker.wall_pressure = a[4]
				striker.volley_boost = a[5]
				striker.plant_time = a[6]
			striker.contact_display.emit(a[1],a[2],a[3])
		"front": game.ball.hit_front_wall.emit(a[0],a[1])
		"side": game.ball.hit_side_wall.emit(a[0],a[1],a[2])
		"back": game.ball.hit_back_wall.emit(a[0],a[1])
		"floor": game.ball.bounced_floor.emit(a[0],a[1],a[2])
		"tin": game.ball.hit_tin.emit(a[0])
		"out": game.ball.went_out.emit(a[0],a[1])
		"nick": game.ball.rolling_nick_triggered.emit(a[0])





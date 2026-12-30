extends SceneTree

const PORT: int = 28751
var net: NetworkManager
var game: MatchManager
var sync: OnlineMatchSync
const App = preload("res://scripts/Main.gd")
var app: App
var swing_seen: bool
var nick_events: int
var nick_point: Vector3
var guest_rng: int
var match_count: int
var failed: bool
var child: bool
var child_pid: int = -1
var offline_pid: int = -1
var rejected_pid: int = -1

func _initialize() -> void:
	run.call_deferred()

func check(ok: bool, message: String) -> void:
	if not ok:
		failed = true
		printerr("FAIL ", message)

func wait_state(wanted: NetworkManager.State, seconds: float = 8.0) -> bool:
	var deadline: int = Time.get_ticks_msec() + int(seconds*1000)
	while net.state != wanted and Time.get_ticks_msec() < deadline:
		await process_frame
	return net.state == wanted

func make_match() -> void:
	match_count += 1
	game = app.manager
	sync = net.match_node as OnlineMatchSync
	check(Engine.time_scale == 1.0, "normal online speed on both peers and rematch")
	check(game.ball.heat==0,"cold network start or rematch")
	check(game.ball.authoritative==sync.host,"only host simulates nicks")
	if match_count==1:
		game.ball.rolling_nick_triggered.connect(observe_nick)
		if child:
			guest_rng = game.ball._nick_rng.state
			game.ball.nick_rng_override = 1.0

func observe_nick(pos: Vector3) -> void:
	nick_events += 1
	nick_point = pos

func observe_swing() -> void:
	if is_instance_valid(game) and game.players[1].swing >= 0.0:
		swing_seen = true
func wait_rematch() -> bool:
	var deadline: int = Time.get_ticks_msec()+8000
	while match_count < 2 and Time.get_ticks_msec()<deadline:
		await process_frame
	return match_count == 2

# On the rematch serve once from each peer. The P2 tap travels over the
# existing guest edge counter, and the host still owns the launch.
func check_serve(index: int,box: int) -> void:
	const Phase = SquashPlayer.ServePhase
	if not child:
		game.rules.reset(index,3)
		game.setup()
		if box!=game.rules.box:
			game.switch_box()
	var deadline := Time.get_ticks_msec()+5000
	var phases: Array[int] = []
	var windup := 0.0
	var toss_time := 0.0
	var tapped := false
	var ready_time := 0.0
	while Time.get_ticks_msec()<deadline:
		await physics_frame
		check(Engine.time_scale == 1.0, "online serve clock")
		if game.rules.server!=index or game.rules.box!=box:
			continue
		var p := game.players[index]
		var b := game.ball
		var phase := game.serve_phase
		if phases.is_empty() or phases.back()!=phase:
			phases.append(phase)
		if phase==Phase.SERVE_READY:
			ready_time += p.get_physics_process_delta_time()
		if ready_time>.12 and not tapped and child==(index==1):
			tapped = true
			if child:
				sync.input_edges[1] += 1
			else:
				p.controls.swing_released = true
				game.service(p,SquashBall.DT)
				p.controls.swing_released = false
		if phase in [Phase.SERVE_READY,Phase.SERVE_WINDUP]:
			check(not b.active and b.global_position.distance_to(p.serve_socket.global_position)<.05,"network hand lock")
			if phase==Phase.SERVE_WINDUP:
				windup += p.get_physics_process_delta_time()
		elif phase==Phase.SERVE_TOSS:
			toss_time += p.get_physics_process_delta_time()
			check(not b.active and b.held_socket==null and b.position.is_finite(),"network toss")
		elif phase==Phase.SERVE_STRIKE:
			check(b.active and b.velocity.is_finite() and b.velocity.z<0,"network launch")
			break
	check(phases==[Phase.SERVE_READY,Phase.SERVE_WINDUP,Phase.SERVE_TOSS,Phase.SERVE_STRIKE],"network phase order "+str(phases))
	check(windup>.50 and toss_time>.32,"network telegraph duration")
	print("Network serve P",index+1," box ",box," windup ",windup," toss ",toss_time)

# Deliver the flight snapshot first, then bunch the reliable events into
# one frame. The guest must still draw the complete load and toss.
func check_bunched_serve() -> void:
	const Phase = SquashPlayer.ServePhase
	var scene := Node3D.new()
	root.add_child(scene)
	var sim := MatchManager.new()
	scene.add_child(sim)
	var ball := SquashBall.new()
	scene.add_child(ball)
	var pair: Array[SquashPlayer] = []
	for i: int in 2:
		var p := preload("res://scenes/player/SquashPlayer.tscn").instantiate() as SquashPlayer
		p.player_id = i
		(p.get_node("CharacterRig") as CharacterRig).girl = i==1
		p.ball = ball
		scene.add_child(p)
		pair.append(p)
	sim.start(ball,pair,0,3)
	var guest := OnlineMatchSync.new()
	scene.add_child(guest)
	guest.game = sim
	guest.data.resize(guest.SERVE_SEQUENCE+1)
	var snapshot := guest.data.duplicate()
	snapshot[6] = .8 * .33
	snapshot[7] = 1
	snapshot[8] = MatchManager.State.SERVE_LIVE
	snapshot[25] = 1.25
	snapshot[32] = 2 | (121<<2)
	snapshot[44] = 2.75
	snapshot[guest.SERVE_SEQUENCE] = 3
	guest.receive_snapshot(6,snapshot)
	var contact := sim.server.serve_contact()
	guest.receive_event(1,"windup",[1,.55])
	guest.receive_event(2,"toss",[2,sim.server.position,ball.position,contact,.36,.16])
	guest.receive_event(3,"serve_strike",[3,contact,Vector3.FORWARD*18,ball.heat_gain_good])
	guest.receive_event(3,"state",[MatchManager.State.SERVE_LIVE])
	guest.present(.016)
	check(not ball.active and sim.serve_phase==Phase.SERVE_WINDUP,"early flight held behind windup")
	guest.advance_serve(.56)
	guest.present(.016)
	check(not ball.active and sim.serve_phase==Phase.SERVE_TOSS,"queued toss before strike")
	guest.advance_serve(.18)
	check(not ball.active and ball.position.y>contact.y,"visible arc before queued strike")
	guest.advance_serve(.18)
	check(ball.position==contact and ball.active and sim.live() and guest.pending_events.is_empty(),"queued launch from strings")
	check(ball.velocity==Vector3.FORWARD*18 and ball.heat==ball.heat_gain_good,"locked host launch speed and heat")
	# A newer flight snapshot supplies both meters, recovery cue and trail.
	guest.present(.016)
	check(is_equal_approx(ball.heat,.8*.33) and ball.heat==ball._flight.heat,"host cooldown reaches guest flight")
	check(pair[0].stamina==1.25 and pair[0].regenerating and pair[1].stamina==2.75 and not pair[1].regenerating,"separate guest meters")
	check(pair[0].planted and not pair[1].planted,"guest sees host plant timing")
	guest.apply_event(6,"contact",[1,.8,contact,Vector3.FORWARD*18,.45,.12,.13])
	check(pair[1].planted and pair[1].wall_pressure==.45 and pair[1].volley_boost==.12,"guest contact feedback")
	check_dive_snapshots(guest,pair)
	scene.free()

func check_dive_snapshots(guest: OnlineMatchSync,pair: Array[SquashPlayer]) -> void:
	var seq := 7
	for direction: Vector2 in [Vector2.LEFT,Vector2.RIGHT]:
		for t: float in [.08,.31,.56,.92,1.14]:
			var packet := guest.target.duplicate()
			for i: int in 2:
				var p := pair[i]
				p.serve_phase = SquashPlayer.ServePhase.NONE
				p.controls.move_dir = -direction
				p.dive = t
				var o := 20+i*19
				packet[o] = .4
				packet[o+1] = 5
				packet[o+4] = .25
				packet[o+6] = p.dive_phase()
				packet[o+8] = t
				packet[o+14] = direction.x
				packet[o+15] = direction.y
				p.dive = -1
			guest.receive_snapshot(seq,packet)
			seq += 1
			guest.present(.016)
			for p: SquashPlayer in pair:
				var rig := p.get_node("CharacterRig") as CharacterRig
				var m := rig.modifier
				var s := m.get_skeleton()
				check(p.position.is_equal_approx(Vector3(.4,0,5)) and p.face==.25,"locked dive root")
				check(p.heading==direction and is_equal_approx(p.dive,t) and p.state==p.dive_phase(),"guest phase")
				rig._process(.016)
				rig.tree.advance(.016)
				m._process_modification_with_delta(.016)
				check(m.dive_bounds(s).position.y>=-.00001,"guest floor")
				if t==.31 or t==.56:
					var tip := s.global_transform*s.get_bone_global_pose(m.bones[12])*m.strings_in_hand
					check(p.flat(tip-p.position).dot(direction)>1.1,"remote directional strike")
	print("Both remote rigs verified through four dive phases")

func launch_child(script_name: String, log_path: String, role: String = "") -> int:
	var args := PackedStringArray(["--headless","--quit","--quit-after","0","--log-file",log_path])
	# When run externally against a packaged build, every peer must mount
	# that same pack. The Steam pack intentionally omits the test scripts.
	if OS.has_feature("bageled_steam") or OS.has_feature("bageled_dev"):
		args.append_array(["--main-pack",OS.get_executable_path().get_base_dir().path_join("Bageled.pck")])
	else:
		args.append_array(["--path",ProjectSettings.globalize_path("res://")])
	var suite: String = (get_script() as Script).resource_path.get_base_dir()
	args.append_array(["--script",suite.path_join(script_name)])
	if not role.is_empty():
		args.append_array(["--",role])
	return OS.create_process(OS.get_executable_path(),args,false)

func hard_timeout() -> void:
	printerr("FAIL timeout")
	for pid: int in [child_pid,offline_pid,rejected_pid]:
		if pid>0 and OS.is_process_running(pid):
			OS.kill(pid)
	quit(1)

func run() -> void:
	create_timer(60.0,true,false,true).timeout.connect(hard_timeout)
	net = root.get_node("NetService") as NetworkManager
	child = OS.get_cmdline_user_args().has("guest")
	if OS.get_cmdline_user_args().has("full"):
		net.join_room(ENetTransport.encode_port(PORT),{})
		check(await wait_state(NetworkManager.State.OFFLINE),"full room rejected")
		check(net.status.begins_with("ROOM FULL"),"explicit room-full rejection")
		print("Stage 6A full room ", "FAILED" if failed else "PASSED")
		quit(1 if failed else 0)
		return
	if not child:
		check_bunched_serve()
	app = preload("res://scenes/Main.tscn").instantiate() as App
	app.settings.path = "user://stage6a_%d.cfg"%OS.get_process_id()
	root.add_child(app)
	app.settings.values.replay = true
	app.settings.values.comicLabels = true
	app.settings.values.court = 2
	app.settings.values.bestOf = 3
	app.online(false)
	net.match_started.connect(make_match)
	Engine.physics_ticks_per_second = 120
	if child:
		(app.panel as App.Online).adapter.options.female = true
		(app.panel as App.Online).adapter.open(ENetTransport.encode_port(PORT),false)
		check(await wait_state(NetworkManager.State.IN_LOBBY),"guest connected")
		await create_timer(.5).timeout
		check(net.options.get("court") == 2 and net.options.get("bestOf") == 3,"lobby metadata")
		(app.panel as App.Online).adapter.toggle_ready()
		check(await wait_state(NetworkManager.State.IN_MATCH),"guest start")
		await create_timer(.25).timeout
		var initial: Vector3 = game.players[1].position
		sync.set_physics_process(false)
		for i: int in 60:
			var packet := PackedFloat32Array([1,0,0,0,0,0,0,int(i>=5),0,0,0,INF,INF,INF,0])
			if i != 5: # Drop the first release packet; the next repeats its counter.
				net.player_input.rpc_id(1, net.match_epoch, i+500, packet)
			await create_timer(.016).timeout
			if sync.target.size() == sync.data.size():
				sync.present(.016)
		check(game.players[1].position.distance_to(initial)>.2,"replicated movement")
		sync.tick = 600
		sync.input_edges[1] = 1
		sync.set_physics_process(true)
		var deadline: int = Time.get_ticks_msec()+1000
		while game.ball.velocity.length()<1.0 and Time.get_ticks_msec()<deadline:
			await process_frame
		game.ball.heat_strike(1.0)
		check(is_equal_approx(game.ball.heat,game.ball.heat_gain_great),"host heat and guest cannot heat")
		check(game.ball.active and game.ball.velocity.length()>1.0,"replicated ball flight")
		deadline = Time.get_ticks_msec()+2000
		while not sync.remote_replay and Time.get_ticks_msec()<deadline:
			await process_frame
		check(sync.remote_replay,"replicated replay start")
		check(app.replay_system.active,"guest replay presentation")
		check(game.ball._flight.resting and game.ball._flight.nick_left>0,"replicated rolling flight")
		check(app.hud.burst.text=="GREAT!","reliable contact quality")
		check(not game.players[0].regenerating,"recovery cue clears for replay")
		app.replay_system.request_stop()
		deadline = Time.get_ticks_msec()+3000
		while game.state!=MatchManager.State.MATCH_OVER and Time.get_ticks_msec()<deadline:
			await process_frame
		check(not sync.remote_replay and not app.replay_system.active,"replicated replay skip")
		check(game.rules.points[0]==1,"replicated score")
		check(nick_events==1 and nick_point==Vector3(3.18,.03,4),"one reliable host nick despite guest override")
		check(game.ball._nick_rng.state==guest_rng and not game.ball.is_physics_processing(),"guest never rolls")
		check(game.tally[0].nicks==1,"replicated nick tally")
		print("Guest received ",nick_events," nick at ",nick_point)
		check(game.state==MatchManager.State.MATCH_OVER,"reliable match end")
		app.network_rematch()
		check(await wait_rematch(),"guest rematch started")
		check(game.rules.points==[0,0],"guest clean rematch")
		await check_serve(0,-1)
		await check_serve(1,1)
		await create_timer(.35).timeout
		net.leave_room()
	else:
		(app.panel as App.Online).adapter.open("",true,PORT)
		check(net.state==NetworkManager.State.HOSTING,"host created")
		child_pid = launch_child("test_stage6a_netcode.gd",ProjectSettings.globalize_path("user://6aguest.log"),"guest")
		check(child_pid > 0,"guest process")
		check(await wait_state(NetworkManager.State.IN_LOBBY),"host connected")
		var first_guest: int = net.guest
		var full_log: String = ProjectSettings.globalize_path("user://6afull.log")
		rejected_pid = launch_child("test_stage6a_netcode.gd",full_log,"full")
		var reject_deadline: int = Time.get_ticks_msec()+4000
		while OS.is_process_running(rejected_pid) and Time.get_ticks_msec()<reject_deadline:
			await process_frame
		if OS.is_process_running(rejected_pid):
			OS.kill(rejected_pid)
		var rejected_log: String = FileAccess.get_file_as_string(full_log)
		print(rejected_log)
		check(OS.get_process_exit_code(rejected_pid)==0 and "PASSED" in rejected_log and not ("ERROR" in rejected_log or "WARNING" in rejected_log),"full room connection")
		check(net.guest==first_guest and root.multiplayer.get_peers().size()==1,"one admitted guest")
		(app.panel as App.Online).adapter.toggle_ready()
		check(await wait_state(NetworkManager.State.IN_MATCH),"host start")
		var initial: Vector3 = game.players[1].position
		physics_frame.connect(observe_swing)
		await create_timer(1.1).timeout
		physics_frame.disconnect(observe_swing)
		check(swing_seen,"host received swing")
		check(game.players[1].position.distance_to(initial)>.2,"host movement")
		game.change(MatchManager.State.RALLY)
		game.ball.heat_strike(.9)
		game.ball.launch(Vector3(0,1.5,6),Vector3(0,2,-8))
		var hitter := game.players[0]
		hitter.position = Vector3(0,0,CourtBounds.SHORT_Z)
		hitter.stamina = 1
		hitter.delay = 0
		hitter.contact_display.emit(.9,game.ball.position,game.ball.velocity)
		hitter.ball_struck.emit(0,0,game.ball.velocity.length(),true)
		await create_timer(.25).timeout
		game.ball.nick_rng_override = 0.0
		game.ball.launch(Vector3(3.18,.03,4),Vector3(10,-4,0))
		game.ball._flight.front = true
		game.front = true
		game.serve = false
		await create_timer(.15).timeout
		check(nick_events==1 and game.ball._flight.resting and game.tally[0].nicks==1,"authority nick")
		game.finish(0,"WINNER")
		await process_frame
		await process_frame
		check(app.replay_system.active,"authority replay started")
		var replay_deadline: int = Time.get_ticks_msec()+3000
		while app.replay_system.active and Time.get_ticks_msec()<replay_deadline:
			await process_frame
		check(not app.replay_system.active,"authority replay skipped")
		game.change(MatchManager.State.MATCH_OVER)
		game.match_ended.emit(0)
		app.network_rematch()
		check(await wait_rematch(),"host rematch started")
		check(game.rules.points==[0,0],"host clean rematch")
		await create_timer(.25).timeout
		await check_serve(0,-1)
		await create_timer(.18).timeout
		await check_serve(1,1)
		check(await wait_state(NetworkManager.State.OFFLINE),"disconnect cleanup")
		check(Engine.time_scale==1.0 and root.multiplayer.multiplayer_peer==null,"restored engine and peer")
		await process_frame
		await process_frame
		check(not app.online_match and app.panel.name=="MainMenu" and root.gui_get_focus_owner() in app.panel.nav.active,"opponent left restores menu focus")
		var deadline: int = Time.get_ticks_msec()+5000
		while OS.is_process_running(child_pid) and Time.get_ticks_msec()<deadline:
			await process_frame
		check(OS.get_process_exit_code(child_pid)==0,"guest exit")
	if is_instance_valid(app):
		# Keep the dummy audio mixer running while retiring queued playback resources.
		paused = false
		Engine.time_scale = 1.0
		app.set_process(false)
		app.set_physics_process(false)
		if is_instance_valid(app.world):
			app.world.process_mode = Node.PROCESS_MODE_DISABLED
		app.sound.set_process(false)
		app.soundtrack.stream_paused = false
		app.soundtrack.stop()
		app.soundtrack.stream = null
		for audio: Node in app.sound.get_children():
			if audio is AudioStreamPlayer:
				audio.stream_paused = false
				audio.stop()
				audio.stream = null
		app.sound.fx = null
		app.sound.ui = null
		await create_timer(1.0,true,false,true).timeout
		app.free()
	await create_timer(.35,true,false,true).timeout
	if not child:
		var log: String = FileAccess.get_file_as_string("user://6aguest.log")
		print(log)
		check("Stage 6A PASSED guest" in log and not ("ERROR" in log or "WARNING" in log),"guest diagnostics")
		var offline_log: String = ProjectSettings.globalize_path("user://6aoffline-child.log")
		offline_pid = launch_child("test_stage4_match.gd",offline_log)
		var deadline: int = Time.get_ticks_msec()+25000
		while OS.is_process_running(offline_pid) and Time.get_ticks_msec()<deadline:
			await process_frame
		if OS.is_process_running(offline_pid):
			OS.kill(offline_pid)
			check(false,"offline timeout")
		var exit_code: int = OS.get_process_exit_code(offline_pid)
		var offline: String = FileAccess.get_file_as_string(offline_log)
		print(offline)
		check(exit_code==0 and "Stage 4 PASS" in offline and not ("ERROR" in offline or "WARNING" in offline),"offline regression")
	print("Stage 6A ", "FAILED" if failed else "PASSED", " guest" if child else " host")
	quit(1 if failed else 0)






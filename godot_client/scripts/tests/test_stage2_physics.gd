extends SceneTree

var ball := SquashBall.new()
var bounds := CourtBounds.new()
var failures: int = 0
var events: Array[String] = []
var front_point: Vector3
var front_speed: float
var nick_point: Vector3

func _initialize() -> void:
	ball.hit_front_wall.connect(func(p: Vector3, n: float) -> void:
		front_point = p
		front_speed = n
		events.append("front"))
	ball.hit_side_wall.connect(func(_p: Vector3, side: int, _n: float) -> void:
		events.append("right" if side > 0 else "left"))
	ball.hit_back_wall.connect(func(_p: Vector3, _n: float) -> void: events.append("back"))
	ball.bounced_floor.connect(func(_p: Vector3, count: int, _n: float) -> void: events.append("floor%d" % count))
	ball.double_bounced.connect(func(_p: Vector3) -> void: events.append("double"))
	ball.down_before_front.connect(func(_p: Vector3) -> void: events.append("down"))
	ball.hit_tin.connect(func(_p: Vector3) -> void: events.append("tin"))
	ball.went_out.connect(func(_p: Vector3, wall: String) -> void: events.append("out:" + wall))
	ball.rolling_nick_triggered.connect(func(p: Vector3) -> void:
		nick_point = p
		events.append("nick"))
	_check(ball.heat==0,"cold ball")
	var previous := 0.0
	for grade: float in [.2,.48,.7,.85,.96]:
		ball.heat = 0
		ball.heat_strike(grade)
		_check(ball.heat>previous,"increasing shot heat")
		previous = ball.heat
	ball.heat = .99
	ball.heat_strike(1)
	_check(ball.heat==1,"heat cap")
	_drive()
	_rules()
	_nick()
	_presets()
	ball.free()
	print("Stage 2 physics: %d failures" % failures)
	quit(0 if failures == 0 else 1)

func _check(ok: bool, message: String) -> void:
	if not ok:
		failures += 1
		printerr("FAIL ", message, " ", events)

func _shoot(origin: Vector3, v: Vector3, ticks: int) -> void:
	events.clear()
	# Preserve reference front-wall temperatures at ticks 100 (nick) and 29 (drive).
	ball.heat = .558-.008*SquashBall.DT*(100 if v==ShotPresets.NICK else 29)
	ball.launch(origin, v)
	ball._physics_process(ticks * SquashBall.DT)

func _drive() -> void:
	_shoot(ShotPresets.RAIL, ShotPresets.DRIVE, 0)
	var initial_heat := ball.heat
	var forecast := ball.predict_trajectory(480, SquashBall.DT)
	_check(events.is_empty() and ball.position == ShotPresets.RAIL and ball.velocity == ShotPresets.DRIVE and ball.heat == initial_heat, "prediction changed live state")
	var bounded := true
	var matches := true
	for i: int in 480:
		ball._physics_process(SquashBall.DT)
		bounded = bounded and ball.position == CourtBounds.clamp_to_court(ball.position)
		matches = matches and forecast[i] == ball.position
		if i == 29:
			_check(events == ["front"] and absf(front_speed - 42.220181) < 0.001 and absf(front_point.y - 0.843119) < 0.0001 and absf(ball.velocity.z - 20.900984) < 0.001, "Three.js drive reflection at tick 30")
		if i == 197:
			_check(events == ["front", "floor1", "back", "floor2", "double"], "unstruck drive at tick 198")
	_check(ball.heat==initial_heat,"no impact or idle heating")
	_check(bounded and matches, "swept bounds and prediction")
	_shoot(ShotPresets.RAIL, ShotPresets.DRIVE, 480)
	_check(ball.position == forecast[479], "fixed timestep grouping")
	print("Drive, two bounces, 480 prediction samples and bounds checked")

func _rules() -> void:
	_check(is_equal_approx(CourtBounds.get_side_wall_out_height(4.875), 3.35), "side slope")
	_check(CourtBounds.is_tin_hit(Vector3(0, 0.48, 0.02)), "inclusive tin")
	_shoot(ShotPresets.T, ball.aim_at_point(ShotPresets.T, Vector3(0, 0.25, 0), 15), 150)
	_check(events == ["front", "tin"], "shift T")
	_shoot(Vector3(0, 4.7, 1), Vector3.FORWARD * 30, 15)
	_check(events == ["front", "out:front"], "front out")
	_shoot(Vector3(3, 3, 8), Vector3.RIGHT * 30, 10)
	_check(events == ["right", "out:right"], "side out")
	_shoot(Vector3(-3, 3, 2), Vector3.LEFT * 30, 10)
	_check(events == ["left"], "same height legal forward")
	_shoot(Vector3(0, 2.2, 9), Vector3.BACK * 30, 10)
	_check(events == ["back", "out:back"], "back out")
	_shoot(Vector3(0, 5, 4), Vector3.UP * 30, 10)
	_check(events == ["out:ceiling"], "ceiling out")
	_shoot(Vector3(3, 0.1, 4), Vector3(10, -3, 0), 40)
	_check(events == ["right", "floor1", "down"], "nick disallowed before front")
	print("Tin, out lines, ceiling and front requirement checked")

func _nick() -> void:
	_check(ball.nick_rng_override==-1 and ball.nick_min_chance==.15 and ball.nick_max_chance==.65,"chance defaults")
	ball.nick_rng_override = 0.0
	_check(ball.nick_height_threshold==.05 and ball.nick_min_speed==3 and ball.nick_min_angle==10 and ball.nick_max_angle==45,"nick tuning")
	_check(CourtBounds.is_in_nick_zone(Vector3(3.18,.05,4),"right",ball.nick_height_threshold),"inclusive zone")
	_check(not CourtBounds.is_in_nick_zone(Vector3(3.179,.03,4),"right",ball.nick_height_threshold),"no wall epsilon")
	_shoot(ShotPresets.T,Vector3(5.768586877,1.363610257,-13.779113633),145)
	_check(events==["front","right"],"legacy 8.66 cm shot should rebound")
	var seam := Vector3(CourtBounds.HIGH.x,CourtBounds.LOW.y,4)
	var sharp := Vector3(16,-16,0)
	var edge := Vector3(seam.x,.05,seam.z)
	_check(is_equal_approx(ball.placement_quality(seam,sharp),1.0) and is_zero_approx(ball.placement_quality(edge,sharp)),"placement endpoints")
	_check(ball.placement_quality(seam,Vector3(10,-4,0))>ball.placement_quality(seam,Vector3(5,-1,0)),"sharpness and pace")
	ball.nick_rng_override = .40
	_reject_nick(.05,Vector3(10,-4,0),0,"outer placement fails")
	_shoot(seam,Vector3(10,-4,2),0)
	ball._flight.front = true
	var prediction := ball.predict_trajectory(1,SquashBall.DT)
	ball._physics_process(SquashBall.DT)
	_check(events==["right","nick"] and nick_point==seam and ball.position==prediction[0],"exact seam and prediction")
	_check(ball.velocity.x<0 and ball.velocity.z>0 and ball.velocity.y==0 and ball._flight.resting,"seam roll")
	ball.nick_rng_override = .99
	_shoot(seam,Vector3(10,-4,2),0)
	ball._flight.front = true
	ball._physics_process(SquashBall.DT)
	_check(events==["right","floor1"] and ball.velocity.x<0 and ball.velocity.y>0 and not ball._flight.resting,"failed roll retains normal wall and floor response")
	ball.nick_rng_override = -1
	for roll: float in [0.0,.99]:
		_shoot(seam,Vector3(10,-4,2),0)
		ball._flight.front = true
		ball._flight.serve_roll = roll
		var forecast := ball._flight.copy()
		ball._step(forecast,SquashBall.DT,false)
		ball._physics_process(SquashBall.DT)
		_check(forecast.p==ball.position and forecast.first_bounce==ball._flight.first_bounce
			and events.has("nick")==(roll==0),"reserved serve seam roll")
	_shoot(seam,Vector3(10,-4,2),0)
	ball._flight.front = true
	var rng_state := ball._nick_rng.state
	ball.predict_trajectory(10,SquashBall.DT)
	_check(ball._nick_rng.state==rng_state and events.is_empty(),"forecast never rolls")
	ball._physics_process(SquashBall.DT)
	_check(ball._nick_rng.state!=rng_state,"live authority rolls")
	ball.nick_rng_override = 0.0
	_shoot(Vector3(0,.04,9.72),Vector3(2,-3,8),0)
	ball._flight.front = true
	ball._physics_process(SquashBall.DT)
	_check(events==["back","nick"] and ball.velocity.z<0,"back seam")
	for h: float in [.0501,.10,.12,.15]:
		_reject_nick(h,Vector3(10,-4,0),0,"low drive")
	_reject_nick(.03,Vector3(10,-4,0),1,"post-bounce seam")
	_reject_nick(.03,Vector3(2.5,-1,0),0,"slow graze")
	_reject_nick(.03,Vector3(1,-1,16),0,"shallow rail")
	_reject_nick(.03,Vector3(10,-12,0),0,"steep descent")
	_reject_nick(.03,Vector3(10,4,0),0,"ascending")
	_shoot(Vector3(0,.03,.02),Vector3(0,-4,-10),0)
	ball._flight.front = true
	ball._physics_process(SquashBall.DT)
	_check(not events.has("nick"),"front seam excluded")
	_shoot(ShotPresets.T, ShotPresets.NICK, 145)
	_check(events == ["front", "right", "nick"] and nick_point.distance_to(Vector3(3.18, 0.034937, 1.279858)) < 0.0002, "Stage 2 nick contact")
	_check(ball.velocity.distance_to(Vector3(-2.920639, 0, 4.134377)) < 0.001 and ball.velocity.y == 0 and ball.bounce_count == 1, "nick velocity")
	ball._physics_process(131 * SquashBall.DT)
	_check(ball.bounce_count == 1, "premature nick end")
	ball._physics_process(SquashBall.DT)
	_check(events == ["front", "right", "nick", "floor2", "double"], "nick end")
	print("Nick seam, placement, forced success/failure and roll window checked, chance ",ball.nick_min_chance," to ",ball.nick_max_chance)

func _reject_nick(y: float, v: Vector3, prior: int, label: String) -> void:
	_shoot(Vector3(3.18,y,4),v,0)
	ball._flight.front = true
	ball._flight.bounces = prior
	ball._physics_process(SquashBall.DT)
	_check(events[0]=="right" and not events.has("nick") and ball._flight.nick_left==0 and ball.velocity.x<0,label)

func _presets() -> void:
	_shoot(ShotPresets.T, ShotPresets.BOAST, 180)
	_check(events.slice(0, 2) == ["right", "front"], "two-wall boast")
	for v: Vector3 in [ShotPresets.DROP, ShotPresets.CROSS, ShotPresets.LOB]:
		_shoot(ShotPresets.T, v, 720)
		_check(events[0] == "front" and ball.reached_front and events.has("floor1"), "legal preset " + str(v))
	ball.reset_ball(ShotPresets.T)
	_check(not ball.active and ball.bounce_count == 0 and ball.velocity == Vector3.ZERO, "reset")
	print("Shot presets and reset checked")

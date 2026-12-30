class_name TutorialDirector
extends Node

@export_range(.1,1,.01) var tutorial_hit_time_scale: float = .65
@export_range(.1,1,.01) var tutorial_contact_slowmo_scale: float = .42
@export_range(1,30,.5) var tutorial_slowmo_blend_speed: float = 10.0
@export_range(.4,1,.01) var tutorial_feed_speed_mult: float = .65
@export_range(0,.5,.01) var tutorial_shot_check_forgiveness: float = .20

signal checked
const State = MatchManager.State
const Shot = PlayerInputChannel.Shot
const TRACK := "GAMEPLAY & CONTROLS"
enum Task { RUN, SHUFFLE, EFFORT, LUNGE, DIVE, CORNER, REST, TIRED, PERFECT, DRIVE, DROP, LOB, BOAST, BOX, AIM, SERVE, RECEIVE, HEAT }
const MODULES := [
	["Movement & Footwork", [Task.RUN,Task.SHUFFLE,Task.EFFORT,Task.LUNGE,Task.DIVE]],
	["The T & Stamina", [Task.CORNER,Task.REST,Task.TIRED,Task.PERFECT]],
	["Aiming & Shot Toolkit", [Task.DRIVE,Task.DROP,Task.LOB,Task.BOAST]],
	["Serving & Receiving", [Task.BOX,Task.AIM,Task.SERVE,Task.RECEIVE]],
	["Ball Heat & Flame Trail", [Task.HEAT,Task.HEAT,Task.HEAT]]
]
const LABELS := ["Run","Shuffle","Extra Effort","Lunge","Dive","Back corner","Recover","Tired shot","Perfect","Straight drive","Drop","Lob","Boast","Switch box","Line up","Serve","Return","Clean hit"]
class Step:
	var uses_hit_slowmo: bool
	var speed_override: float

	func _init(slow: bool, speed: float = 0.0) -> void:
		uses_hit_slowmo = slow
		speed_override = speed

class StrokeRecord:
	var player: int
	var shot_type: int
	var quality: float
	var stamina_ratio: float
	var speed: float
	var heat_delta: float
	var serving: bool
	var walls: Array[StringName] = []
	var front := Vector3.INF
	var landing := Vector3.INF
	var straight: bool

var steps: Dictionary[Task,Step] = {
	Task.RUN: Step.new(false), Task.SHUFFLE: Step.new(false), Task.EFFORT: Step.new(false),
	Task.LUNGE: Step.new(true), Task.DIVE: Step.new(true),
	Task.CORNER: Step.new(false), Task.REST: Step.new(false),
	Task.TIRED: Step.new(true), Task.PERFECT: Step.new(true),
	Task.DRIVE: Step.new(true,.56), Task.DROP: Step.new(true), Task.LOB: Step.new(true),
	Task.BOAST: Step.new(true,.55), Task.BOX: Step.new(false), Task.AIM: Step.new(true,.55),
	Task.SERVE: Step.new(true), Task.RECEIVE: Step.new(true,.52), Task.HEAT: Step.new(true)
}
var stroke: StrokeRecord
var incoming: StrokeRecord
var flight: StrokeRecord:
	get: return stroke if stroke else incoming
var feed_pending: bool
var saved_heat: float
var hooks: Dictionary[Signal,Callable] = {}
var score_rallies: bool
var game: MatchManager
var index: int
var progress: int
var tasks: Array:
	get: return MODULES[index][1]
var task: Task:
	get: return tasks[progress-1 if passed else progress]
var feedback: String
var delay: float
var ready_time: float
var travel: float
var aim_time: float
var passed: bool
var finished: bool
var skipped: bool
var zone: MeshInstance3D
var mouse: bool
var service_box := 1

func begin(m: MatchManager) -> void:
	game = m
	var p := m.players[0]
	m.add_child(self)
	hooks = {
		p.tutorial_motion: motion, p.tutorial_effort: effort, p.tutorial_lunge: lunge,
		p.dive_started: dive, p.stamina_changed: recovery, p.tutorial_miss: swing_missed,
		p.tutorial_strike: contact, m.players[1].tutorial_strike: contact,
		m.ball.hit_side_wall: side_wall, m.ball.hit_back_wall: back_wall,
		m.ball.hit_front_wall: front_wall, m.server_changed: box_changed,
		m.state_changed: state_changed, m.tutorial_windup: windup,
		m.tutorial_landing: bounce, m.tutorial_fault: miss
	}
	for event: Signal in hooks:
		event.connect(hooks[event])
	zone = MeshInstance3D.new()
	var disc := CylinderMesh.new()
	disc.top_radius = p.t_zone_radius
	disc.bottom_radius = p.t_zone_radius
	disc.height = .002
	var ink := StandardMaterial3D.new()
	ink.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	ink.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	ink.albedo_color = Color("3decff65")
	disc.material = ink
	zone.mesh = disc
	zone.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	zone.position = Vector3(p.t_zone_center.x,.014,p.t_zone_center.y)
	m.add_child(zone)
	reset_feed()

func reset_feed() -> void:
	var m := game
	var p := m.players[0]
	var receiving := task==Task.RECEIVE
	var serving := task in [Task.BOX,Task.AIM,Task.SERVE]
	Engine.time_scale = 1.0
	stroke = null
	incoming = null
	feed_pending = false
	delay = 0
	feedback = ""
	travel = 0
	aim_time = 0
	ready_time = .85
	passed = false
	zone.visible = task in [Task.CORNER,Task.REST]
	m.solo = not receiving
	m.players[1].visible = receiving
	m.rules.reset(int(receiving),m.rules.best_of)
	m.rules.box = service_box if serving else 1
	m.ball.heat = saved_heat if task==Task.HEAT else 0.0
	m.setup()
	p.reset_stamina()
	m.ball.visible = receiving or serving
	if serving:
		return
	p.position = zone.position*Vector3(1,0,1)
	if receiving:
		m.cpu[1].serve_at = 2.5
		m.cpu[1].serve_windup = .85
	else:
		m.change(State.RALLY)
		m.front = true
		m.last = 1
		m.hits = 1
		m.serve = false
		m.ball.reset_ball(Vector3(.74,1.2,1))
		feed_pending = steps[task].uses_hit_slowmo
		if task==Task.REST:
			p.position = Vector3(2.45,0,8.6)
			p.stamina = p.bars*.4
		elif task in [Task.TIRED,Task.PERFECT]:
			p.position.z = 7.55
			p.stamina = p.bars*.25
		elif task==Task.CORNER:
			p.stamina = p.bars*.65
		elif task==Task.DIVE:
			p.position.x = -.85
	p.reset_physics_interpolation()

func retry() -> void:
	if finished or passed:
		return
	reset_feed()

func skip() -> void:
	if not finished:
		skipped = skipped or progress<tasks.size()
		next_module()

func next_module() -> void:
	if index+1==MODULES.size():
		stop()
		game.course_complete.emit()
		return
	index += 1
	passed = false
	progress = 0
	reset_feed()

func accept(message: String, wait: float = .8) -> void:
	if delay>0 or finished:
		return
	Engine.time_scale = 1.0
	progress += 1
	feedback = message
	passed = true
	delay = wait
	checked.emit()

func stop() -> void:
	if finished:
		return
	finished = true
	Engine.time_scale = 1.0
	stroke = null
	incoming = null
	feed_pending = false
	if is_instance_valid(zone):
		zone.hide()
	if is_instance_valid(game) and is_instance_valid(game.ball):
		game.ball.active = false
	for event: Signal in hooks:
		if not event.is_null() and event.is_connected(hooks[event]):
			event.disconnect(hooks[event])
	hooks.clear()

func _exit_tree() -> void:
	stop()

func state_changed(state: int) -> void:
	if state==State.PAUSED:
		Engine.time_scale = 1.0

func motion(distance: float, shuffle: bool) -> void:
	if delay>0:
		return
	var p := game.players[0]
	if task==Task.SHUFFLE and shuffle and p.controls.move_dir.length()>.1:
		accept("Square to the front wall")
	elif p.controls.sprint_held and not shuffle:
		travel += distance
		var margin := tutorial_shot_check_forgiveness
		if task==Task.RUN and travel>=1.4-margin:
			accept("Good movement")
		elif task==Task.CORNER and travel>=1 and absf(p.position.x)>=2-margin and p.position.z>=8-margin and p.stamina<p.bars*.65:
			accept("Off the T   •   No recovery",.55)

func recovery(current: float, capacity: float) -> void:
	if task==Task.REST and current>=capacity and game.players[0].on_t():
		accept("Full stamina   •   Holds across points")

func effort() -> void:
	if task==Task.EFFORT:
		accept("Extra Effort   •   One bar")

func lunge() -> void:
	if task==Task.LUNGE:
		accept("Lunge   •   One bar")

func dive(_id: int) -> void:
	if task==Task.DIVE:
		accept("Desperation dive   •   Two bars",1.3)

func box_changed(_id: int, box: int) -> void:
	if task==Task.BOX and box!=service_box and delay<=0:
		service_box = box
		accept("Service box switched")

func windup(p: SquashPlayer, dt: float) -> void:
	if task!=Task.AIM or delay>0 or game.release_queued or p!=game.players[0]:
		return
	var c := p.controls
	if c.target.is_finite() and game.legal_foot(p) and (c.swing_held or c.swing_released):
		aim_time += dt/Engine.time_scale
		if aim_time>=.3 or c.swing_released:
			# Keep the same windup and locked target for the serve.
			progress += 1
			checked.emit()
	else:
		aim_time = 0

func swing_missed() -> void:
	if steps[task].uses_hit_slowmo and not stroke and not feed_pending:
		miss("Wait for the ball beside you, then release.")

func miss(reason: String) -> void:
	if delay>0 or finished:
		return
	Engine.time_scale = 1.0
	feedback = reason
	match task:
		Task.LUNGE: feedback = "Tap lunge as the ball reaches the outer ring."
		Task.DIVE: feedback = "Move right and double-tap as the feed arrives."
		Task.TIRED: feedback = "Stay off the T and release a little earlier."
		Task.PERFECT: feedback = "Stay tired and release beside you for Perfect."
		Task.DRIVE: feedback = "Aim straight ahead and release beside you."
		Task.DROP: feedback = "Aim lower and softer for a Drop."
		Task.LOB: feedback = "Aim higher to land the Lob deep."
		Task.BOAST: feedback = "Hit the side wall before the front wall."
		Task.BOX: feedback = "Switch boxes before starting your serve."
		Task.AIM, Task.SERVE: feedback = "Serve above the line into the opposite back quarter."
		Task.RECEIVE: feedback = "Move across and hit beside you after the rebound."
		Task.HEAT: feedback = "Release beside you for Good or better."
	if stroke and task in [Task.TIRED,Task.PERFECT] and stroke.stamina_ratio>=.5:
		feedback = "Drain stamina in a back corner first."
	if reason.contains("FOOT"):
		feedback = "Keep one foot inside the service box."
	elif reason.contains("TIN"):
		feedback = "Aim just above the tin."
	elif reason.contains("OUT"):
		feedback = "Aim lower to stay below the out line."
	elif reason=="DOWN":
		feedback = "Aim higher to reach the front before the floor."
	elif reason in ["Let the first shot land.","Wait for the serve to reach the front wall."]:
		feedback = reason
	delay = 1.05

func contact(id: int, kind: int, grade: float, ratio: float, speed: float, heat_delta: float, serving: bool) -> void:
	if delay>0 or finished:
		return
	if id!=0 and (task!=Task.RECEIVE or not serving or incoming):
		return
	if stroke:
		miss("Let the first shot land.")
		return
	if id==0 and serving and task!=Task.SERVE:
		miss("Aim before releasing.")
		return
	var record := StrokeRecord.new()
	record.player = id
	record.shot_type = kind
	record.quality = grade
	record.stamina_ratio = ratio
	record.speed = speed
	record.heat_delta = heat_delta
	record.serving = serving
	if id!=0:
		incoming = record
		return
	stroke = record
	var p := game.players[0]
	stroke.straight = absf(p.shot_target.x-p.position.x)<=.85+tutorial_shot_check_forgiveness if p.shot_target.is_finite() else p.lane==0

func side_wall(_pos: Vector3, _side: int, _speed: float) -> void:
	if flight and delay<=0:
		flight.walls.append(&"side")

func back_wall(_pos: Vector3, _speed: float) -> void:
	if flight and delay<=0:
		flight.walls.append(&"back")

func front_wall(pos: Vector3, _speed: float) -> void:
	# The referee rejects faults before the director receives the wall signal.
	var record := flight
	if not record or delay>0 or not game.front or game.last!=record.player:
		return
	record.walls.append(&"front")
	if record.front.is_finite():
		return
	record.front = pos
	if task==Task.RECEIVE and record==stroke:
		if incoming and incoming.front.is_finite() and not stroke.serving:
			accept("Clean return!")
		else:
			miss("Wait for the serve to reach the front wall.")

# Called after the referee validates first landing, including rolling nicks.
func bounce(pos: Vector3) -> void:
	var record := flight
	if not record or delay>0 or game.last!=record.player or not record.front.is_finite():
		return
	record.landing = pos
	if record==incoming:
		return
	var margin := tutorial_shot_check_forgiveness
	var tired := stroke.stamina_ratio<.5
	var valid := false
	match task:
		Task.TIRED:
			if tired and stroke.quality<.96:
				var p := game.players[0]
				var power := lerpf(p.stamina_power_min_mult,1,pow(stroke.stamina_ratio,p.stamina_power_curve_exp))
				accept("Fatigue   •   %d%% power"%roundi(power*100),1.5)
				return
		Task.PERFECT:
			if tired and stroke.quality>=.96:
				accept("Perfect bypasses fatigue   •   100% power",1.5)
				return
		Task.DRIVE:
			valid = stroke.shot_type==Shot.DRIVE and stroke.straight
		Task.DROP:
			valid = stroke.shot_type==Shot.DROP or (stroke.front.y<=.9+margin and pos.z<=2.5+margin)
		Task.LOB:
			valid = stroke.shot_type==Shot.LOB or (stroke.front.y>=3-margin and pos.z>=6.5-margin)
		Task.BOAST:
			valid = stroke.walls.size()>=2 and stroke.walls[0]==&"side" and stroke.walls[1]==&"front"
		Task.SERVE:
			valid = stroke.serving
		Task.HEAT:
			if stroke.quality>=.70 and stroke.heat_delta>0:
				saved_heat = game.ball.heat
				accept("Flame growing   •   Keep 33% between games.",1.45)
				return
	if valid:
		accept(LABELS[task]+"   •   Nice work!")
	else:
		miss("Try again.")

func feed() -> void:
	if not feed_pending or finished or delay>0:
		return
	feed_pending = false
	var p := game.players[0]
	var x := 2.75 if task==Task.DIVE else 1.69 if task==Task.LUNGE else .74
	# Shorten the run with speed to keep the contact height stable.
	var speed := (2.2 if task==Task.DIVE else 7.4)*tutorial_feed_speed_mult
	var origin := Vector3(x,1.24,maxf(.1,p.position.z-speed*.62))
	var velocity := Vector3(0,2.15,speed)
	if task==Task.DIVE:
		origin = Vector3(x,1.1,maxf(.1,p.position.z-speed*.5))
		velocity.y = 1.1
	game.ball.visible = true
	game.ball.launch(origin,velocity)
	game.ball._flight.front = true

func update_pace(real_dt: float) -> void:
	var step := steps[task]
	if not step.uses_hit_slowmo or game.state==State.PAUSED:
		Engine.time_scale = 1.0
		return
	var target := tutorial_hit_time_scale
	if step.speed_override>0:
		target = minf(target,step.speed_override)
	if approaching():
		target = minf(target,tutorial_contact_slowmo_scale)
	Engine.time_scale = lerpf(Engine.time_scale,target,1-exp(-tutorial_slowmo_blend_speed*real_dt))

func approaching() -> bool:
	if game.ball.active and not stroke and game.front:
		var diff := game.ball.position-game.players[0].position
		return diff.z>=-1.9 and diff.z<=.7 and absf(diff.x)<=2.1
	return false

func tick(m: MatchManager,dt: float) -> bool:
	if finished or m.state==State.PAUSED:
		return true
	var real_dt := dt/Engine.time_scale
	if delay>0:
		delay -= real_dt
		if delay<=0:
			if progress==tasks.size():
				next_module()
			elif passed and task in [Task.RUN,Task.SHUFFLE,Task.CORNER]:
				if task==Task.SHUFFLE:
					m.players[0].reset_stamina()
				passed = false
				feedback = ""
				travel = 0
			else:
				passed = false
				reset_feed()
			return true
		return false
	update_pace(real_dt)
	if feed_pending:
		ready_time -= real_dt
		if ready_time<=0:
			feed()
	return false

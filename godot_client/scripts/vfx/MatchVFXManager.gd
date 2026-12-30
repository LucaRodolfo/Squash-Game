extends Node3D
const CourtFinish = preload("res://scripts/vfx/CourtFinish.gd")

const POOL_SIZE := 48
const PARTICLES := 160
const Visuals = preload("res://scripts/BallVisuals.gd")

class Arc:
	var mesh: MeshInstance3D
	var material: StandardMaterial3D
	var life := 0.0
	var duration := .15
	var peak := .6
	var growth := .08

var arcs: Array[Arc] = []
var next_arc := 0

class Mark:
	var mesh: MeshInstance3D
	var material: StandardMaterial3D
	var life := 0.0
	var duration := 1.0
	var radius := 0.0
	var growth := 1.0
	var billboard := false
	var contact := false

class Spark:
	var mesh: MeshInstance3D
	var material: StandardMaterial3D
	var velocity := Vector3.ZERO
	var life := 0.0
	var duration := 1.0
	var size := 0.0

var contact_ring := ArrayMesh.new()
var effect_ring := TorusMesh.new()
var marks: Array[Mark] = []
var sparks: Array[Spark] = []
var next_mark := 0
var next_spark := 0
var spawn_count := 0
var ball: SquashBall
var game: MatchManager
var settings: SettingsManager
var camera: Camera3D
var rng := RandomNumberGenerator.new()
var hit_quality := 0.8
var last_hit_quality := 0.8
var replay_serve := false
var impact_age := 1.0
var impact_power := 0.0
var impact_side := 0.0
var lateral := 0.0
var push := 0.0
var push_speed := 0.0
var step_timer := 0.0
var shot_color := Color("69edff")
var camera_base: Transform3D
var camera_tracking := true

func attach(b: SquashBall, prefs: SettingsManager, cam: Camera3D, manager: MatchManager = null) -> void:
	ball = b
	settings = prefs
	camera = cam
	game = manager
	camera_base = cam.transform
	effect_ring.inner_radius = .82
	effect_ring.outer_radius = 1.0
	effect_ring.rings = 24
	effect_ring.ring_segments = 8
	var vertices := PackedVector3Array()
	for i: int in 21:
		var dir := Vector3.RIGHT.rotated(Vector3.UP,TAU*i/20)
		vertices.append(dir*.55)
		vertices.append(dir)
	var arrays: Array = []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = vertices
	contact_ring.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLE_STRIP,arrays)
	var grain := SphereMesh.new()
	grain.radius = .5
	grain.height = 1
	grain.radial_segments = 6
	grain.rings = 3
	for i: int in POOL_SIZE:
		var m := Mark.new()
		m.mesh = MeshInstance3D.new()
		m.mesh.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		m.material = paint()
		m.material.depth_draw_mode = BaseMaterial3D.DEPTH_DRAW_DISABLED
		m.material.render_priority = 34
		m.mesh.material_override = m.material
		add_child(m.mesh)
		m.mesh.hide()
		marks.append(m)
	for i: int in PARTICLES:
		var s := Spark.new()
		s.mesh = MeshInstance3D.new()
		s.mesh.mesh = grain
		s.material = paint()
		s.mesh.material_override = s.material
		add_child(s.mesh)
		s.mesh.hide()
		sparks.append(s)
	for i: int in 8:
		var arc := Arc.new()
		arc.mesh = MeshInstance3D.new()
		arc.material = paint()
		arc.material.depth_draw_mode = BaseMaterial3D.DEPTH_DRAW_DISABLED
		arc.mesh.material_override = arc.material
		arc.mesh.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		add_child(arc.mesh)
		arc.mesh.hide()
		arcs.append(arc)
	ball.hit_front_wall.connect(front)
	ball.hit_back_wall.connect(back)
	ball.hit_side_wall.connect(side)
	ball.bounced_floor.connect(floor_hit)
	ball.hit_tin.connect(tin)
	ball.rolling_nick_triggered.connect(nick)
	
	var visual := ball.get_node_or_null("Visuals") as Visuals
	if visual:
		visual.external_impacts = true
		visual.match_manager = manager
	if game:
		game.server_changed.connect(func(_i: int,_side: int) -> void: clear())
		for player: SquashPlayer in game.players:
			attach_player(player)

func attach_player(player: SquashPlayer) -> void:
	player.contact_display.connect(func(q: float,_origin: Vector3,_outgoing: Vector3) -> void: hit_quality = q)
	player.ball_struck.connect(strike.bind(player))

func paint() -> StandardMaterial3D:
	var material := StandardMaterial3D.new()
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	material.cull_mode = BaseMaterial3D.CULL_DISABLED
	material.render_priority = 5
	return material

func strength() -> float:
	return [.52,1.0,1.35,1.35][int(settings.values.graphics)]

func minimal() -> bool:
	return int(settings.values.graphics)==0

func mark(p: Vector3, normal: Vector3, color: Color, radius: float, life: float, growth: float, billboard: bool = false, contact: bool = false) -> void:
	var m := marks[next_mark]
	next_mark = (next_mark+1)%POOL_SIZE
	spawn_count += 1
	m.life = life
	m.duration = life
	m.radius = radius
	m.growth = growth
	m.billboard = billboard
	m.contact = contact
	m.mesh.mesh = contact_ring if m.contact else effect_ring
	m.mesh.position = p
	m.mesh.quaternion = Quaternion(Vector3.UP,normal)
	m.mesh.scale = Vector3.ONE*radius
	m.material.albedo_color = color
	m.mesh.show()

func burst(p: Vector3, normal: Vector3, speed: float, color: Color, count: int, life: float, size: float) -> void:
	if minimal():
		return
	for i: int in count:
		var s := sparks[next_spark]
		next_spark = (next_spark+1)%PARTICLES
		spawn_count += 1
		s.life = life*rng.randf_range(.65,1.0)
		s.duration = s.life
		s.size = size*rng.randf_range(.6,1.4)
		s.mesh.position = p
		s.velocity = (normal*.9+Vector3(rng.randf_range(-1,1),rng.randf_range(-.6,1),rng.randf_range(-1,1))).normalized()*speed*rng.randf_range(.4,1)
		s.material.albedo_color = color
		s.mesh.scale = Vector3.ONE*s.size
		s.mesh.show()

func impact(p: Vector3,normal: Vector3,speed: float,color: Color,scale_factor: float = 1.0,life: float = .7) -> void:
	var radius := (.05+minf(.1,speed*.004))*strength()*scale_factor
	var center := p+normal*.003
	if normal==Vector3.UP:
		center.y = .020
	mark(center,normal,color,radius,life,0,false,true)
	burst(p,normal,clampf(speed*.13,1,6),color,8,.21,.03*strength())
	if settings.values.graphics==3 and normal!=Vector3.UP and speed>18:
		mark(p+normal*.006,normal,Color("b4eaff"),.09,.17,5)

func front(p: Vector3,speed: float) -> void:
	if not CourtBounds.is_tin_hit(p):
		impact(Vector3(p.x,p.y,.006),Vector3.BACK,speed,Color("daf3ff"))

func back(p: Vector3,speed: float) -> void:
	impact(Vector3(p.x,p.y,CourtBounds.LENGTH-.006),Vector3.FORWARD,speed,Color("daf3ff"))

func side(p: Vector3,which: int,speed: float) -> void:
	var boast := (ball.get_node("Visuals/Trail") as BallRibbon).style==3
	impact(p,Vector3.LEFT*which,speed,Color("b05bff" if boast else "daf3ff"),1.55 if boast else 1.0)

func floor_hit(p: Vector3,_count: int,speed: float) -> void:
	if speed>0:
		impact(Vector3(p.x,.006,p.z),Vector3.UP,speed,Color("daf3ff"))

func tin(p: Vector3) -> void:
	impact(Vector3(p.x,p.y,.05),Vector3.BACK,30,Color("ff251c"),1.7,1.4)
	kick(.38*strength(),0)

func nick(p: Vector3) -> void:
	impact(Vector3(p.x,.01,p.z),Vector3.UP,18,Color("ffdf72"),1.55,.7)
	burst(p,Vector3.UP,3,Color("fff0b4"),14,.44,.045)

func swing_arc(origin: Vector3,contact: Vector3,color: Color,echo: bool) -> void:
	var arc := arcs[next_arc]
	next_arc = (next_arc+1)%arcs.size()
	var offset := contact-origin
	var radius := clampf(Vector2(offset.x,offset.z).length(),.45,1.4)
	var angle := atan2(offset.z,offset.x)-1.25*(.6 if echo else .5)
	var segments := 44 if echo else 28
	var inner := radius+.04 if echo else radius-.028
	var outer := radius+.052 if echo else radius+.028
	var vertices := PackedVector3Array()
	var indices := PackedInt32Array()
	for j: int in segments+1:
		var a := angle+1.25*j/segments
		var direction := Vector3(cos(a),0,sin(a))
		vertices.append(direction*inner)
		vertices.append(direction*outer)
		if j<segments:
			var k := j*2
			indices.append_array(PackedInt32Array([k,k+1,k+2,k+1,k+3,k+2]))
	var arrays: Array = []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = vertices
	arrays[Mesh.ARRAY_INDEX] = indices
	var surface := ArrayMesh.new()
	surface.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES,arrays)
	arc.mesh.mesh = surface
	arc.mesh.position = Vector3(origin.x,clampf(contact.y,.25,1.7),origin.z)
	arc.mesh.scale = Vector3.ONE
	arc.duration = .19 if echo else .15
	arc.life = arc.duration
	arc.peak = 1.0 if echo else .6
	arc.growth = .1 if echo else .08
	arc.material.albedo_color = color if echo else color.lerp(Color.WHITE,.5)
	arc.material.albedo_color.a = arc.peak
	arc.mesh.show()

func strike(_i: int,kind: int,speed: float,_hand: bool,player: SquashPlayer) -> void:
	if hit_quality>=.96:
		var finish := get_parent().get_node_or_null("CourtFinish") as CourtFinish
		if finish:
			finish.impact()
	var visual := ball.get_node("Visuals") as Visuals
	var ribbon := visual.trail
	ribbon.tier = int(settings.values.graphics)
	ribbon.strike(ball.global_position,visual.replay_velocity if visual.replaying else ball.velocity,kind,replay_serve if visual.replaying else game!=null and game.state==MatchManager.State.SERVE_LIVE)
	var arc_color := BallRibbon.TINTS[ribbon.style]
	if hit_quality>=.96:
		arc_color = Color("#ffbf28")
	if hit_quality>=.48 and not minimal():
		swing_arc(player.position,ball.position,arc_color,false)
		if ribbon.tier==3:
			swing_arc(player.position,ball.position,arc_color,true)
		if hit_quality>=.96:
			var rig := player.get_node_or_null("CharacterRig") as CharacterRig
			if rig:
				rig.flash()
	var colors: Array[Color] = [Color("69b9ff"),Color("7fffb8"),Color("e8efff"),Color("a67aff"),Color("ff942b")]
	shot_color = colors[clampi(kind,0,colors.size()-1)]
	if hit_quality>=.96:
		shot_color = Color("ffe55b")
	var heat := clampf((speed-12)/30,0,1)
	var radius := (.07+heat*.082)*strength()*(.55+hit_quality*.6)
	if hit_quality>=.48:
		mark(ball.position,Vector3.UP,shot_color,radius,.14,1.3+heat*1.2,true)
		if not minimal():
			mark(ball.position,Vector3.UP,Color.WHITE,radius*.67,.055,.3,true)
	burst(ball.position,(ball.position-player.position).normalized(),2+heat*5,shot_color,12,.25,.035)
	kick((.48*smoothstep(27,44,speed))*strength(),clampf(ball.velocity.x/12,-1,1))
	last_hit_quality = hit_quality
	hit_quality = .8

func kick(power: float,sideways: float) -> void:
	if settings.values.shake and not minimal():
		impact_power = minf(power,1.25)
		impact_side = sideways
		impact_age = 0

func clear() -> void:
	for arc: Arc in arcs:
		arc.life = 0
		arc.mesh.hide()
	for m: Mark in marks:
		m.life = 0
		m.mesh.hide()
	for s: Spark in sparks:
		s.life = 0
		s.mesh.hide()

func _process(dt: float) -> void:
	(ball.get_node("Visuals/Trail") as BallRibbon).tier = int(settings.values.graphics)
	for arc: Arc in arcs:
		if arc.life<=0:
			continue
		arc.life = maxf(0,arc.life-dt)
		var u := 1-arc.life/arc.duration
		arc.mesh.visible = arc.life>0
		arc.mesh.scale = Vector3.ONE*(1+arc.growth*u)
		arc.material.albedo_color.a = arc.peak*(1-u*u)
	for m: Mark in marks:
		if m.life<=0:
			continue
		m.life = maxf(0,m.life-dt)
		m.mesh.visible = m.life>0
		var growth := (.7-minf(.7,m.life))*1.2 if m.contact else m.growth*(1-m.life/m.duration)
		m.mesh.scale = Vector3.ONE*m.radius*(1+growth)
		m.material.albedo_color.a = minf(1,m.life*1.1) if m.contact else m.life/m.duration
		if m.billboard:
			m.mesh.quaternion = Quaternion(Vector3.UP,(camera.global_position-m.mesh.global_position).normalized())
	for s: Spark in sparks:
		if s.life<=0:
			continue
		s.life = maxf(0,s.life-dt)
		s.mesh.visible = s.life>0
		s.velocity.y -= dt*7
		s.mesh.position += s.velocity*dt
		s.mesh.position.y = maxf(.02,s.mesh.position.y)
		s.mesh.scale = Vector3.ONE*s.size*minf(1,s.life/.11)
		s.material.albedo_color.a = s.life/s.duration
	step_timer -= dt
	if game and step_timer<=0 and game.live():
		step_timer = .045
		for p: SquashPlayer in game.players:
			if p.visible and (p.dive>=p.land or p.lunging or p.effort>p.effort_duration-.26 or p.cut>0):
				var origin := p.position-Vector3(p.velocity.x,0,p.velocity.y).normalized()*.3+Vector3.UP*.02
				burst(origin,Vector3.UP,2,Color("e8d6bd") if p.dive>=p.land else Color("ffd966"),4,.31,.05)
	if camera_tracking and game and camera.current:
		update_camera(dt)

func update_camera(dt: float) -> void:
	var a := game.players[0].position
	var b := a if game.solo else game.players[1].position
	var live := game.live()
	var pan := 0.0
	var target := 0.0
	if settings.values.dynamicCamera and not minimal() and live:
		pan = ((a.x+b.x)*.41+ball.position.x*.18)*.13
		var deep := maxf(maxf(a.z,b.z),minf(ball.position.z+maxf(0,ball.velocity.z)*.22,CourtBounds.LENGTH-.8))
		target = 1.55*(1-smoothstep(3.3,6.7,deep))-.78*smoothstep(7.1,CourtBounds.LENGTH,deep)
	lateral = lerpf(lateral,pan,1-exp(-dt*4.5))
	var rate := 10.0 if target<push else 5.0
	var decay := exp(-dt*rate)
	var offset := push-target
	var change := (push_speed+rate*offset)*dt
	push = target+(offset+change)*decay
	push_speed = (push_speed-rate*change)*decay
	impact_age += dt
	var t := impact_age/.035
	var pulse := impact_power*t*exp(1-t) if settings.values.shake and impact_age<=.35 and not minimal() else 0.0
	camera.transform = camera_base
	camera.position += Vector3(lateral+impact_side*pulse*.042,pulse*.043,pulse*.08)-camera_base.basis.z*push

extends Node3D

const Shot = PlayerInputChannel.Shot
const MAX_POINTS := 420
var ball: SquashBall
var prefs: SettingsManager
var manager: MatchManager
var indicators := preload("res://scripts/vfx/CourtIndicators.gd").new()
var ribbon := MeshInstance3D.new()
var surface := ArrayMesh.new()
var vertices := PackedByteArray()
var colors := PackedByteArray()
var samples := PackedVector3Array()
var flight := BallPhysics.new()
var serve_front := Vector3.INF
var serve_landing := Vector3.INF
var point_count := 0
var ring := Control.new()
var arrows: Array[PackedVector2Array] = []
var outlines: Array[PackedVector2Array] = []
var selected := -1
var tint: Color
var ready_hit: bool

func setup(b: SquashBall, settings: SettingsManager, match_manager: MatchManager = null) -> void:
	ball = b
	prefs = settings
	manager = match_manager
	top_level = true
	global_transform = Transform3D.IDENTITY
	process_priority = 100
	add_child(indicators)
	add_child(ribbon)
	add_child(ring)
	ring.mouse_filter = Control.MOUSE_FILTER_IGNORE
	ring.draw.connect(draw_ring)
	for i: int in 8:
		var points := PackedVector2Array()
		for p: Vector2 in [Vector2(-10,-32),Vector2(0,-44),Vector2(10,-32),Vector2(0,-36)]:
			points.append(p.rotated(i*PI/4))
		arrows.append(points)
		points.append(points[0])
		outlines.append(points)
	ball.cleared.connect(clear)
	if manager:
		manager.state_changed.connect(on_phase)
	clear()
	samples.resize(961)
	vertices.resize(MAX_POINTS*24)
	colors.resize(MAX_POINTS*8)
	colors.fill(255)
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = vertices.to_vector3_array()
	var initial := PackedColorArray()
	initial.resize(MAX_POINTS*2)
	arrays[Mesh.ARRAY_COLOR] = initial
	surface.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLE_STRIP,arrays,[],{},Mesh.ARRAY_FLAG_USE_DYNAMIC_UPDATE)
	ribbon.mesh = surface
	ribbon.ignore_occlusion_culling = true
	ribbon.custom_aabb = AABB(Vector3(-5,-1,-1),Vector3(10,9,13))
	ribbon.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var mat := StandardMaterial3D.new()
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	mat.depth_draw_mode = BaseMaterial3D.DEPTH_DRAW_DISABLED
	mat.vertex_color_use_as_albedo = true
	mat.albedo_color = Color("0a265f")
	mat.render_priority = 29
	ribbon.material_override = mat

func on_phase(_phase: int) -> void:
	if not manager.live():
		clear()

func clear() -> void:
	indicators.clear()
	clear_path()

func clear_path() -> void:
	point_count = 0
	ribbon.hide()
	ring.hide()

func _process(dt: float) -> void:
	var cam := get_viewport().get_camera_3d()
	var preview := manager != null and manager.state==MatchManager.State.SERVE_SETUP
	if not cam or cam!=get_parent().get_node("MatchCam") or (manager and not preview and not manager.live()):
		clear()
		return
	var actor: SquashPlayer
	var turn := true
	if manager:
		var striker := manager.rules.server if preview else 1-manager.last
		if manager.replica and not preview:
			striker = (manager.rules.server+manager.hits)%2
		var human := striker
		if manager.solo or manager.remote_input:
			human = 0
		elif manager.replica:
			human = 1
		elif manager.cpu[striker]:
			human = 1-striker
		turn = manager.solo or human==striker
		if not manager.cpu[human]:
			actor = manager.players[human]
	else:
		actor = get_parent().one
		var second: SquashPlayer = get_parent().two
		if second and second.controls.swing_held:
			actor = second
	indicators.reticle.hide()
	indicators.landing.hide()
	if not ball.is_visible_in_tree() or (not preview and (not ball.active or ball._flight.ended)):
		clear()
		if actor and manager and manager.live() and manager.tutorial and not ball.visible:
			indicators.rally(actor,ball,false,float(prefs.values.indicatorOpacity)*.01,dt)
		return
	var held := actor and actor.visible and turn and actor.controls.swing_held and actor.controls.channel!=PlayerInputChannel.Channel.NONE
	if preview:
		indicators.clear()
		if actor and turn:
			indicators.serve_feet(actor,manager.rules.box)
		if not held or manager.toss>=0:
			clear_path()
			return
	elif actor and actor.visible:
		indicators.rally(actor,ball,turn,float(prefs.values.indicatorOpacity)*.01,dt)
	else:
		indicators.clear()
	if held and actor.controls.target.is_finite():
		indicators.aim(actor.controls)
	var depth := -cam.to_local(ball.global_position).z
	ring.visible = held and not preview and not actor.controls.precision and actor.controls.target==Vector3.INF and depth>=cam.near and depth<=cam.far
	if ring.visible:
		update_ring(actor,cam)
	var path_enabled := bool(prefs.values.prediction) and (preview or Engine.time_scale<=4)
	var want_landing := preview or (bool(prefs.values.landing) and actor!=null and turn and ball.bounce_count==0)
	point_count = 0
	ribbon.hide()
	if not path_enabled and not want_landing:
		return
	if preview:
		flight = manager.serve_launch()
		serve_front = Vector3.INF
		serve_landing = Vector3.INF
	else:
		flight = ball._flight.copy()
		flight.heat = ball.heat
	samples[0] = flight.p
	var last := 0
	var path_steps := 960 if preview else 720
	for step: int in (960 if want_landing else path_steps):
		flight.first_contact = Vector3.INF
		ball._step(flight,SquashBall.DT,false)
		last = step+1
		samples[last] = flight.p
		if preview and flight.first_contact.is_finite():
			if flight.first_wall=="front" and serve_front==Vector3.INF:
				serve_front = flight.first_contact
			if want_landing and flight.bounces>0:
				serve_landing = flight.first_bounce
		if want_landing and flight.bounces>0 and flight.front:
			indicators.show_landing(flight.first_bounce)
			want_landing = false
		if flight.ended or flight.bounces>=2 or (not want_landing and (not path_enabled or last>=path_steps)):
			break
	if path_enabled:
		update_mesh(cam,mini(last,path_steps),preview)

func update_mesh(cam: Camera3D,last: int,strong: bool) -> void:
	var stride := ceili((last+1)/419.0)
	point_count = ceili(float(last)/stride)+1
	# Keep the exact impact vertices when decimating the serve ribbon.
	if strong:
		for impact: Vector3 in [serve_front,serve_landing]:
			if not impact.is_finite():
				continue
			var nearest := 0
			for j: int in range(stride,last+1,stride):
				if samples[j].distance_squared_to(impact)<samples[nearest].distance_squared_to(impact):
					nearest = j
			if nearest>0:
				samples[nearest] = impact
	var eye := cam.global_position
	var k := (1.12 if strong else .92)*2/(get_viewport().get_visible_rect().size.y*cam.get_camera_projection().y.y)
	var side := Vector3.UP
	for i: int in point_count:
		var p := samples[mini(last,i*stride)]
		var tangent := samples[mini(last,(i+1)*stride)]-samples[maxi(0,(i-1)*stride)]
		var cross := tangent.cross(eye-p)
		if cross.length_squared()>1e-18:
			side = cross.normalized()
		var offset := side*eye.distance_to(p)*k
		var fade := .8 if strong else .65*minf(1,p.distance_to(samples[0])/.55)
		var alpha := roundi(255*fade*(1-.7*i/(point_count-1)))
		write_vertex(i*2,p+offset,alpha)
		write_vertex(i*2+1,p-offset,alpha)
	# Collapse unused strip triangles onto the final vertex.
	var end := samples[last]-side*eye.distance_to(samples[last])*k
	for j: int in range(point_count*2,MAX_POINTS*2):
		write_vertex(j,end,0)
	surface.surface_update_vertex_region(0,0,vertices)
	surface.surface_update_attribute_region(0,0,colors)
	ribbon.show()

func write_vertex(i: int,p: Vector3,a: int) -> void:
	vertices.encode_float(i*12,p.x)
	vertices.encode_float(i*12+4,p.y)
	vertices.encode_float(i*12+8,p.z)
	colors[i*4+3] = a

func update_ring(actor: SquashPlayer,cam: Camera3D) -> void:
	var c := actor.controls
	var size_px := get_viewport().get_visible_rect().size
	ring.position = cam.unproject_position(ball.global_position)
	ring.scale = Vector2.ONE*clampf(.076*minf(size_px.x,size_px.y),50,68)/100
	ring.modulate.a = prefs.values.indicatorOpacity*.01
	var y := ball.position.y
	ready_hit = actor.eligible and ball.reached_front and actor.swing<0 and y>=.02 and y<=2.35 and actor.flat(actor.position-ball.position).length()<=1.3
	tint = Color("edc6ff") if c.shot_type==Shot.BOAST else Color("ffc480") if c.shot_type==Shot.DROP and y>1.9 else Color("e6faff")
	var dir := Vector2(signf(c.aim_dir.x),-1 if c.style==Shot.LOB else 1 if c.style==Shot.DROP else 0)
	selected = -1 if dir==Vector2.ZERO else posmod(roundi(dir.angle()/(PI/4))+2,8)
	ring.queue_redraw()

func draw_ring() -> void:
	var green := Color("45ff88")
	ring.draw_arc(Vector2.ZERO,25,0,TAU,64,green if ready_hit else Color(tint,.75),5 if ready_hit else 2.5,true)
	for i: int in 8:
		var active := i==selected
		if active:
			ring.draw_set_transform(Vector2.UP.rotated(i*PI/4)*-14.4,0,Vector2.ONE*1.4)
		ring.draw_colored_polygon(arrows[i],green if active else Color(tint,.8))
		if active:
			ring.draw_polyline(outlines[i],Color("075639"),1.2,true)
			ring.draw_set_transform(Vector2.ZERO)

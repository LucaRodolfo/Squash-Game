extends SubViewportContainer

var stage := SubViewport.new()
var pivot := Node3D.new()
var elapsed := 0.0
var bagel := false
var menu_portrait := false
var actor: SquashPlayer
var portrait: Node3D
var camera: Camera3D

func _ready() -> void:
	stretch = true
	mouse_filter = MOUSE_FILTER_IGNORE
	stage.own_world_3d = true
	stage.transparent_bg = true
	stage.msaa_3d = Viewport.MSAA_4X
	add_child(stage)
	stage.add_child(pivot)
	var world := WorldEnvironment.new()
	world.environment = Environment.new()
	world.environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	world.environment.ambient_light_color = Color("fff9f4")
	world.environment.ambient_light_energy = .32 if menu_portrait else .5
	stage.add_child(world)
	for rim: bool in [false,true]:
		var light := DirectionalLight3D.new()
		light.light_color = Color("ffbe51" if rim else "ffeed3")
		light.light_energy = (.55 if rim else .64) if menu_portrait else (1.0 if rim else .85)
		stage.add_child(light)
		light.position = Vector3(3,2,-2) if rim else Vector3(-3,5,4)
		if not bagel:
			light.position.z *= -1
		light.look_at(Vector3.ZERO)
	camera = Camera3D.new()
	stage.add_child(camera)
	if bagel:
		camera.projection = Camera3D.PROJECTION_ORTHOGONAL
		camera.size = 1.04
		camera.position.z = 3
		var model := preload("res://assets/bagel.glb").instantiate() as Node3D
		model.rotation.x = PI/2
		pivot.add_child(model)
	else:
		camera.fov = 32
		camera.position = Vector3(-.38*2.56,1.12,-.925*2.56)
		camera.look_at(Vector3(0,1.21,0))
		if menu_portrait:
			var framing := ShaderMaterial.new()
			framing.shader = preload("res://shaders/menu_framing.gdshader")
			material = framing
			resized.connect(frame_portrait)
			frame_portrait()

func frame_portrait() -> void:
	var aspect := size.x / maxf(1.0, size.y)
	var narrow := aspect <= 1.0
	var distance := maxf(2.56, (2.33 if narrow else 3.83) / maxf(aspect,.01))
	camera.position = Vector3(-.38*distance,1.12,-.925*distance)
	camera.look_at(Vector3(0,1.52-distance*.12 if narrow else 1.21,0))
	var frustum_height := 2.0 * .1 * tan(deg_to_rad(16.0))
	camera.set_frustum(frustum_height,Vector2((-0.08 if narrow else -0.228)*aspect*frustum_height,0),.1,10.0)
	if material is ShaderMaterial:
		(material as ShaderMaterial).set_shader_parameter("horizontal_scale",1.0 if narrow else aspect/(3840.0/2023.0))

func player(index: int) -> void:
	if menu_portrait:
		if portrait:
			portrait.free()
		portrait = preload("res://scripts/ui/MenuPortrait.gd").new()
		portrait.girl = index == 1
		pivot.add_child(portrait)
		return
	if actor:
		actor.free()
	actor = SquashPlayer.new()
	actor.process_mode = PROCESS_MODE_DISABLED
	pivot.add_child(actor)
	var rig := CharacterRig.new()
	rig.process_mode = PROCESS_MODE_ALWAYS
	rig.girl = index == 1
	rig.rotation.y = PI
	actor.add_child(rig)

func _process(delta: float) -> void:
	elapsed += delta
	if bagel:
		pivot.rotation_order = EULER_ORDER_XYZ
		pivot.rotation = Vector3(.14+.08*sin(elapsed*1.4),.17*sin(elapsed),.09*elapsed)
		pivot.position.y = .006*sin(elapsed*2)
	elif menu_portrait:
		pivot.position.y = .006*sin(elapsed*2.0)
	elif actor:
		actor.face = -.32 + .06*sin(elapsed*.55)
		actor.position.y = .006*sin(elapsed*2)

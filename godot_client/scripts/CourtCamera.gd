extends Camera3D

@export var home: Vector3 = Vector3(0,5,16.05)
@export var target: Vector3 = Vector3(0,1.25,3)
@export var position_offset: Vector3
@export var target_offset: Vector3
@export var fly_speed: float = 5.0
var flying: bool = false

func _ready() -> void:
	near = .1
	far = 350
	reset_view()
	get_viewport().size_changed.connect(update_fov)

func update_fov() -> void:
	fov = 54 if get_viewport().get_visible_rect().size.aspect() < 1.5 else 46

func reset_view() -> void:
	position = home + position_offset
	look_at(target + target_offset)
	update_fov()

func _input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo and event.keycode == KEY_F1:
		flying = not flying
		Input.mouse_mode = Input.MOUSE_MODE_CAPTURED if flying else Input.MOUSE_MODE_VISIBLE
		if not flying:
			reset_view()
	if flying and event is InputEventMouseMotion:
		rotation.y -= event.relative.x * .003
		rotation.x = clampf(rotation.x - event.relative.y * .003, -1.55, 1.55)

func axis(a: Key, b: Key) -> float:
	return float(Input.is_physical_key_pressed(a)) - float(Input.is_physical_key_pressed(b))

func _process(delta: float) -> void:
	if flying:
		translate(Vector3(axis(KEY_D,KEY_A),axis(KEY_E,KEY_Q),axis(KEY_S,KEY_W)).normalized() * delta * fly_speed)

extends CanvasLayer

var material := ShaderMaterial.new()
var screen := ColorRect.new()
var punch := 0.0
var tier: int

func _ready() -> void:
	layer = 0
	material.shader = preload("res://shaders/court_finish.gdshader")
	screen.material = material
	screen.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(screen)
	screen.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)

func configure(rank: int) -> void:
	tier = rank
	punch = 0
	material.set_shader_parameter("punch",0.0)
	visible = rank>=2

func impact() -> void:
	if tier==3:
		punch = 1.0

func _process(delta: float) -> void:
	if punch>0:
		punch = maxf(0,punch-delta*7)
		material.set_shader_parameter("punch",punch)

class_name CourtHighlightOverlay
extends Node3D

enum Mark { TIN, FRONT, SIDES, BACK, SERVICE, RIGHT, LEFT, BACK_LEFT, BACK_RIGHT, SEAM, WINDOW }
const C = preload("res://scripts/physics/CourtBounds.gd")
const OFFSET := .02
const HALF := C.WIDTH / 2
const CYAN := Color("25efff")
const CORAL := Color("ff524c")
var groups: Dictionary[Mark,Node3D] = {}
var inks: Array[StandardMaterial3D] = []

func _ready() -> void:
	for id: Mark in Mark.values():
		var group := Node3D.new()
		add_child(group)
		group.hide()
		groups[id] = group
	front(Mark.TIN,0,C.TIN,true)
	front(Mark.FRONT,C.FRONT_OUT,C.LINE,true)
	front(Mark.SERVICE,C.SERVICE,C.LINE,false)
	front(Mark.WINDOW,C.TIN,C.FRONT_OUT-C.TIN,false,.12)
	strip(Mark.BACK,Vector3(0,C.BACK_OUT+C.LINE/2,C.LENGTH-OFFSET),Vector2(C.WIDTH,C.LINE),Vector3.ZERO,true)
	var slope := Vector2(C.LENGTH,C.FRONT_OUT-C.BACK_OUT)
	for side: int in [-1,1]:
		var x := side*(HALF-OFFSET)
		strip(Mark.SIDES,Vector3(x,(C.FRONT_OUT+C.BACK_OUT+C.LINE)/2,C.LENGTH/2),
			Vector2(slope.length(),C.LINE),Vector3(0,-PI/2,-slope.angle()),true)
		strip(Mark.SEAM,Vector3(x,.035,C.LENGTH/2),Vector2(C.LENGTH,.07),Vector3(0,-PI/2,0),false)
		box(Mark.LEFT if side<0 else Mark.RIGHT,side,HALF-C.BOX,C.BOX,C.BOX)
		box(Mark.BACK_LEFT if side<0 else Mark.BACK_RIGHT,side,C.LINE/2,HALF-C.LINE/2,C.LENGTH-C.SHORT_Z)
	strip(Mark.SEAM,Vector3(0,.035,C.LENGTH-OFFSET),Vector2(C.WIDTH,.07),Vector3.ZERO,false)

func front(id: Mark, bottom: float, height: float, fault: bool, opacity: float = .86) -> void:
	strip(id,Vector3(0,bottom+height/2,OFFSET),Vector2(C.WIDTH,height),Vector3.ZERO,fault,opacity)

func box(id: Mark, side: int, start: float, width: float, depth: float) -> void:
	# Disjoint border strips leave the floor rings visible through the center.
	var center := Vector3(side*(start+width/2),OFFSET,C.SHORT_Z+depth/2)
	var rot := Vector3(-PI/2,0,0)
	var inner := Vector2(width,depth)-2*C.LINE*Vector2.ONE
	strip(id,center,inner,rot,false,.13)
	for signum: int in [-1,1]:
		strip(id,center+Vector3.RIGHT*signum*(width-C.LINE)/2,Vector2(C.LINE,inner.y),rot,false)
		strip(id,center+Vector3.BACK*signum*(depth-C.LINE)/2,Vector2(width,C.LINE),rot,false)

func strip(id: Mark, center: Vector3, size: Vector2, angles: Vector3, fault: bool, opacity: float = .86) -> void:
	var material := StandardMaterial3D.new()
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	material.cull_mode = BaseMaterial3D.CULL_DISABLED
	material.depth_draw_mode = BaseMaterial3D.DEPTH_DRAW_DISABLED
	material.render_priority = -1
	material.albedo_color = Color(CORAL if fault else CYAN,opacity)
	inks.append(material)
	var quad := QuadMesh.new()
	quad.size = size
	quad.material = material
	var surface := MeshInstance3D.new()
	surface.mesh = quad
	surface.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	surface.position = center
	surface.rotation = angles
	groups[id].add_child(surface)

func highlight(marks: Array[Mark]) -> void:
	for id: Mark in groups:
		groups[id].visible = marks.has(id)

func _process(_dt: float) -> void:
	var gain := 1.4+.45*sin(Time.get_ticks_msec()*.005)
	for ink: StandardMaterial3D in inks:
		var color := ink.albedo_color
		ink.albedo_color = Color((CORAL if color.r>color.g else CYAN)*gain,color.a)

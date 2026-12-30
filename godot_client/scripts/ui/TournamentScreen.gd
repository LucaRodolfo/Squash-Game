extends PanelScreen

const Tour = preload("res://scripts/match/TournamentRun.gd")
const FONT = preload("res://resources/ui/800.tres")
const HEAD = preload("res://resources/ui/900.tres")
const CYAN := Color("69edff")
const GOLD := Color("ffda78")
const INK := Color("081831")
var run: Tour
var board := Control.new()
var launch := Button.new()
var leave := Button.new()

func _ready() -> void:
	super()
	background.show()
	shade.hide()
	frame.get_parent().get_parent().hide()
	board.mouse_filter = MOUSE_FILTER_IGNORE
	add_child(board)
	board.draw.connect(paint)
	for b: Button in [launch,leave]:
		board.add_child(b)
		b.theme_type_variation = &"Primary" if b==launch else &"Button"
		b.add_theme_font_override("font",FONT)
		b.add_theme_font_size_override("font_size",21)
		b.focus_mode = FOCUS_ALL
		items.append(b)
		style_focus(b)
	for state: String in ["normal","hover","pressed","hover_pressed"]:
		var face := launch.get_theme_stylebox("normal","Primary").duplicate() as StyleBoxFlat
		face.bg_color = CYAN if state=="normal" else Color("b9faff")
		launch.add_theme_stylebox_override(state,face)
		launch.add_theme_color_override("font_color" if state=="normal" else "font_"+state+"_color",INK)
	launch.position = Vector2(545,530)
	launch.size = Vector2(190,50)
	leave.position = Vector2(30,94)
	leave.size = Vector2(114,44)
	leave.text = "BACK"
	resized.connect(fit_board)
	fit_board()

func fit_board() -> void:
	board.scale = Vector2.ONE*minf(size.x/1280,size.y/720)
	board.position = (size-Vector2(1280,720)*board.scale)*.5

func setup(source: Tour, play: Callable, exit: Callable) -> void:
	run = source
	run.changed.connect(refresh)
	launch.pressed.connect(play)
	leave.pressed.connect(exit)
	refresh()

func refresh() -> void:
	var ready := not run.human_game().is_empty()
	var just_ready := ready and not launch.visible
	launch.visible = ready
	launch.text = "PLAY MATCH"
	primary = launch if ready else leave
	if just_ready:
		launch.grab_focus()
	board.queue_redraw()

func box(rect: Rect2, fill: Color, edge: Color) -> void:
	var shape := StyleBoxFlat.new()
	shape.bg_color = fill
	shape.set_corner_radius_all(8)
	shape.set_border_width_all(1)
	shape.border_color = edge
	board.draw_style_box(shape,rect)

func caption(x: float,y: float,w: float,text: String,points: int,color: Color=Color.WHITE) -> void:
	while points>10 and FONT.get_string_size(text,HORIZONTAL_ALIGNMENT_LEFT,-1,points).x>w:
		points -= 1
	board.draw_string(FONT,Vector2(x,y),text,HORIZONTAL_ALIGNMENT_CENTER,w,points,color)

func identity(id: String) -> String:
	if id=="":
		return "TBD"
	if id==Tour.HUMAN:
		return "YOU"
	var profile := run.registry.get_cpu_by_id(id)
	return "%d  %s"%[profile.seed,profile.name.to_upper()]

func slot(r: int,i: int) -> Vector2:
	if r==3:
		return Vector2(640,376)
	var half := 4 >> r
	var x := 96.0+174*r
	var step := 124.0*(1 << r)
	return Vector2(x if i<half else 1280-x, 410-248+step*(.5+i%half))

func paint() -> void:
	if not run:
		return
	board.draw_rect(Rect2(0,0,1280,720),Color("06132bb8"))
	board.draw_string(HEAD,Vector2(30,73),"/ TOURNAMENT",HORIZONTAL_ALIGNMENT_LEFT,-1,55,CYAN)
	var champion := run.bracket.champion
	var title: String = "CHAMPION" if champion!="" else TournamentBracket.ROUNDS[run.stage].to_upper()
	box(Rect2(420,32,220,43),Color("123553"),CYAN)
	caption(420,61,220,title,21,CYAN)
	var status := "FIRST TO 11   /   WIN BY TWO"
	if champion!="":
		status = identity(champion)+" WINS"
	elif run.court:
		var live: Dictionary = run.bracket.rounds[run.stage][run.fixture]
		status = "LIVE    "+identity(live.a)+"   %d – %d   "%[live.score.x,live.score.y]+identity(live.b)
	caption(650,63,600,status,21,GOLD if champion!="" else CYAN)
	for r: int in 3:
		for i: int in run.bracket.rounds[r].size():
			var a := slot(r,i)
			var b := slot(r+1,i >> 1)
			var middle := (a.x+b.x)*.5
			var path := PackedVector2Array([a,Vector2(middle,a.y),Vector2(middle,b.y),b])
			board.draw_polyline(path,Color("58deff30"),7,true)
			board.draw_polyline(path,CYAN,2,true)
			if i==0 or i==(4 >> r):
				caption(a.x-86,160,172,TournamentBracket.ROUNDS[r].to_upper(),18)
	for r: int in 4:
		for i: int in run.bracket.rounds[r].size():
			var game: Dictionary = run.bracket.rounds[r][i]
			var pos := slot(r,i)
			var live: bool = game.has("score") and game.winner==""
			if r==3:
				box(Rect2(539,239,202,272),Color("10203b"),GOLD)
				var cup := PackedVector2Array([Vector2(617,268),Vector2(663,268),Vector2(657,301),Vector2(640,312),Vector2(623,301)])
				board.draw_colored_polygon(cup,GOLD)
				for side: int in [-1,1]:
					board.draw_arc(Vector2(640+side*21,283),13,0,TAU,32,GOLD,3,true)
				board.draw_line(Vector2(640,303),Vector2(640,322),GOLD,5)
				board.draw_line(Vector2(622,322),Vector2(658,322),GOLD,4)
				caption(545,359,190,"CHAMPIONSHIP",25,GOLD)
				caption(545,384,190,"FINAL",24)
				pos.y = 446
			else:
				box(Rect2(pos-Vector2(83,48),Vector2(166,96)),Color("0e213bf9"),CYAN if live else Color("577895"))
			for j: int in 2:
				var id: String = game.a if j==0 else game.b
				var y := pos.y-40+j*43
				var won: bool = id!="" and id==game.winner
				var fill := CYAN if id==Tour.HUMAN else GOLD if id!="" and run.registry.get_cpu_by_id(id).seed==1 else Color("244865") if won else Color("1a304a")
				var ink := INK if fill==CYAN or fill==GOLD else CYAN if won else Color("9fb3c9") if id=="" or game.winner!="" else Color.WHITE
				box(Rect2(pos.x-77,y,154,37),fill,GOLD if won else Color("93cadd44"))
				caption(pos.x-74,y+24,122 if game.has("score") else 148,identity(id),17,ink)
				if game.has("score"):
					caption(pos.x+49,y+25,26,str(game.score[j]),20,ink)
	board.draw_rect(Rect2(0,676,1280,44),INK)
	board.draw_line(Vector2(0,676),Vector2(1280,676),CYAN,2)
	var hint := "B / ESC   MAIN MENU"
	if launch.visible:
		hint = "A / ENTER   PLAY MATCH             "+hint
	elif champion=="":
		hint = "MATCHES IN PROGRESS             "+hint
	caption(0,706,1280,hint,18,CYAN)



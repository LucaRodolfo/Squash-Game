class_name MatchHUD
extends Control

var board := Label.new()
var callout := Label.new()
var hint := Label.new()
var bars: Array[ProgressBar] = []
var player_names: Array[String] = ["P1","P2"]
var remaining: float
var replaying := false
const Burst = preload("res://scripts/ui/ShotBurst.gd")
var burst: Burst
var offset_y := 0.0
var nick := Label.new()
var nick_fx: Tween
var flash := 1.0
var cues: Array[Label] = []

const DISPLAY := preload("res://resources/ui/900.tres")
const HEAVY := preload("res://resources/ui/800.tres")
const BOLD := preload("res://resources/ui/700.tres")
const TEAM := [Color("69edff"),Color("ff897c")]
var toast := Label.new()
var toast_fade: Tween
var qte := Control.new()
var pressure := Label.new()
var pop: Tween
var sides: Array[Label] = []
var scores: Array[Label] = []
var badges: Array[Label] = []
var accent := StyleBoxFlat.new()

func plate(l: Label,font: Font,px: int,color: Color,pad: int = 0) -> StyleBoxFlat:
	l.mouse_filter = MOUSE_FILTER_IGNORE
	l.focus_mode = FOCUS_NONE
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	l.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	l.add_theme_font_override("font",font)
	l.add_theme_font_size_override("font_size",px)
	var box := StyleBoxFlat.new()
	box.bg_color = color
	box.content_margin_left = pad
	box.content_margin_right = pad
	box.skew.x = -.1763
	l.add_theme_stylebox_override("normal",box)
	return box

func _ready() -> void:
	mouse_filter = MOUSE_FILTER_IGNORE
	focus_mode = FOCUS_NONE
	for l: Label in [board,callout,hint]:
		add_child(l)
	qte.mouse_filter = MOUSE_FILTER_IGNORE
	qte.focus_mode = FOCUS_NONE
	qte.hide()
	qte.draw.connect(draw_qte)
	add_child(qte)
	add_child(nick)
	nick.hide()
	var ribbon := plate(nick,DISPLAY,58,Color("ffea39"),28)
	ribbon.border_width_bottom = 9
	ribbon.border_color = Color("ff9b25")
	ribbon.border_width_top = 6
	nick.rotation_degrees = -7
	nick.add_theme_color_override("font_color",Color("0a1031"))
	var blink := create_tween().set_loops()
	blink.tween_property(self,"flash",.36,.32)
	blink.tween_property(self,"flash",1.0,.32)
	add_child(toast)
	toast.hide()
	var notice := plate(toast,preload("res://resources/ui/500.tres"),13,Color("0e1945f5"),7)
	notice.border_color = Color("ffea39")
	notice.border_width_left = 4
	notice.skew = Vector2.ZERO
	notice.content_margin_top = 7
	notice.content_margin_bottom = 7
	add_child(pressure)
	pressure.hide()
	pressure.text = "MATCH POINT"
	var stakes := plate(pressure,DISPLAY,45,Color("16142a"),20)
	stakes.border_width_left = 5
	stakes.border_width_right = 5
	stakes.border_color = Color("ffdf45")
	stakes.shadow_color = Color("ffb40077")
	stakes.shadow_size = 12
	pressure.add_theme_color_override("font_color",Color("ffdf45"))
	var pulse := create_tween().set_loops().set_trans(Tween.TRANS_SINE).set_ease(Tween.EASE_IN_OUT)
	pulse.tween_property(pressure,"scale",Vector2.ONE*1.055,.725)
	pulse.tween_property(pressure,"scale",Vector2.ONE,.725)
	board.uppercase = true
	plate(board,BOLD,11,Color("07122df5"),16)
	board.add_theme_color_override("font_color",Color("d0ddf6"))
	accent = plate(callout,DISPLAY,33,TEAM[0],28)
	callout.uppercase = true
	callout.add_theme_color_override("font_color",Color("0a1031"))
	plate(hint,preload("res://resources/ui/500.tres"),13,Color("0e1945f5"),14)
	hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	for i: int in 2:
		var side := Label.new()
		side.clip_text = true
		side.uppercase = true
		var box := plate(side,HEAVY,18,Color("412044fa" if i else "102657fa"))
		box.border_color = Color("ff766f" if i else "65dcff")
		box.border_width_bottom = 2
		box.border_width_left = 0 if i else 5
		box.border_width_right = 5 if i else 0
		side.draw.connect(draw_games.bind(side,i))
		add_child(side)
		sides.append(side)
		var score := Label.new()
		plate(score,DISPLAY,29,Color("db3656" if i else "2371ed"))
		add_child(score)
		scores.append(score)
		var badge := Label.new()
		plate(badge,DISPLAY,12,Color("ffea39"))
		badge.add_theme_color_override("font_color",Color("0a1031"))
		badge.text = "SERVE"
		add_child(badge)
		badges.append(badge)
		var bar := ProgressBar.new()
		bar.show_percentage = false
		bar.mouse_filter = MOUSE_FILTER_IGNORE
		bar.focus_mode = FOCUS_NONE
		for state: String in ["background","fill"]:
			var style := StyleBoxFlat.new()
			style.bg_color = Color("07172cdb") if state=="background" else TEAM[i]
			style.skew.x = -.2126
			bar.add_theme_stylebox_override(state,style)
		bar.draw.connect(segments.bind(bar))
		add_child(bar)
		bars.append(bar)

func segments(bar: ProgressBar) -> void:
	var ink := Color("ff544e" if bar.value<1 else "0a1031")
	bar.draw_rect(Rect2(Vector2.ZERO,bar.size),ink,false,1)
	for j: int in range(1,int(bar.max_value)):
		var x := bar.size.x*j/bar.max_value
		bar.draw_line(Vector2(x+0.6,0),Vector2(x-0.6,6),ink,1.5)

func _process(_delta: float) -> void:
	var center := size.x*.5
	var top := size.y*.02
	pressure.position = Vector2(center-pressure.size.x*.5,top)
	pressure.pivot_offset = pressure.size*.5
	board.size = Vector2(0,22)
	board.position = Vector2(center-board.size.x*.5,top+37)
	callout.visible = not replaying and not callout.text.is_empty()
	callout.size = Vector2(0,46)
	callout.position = Vector2(center-callout.size.x*.5,maxf(92,size.y*.14)+offset_y)
	callout.pivot_offset = callout.size*.5
	hint.visible = not replaying and not hint.text.is_empty()
	hint.size = Vector2(minf(size.x*.94,680),32)
	hint.position = Vector2(center-hint.size.x*.5,size.y-hint.size.y-12)
	for i: int in 2:
		sides[i].position = Vector2(center+(48 if i else -290),top)
		sides[i].size = Vector2(242,37)
		scores[i].position = Vector2(center+(0 if i else -48),top)
		scores[i].size = Vector2(48,37)
		badges[i].position = Vector2(center+(60 if i else -108),top+9)
		badges[i].size = Vector2(48,18)
	if shot:
		shot.size = Vector2.ZERO
		shot.position = Vector2(size.x*.98-shot.size.x,top)
		fps.size = Vector2.ZERO
		fps.position = Vector2(size.x*.02,top)

func banner(s: String) -> void:
	if s.begins_with("Controller "):
		if toast_fade:
			toast_fade.kill()
		toast.text = s
		toast.position = size*Vector2(.01,.02)
		toast.reset_size()
		toast.show()
		toast_fade = create_tween()
		toast_fade.tween_property(toast,"modulate:a",1.0,.2).from(0.0)
		toast_fade.tween_interval(1.25)
		toast_fade.tween_property(toast,"modulate:a",0.0,.2)
		toast_fade.tween_callback(toast.hide)
		return
	if s=="ROLLING NICK":
		if nick_fx:
			nick_fx.kill()
		nick.text = s
		nick.reset_size()
		nick.pivot_offset = nick.size*.5
		nick.position = Vector2((size.x-nick.size.x)*.5,maxf(112,size.y*.28))
		nick.show()
		nick.modulate.a = 1
		nick_fx = create_tween()
		nick_fx.tween_property(nick,"scale",Vector2.ONE,.22).from(Vector2.ONE*.4).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
		nick_fx.tween_interval(1.1)
		nick_fx.tween_property(nick,"modulate:a",0.0,.2)
		nick_fx.tween_callback(nick.hide)
		return
	remaining = 1.65
	var winner := -1
	if match_data and match_data.state==MatchManager.State.POINT_OVER and "    /    " in s:
		winner = match_data.rules.server
		var rules := match_data.rules
		var title := "POINT · "+player_names[winner]
		if match_data.game:
			title = ("MATCH" if rules.finished else "GAME")+" · "+player_names[winner]
			if rules.points[winner]==11 and rules.points[1-winner]==0:
				title = "11–0 BAGELED"
		elif rules.game_ball(winner) and not rules.match_ball(winner):
			title = "GAME POINT   ·   "+title
		s = title+"\n"+s
	callout.text = s
	callout.add_theme_font_size_override("font_size",24 if s.length()>36 else 33)
	var msg := s.to_upper()
	accent.bg_color = Color("ff725b") if "TIN" in msg or "OUT" in msg or "FAULT" in msg else Color("ffea39") if "GAME" in msg or "MATCH" in msg else Color("ff8582") if winner==1 else TEAM[0]
	if pop:
		pop.kill()
	callout.modulate.a = 1
	pop = create_tween()
	pop.tween_property(callout,"scale",Vector2.ONE,.18).from(Vector2(.9,.9)).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
	pop.parallel().tween_property(callout,"modulate:a",1.0,.18).from(0.0)
	pop.parallel().tween_property(self,"offset_y",0.0,.18).from(-16.0)
	pop.tween_interval(1.29)
	pop.tween_property(callout,"modulate:a",0.0,.18)

func update_match(m: MatchManager,dt: float,names: Array[String]) -> void:
	player_names = names
	project(m,dt,names)
	remaining -= dt
	if remaining<=0:
		callout.text = ""
		callout.modulate.a = 1
	var r := m.rules
	var live := not (m.solo or r.finished or r.interval)
	pressure.visible = live and (r.match_ball(0) or r.match_ball(1))
	board.visible = not pressure.visible
	for i: int in 2:
		sides[i].visible = not pressure.visible and not m.solo
		scores[i].visible = not pressure.visible and not m.solo
		badges[i].visible = not pressure.visible and not m.solo and r.server==i
		sides[i].text = names[i]
		sides[i].queue_redraw()
		var on_point := live and r.game_ball(i)
		var box := scores[i].get_theme_stylebox("normal") as StyleBoxFlat
		box.bg_color = TEAM[0] if on_point else Color("db3656" if i else "2371ed")
		scores[i].add_theme_color_override("font_color",Color("0a1031") if on_point else Color.WHITE)
		var value := str(r.points[i])
		if scores[i].text != value:
			scores[i].text = value
			scores[i].pivot_offset = Vector2(24,18)
			scores[i].create_tween().tween_property(scores[i],"scale",Vector2.ONE,.2).from(Vector2.ONE*1.15)
	board.text = "BEST OF %d     •     %d HITS"%[r.best_of,m.hits]+("    RIGHT BOX" if r.box>0 else "    LEFT BOX")
	if live and (r.game_ball(0) or r.game_ball(1)):
		board.text = "GAME POINT    "+board.text
	elif live and r.points[0]==r.points[1] and r.points[0]>=10:
		board.text = "WIN BY 2    "+board.text
	for result: Vector2i in r.history:
		board.text += "   %d–%d"%[result.x,result.y]
	if m.solo:
		board.text = "WALL RALLY    /    %d hits    •    Best %d    •    %.1f mph"%[m.hits,m.longest,m.speed]
	for p: SquashPlayer in m.players:
		var b := bars[p.player_id]
		b.visible = p.visible
		b.max_value = p.bars
		b.value = p.stamina
		var fill := b.get_theme_stylebox("fill") as StyleBoxFlat
		if p.regenerating:
			fill.bg_color = Color("45ffa5").lerp(Color.WHITE, flash*.65)
		else:
			fill.bg_color = Color("ff544e") if b.value<1 else Color("ffca46") if b.value<2 else TEAM[p.player_id]
	qte.visible = false
	hint.text = "F / Slash / RT   Ready & release      •      Space / Enter / A   Lunge      •      Esc   Pause"
	if m.state==MatchManager.State.SERVE_SETUP:
		hint.text = "Hold and release F / Slash / RT to serve     •     Tab / Backspace / LB to change box"
		if m.marker>=0:
			qte.visible = true
			qte.size = Vector2(minf(460,size.x*.44),18)
			qte.position = Vector2((size.x-qte.size.x)*.5,size.y-72)
			qte.queue_redraw()
			hint.text = ("POWER" if m.power else "NORMAL") if m.stopped else "Lunge to stop"
	elif m.state==MatchManager.State.GAME_OVER:
		var t := ceili(120-m.elapsed)
		hint.text = "GAME  P%d    %d – %d     %d:%02d     Space + Enter / A to continue"%[r.server+1,r.points[0],r.points[1],floori(t/60.0),t%60]


var tags: Array[Label] = []
var aim: Label
var shot: Label
var shot_age: float
var fps: Label
var settings: SettingsManager
var match_data: MatchManager

func attach(m: MatchManager,prefs: SettingsManager) -> void:
	aim = Label.new()
	shot = Label.new()
	fps = Label.new()
	settings = prefs
	match_data = m
	for i: int in 2:
		tags.append(Label.new())
		var cue := Label.new()
		plate(cue,BOLD,10,Color("07122df5"),5)
		add_child(cue)
		cues.append(cue)
	for l: Label in [tags[0],tags[1],aim,shot,fps]:
		l.mouse_filter = MOUSE_FILTER_IGNORE
		l.focus_mode = FOCUS_NONE
		l.add_theme_constant_override("outline_size",5 if l==aim else 0)
		l.add_theme_color_override("font_outline_color",Color("080e21"))
		l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		add_child(l)
	aim.add_theme_font_size_override("font_size",24)
	var speed_box := plate(shot,HEAVY,20,Color("0e1945f5"),16)
	speed_box.border_width_right = 4
	speed_box.border_color = Color("ffea39")
	plate(fps,BOLD,11,Color("07122df5"),11)
	for i: int in 2:
		var tag_box := plate(tags[i],HEAVY,12,Color("06152df2"),9)
		tag_box.border_width_left = 6
		tag_box.border_color = TEAM[i]
		tags[i].clip_text = true
	for p: SquashPlayer in m.players:
		p.ball_struck.connect(describe)
		p.contact_display.connect(contact_popup.bind(p))
	burst = Burst.new()
	add_child(burst)

func describe(i: int,kind: int,speed: float,_hand: bool) -> void:
	var m := match_data
	var p := m.players[i]
	var title: String = PlayerInputChannel.Shot.keys()[kind]
	if m.serve:
		title = "POWER SERVE" if m.power else "LOB SERVE" if m.lift else "SHORT SERVE" if kind==2 else "SERVE"
	elif kind==2 and m.ball.position.y>1.9:
		title = "SMASH"
	elif kind==1:
		title = ("ATTACKING " if p.style==2 else "DEFENSIVE " if p.style==3 else "")+title
	elif p.lane*m.ball.position.x<0:
		title = "CROSSCOURT "+title
	shot.text = "%s\n%d km/h"%[title,roundi(speed*3.6)]
	if speed>=27 or m.hits>=10:
		for part: Label in [shot,board]:
			part.pivot_offset = part.size*.5
			part.create_tween().set_ignore_time_scale(m.tutorial!=null).tween_property(part,"scale",Vector2.ONE,.24).from(Vector2.ONE*1.12)
	if m.hits>=10 and m.hits%5==0:
		banner("%d SHOT RALLY"%m.hits)
	shot_age = 1.65
	if settings.values.rumble and p.controls.channel==PlayerInputChannel.Channel.GAMEPAD:
		Input.start_joy_vibration(p.controls.device_id,.25,.35,.09)

func project(m: MatchManager,dt: float,names: Array[String]) -> void:
	var camera := get_viewport().get_camera_3d()
	if not camera or not settings:
		return
	var v := settings.values
	if not v.comicLabels and burst.visible:
		burst.cancel()
	var ball_screen := camera.unproject_position(m.ball.position)
	shot_age -= dt
	shot.visible = shot_age>0 and v.shotInfo
	fps.visible = board.visible and v.performanceStats
	if fps.visible:
		fps.text = "%d FPS"%Engine.get_frames_per_second()
	for p: SquashPlayer in m.players:
		var i := p.player_id
		var tag := tags[i]
		tag.visible = p.visible
		var boost := p.effort>0
		if boost and tag.text!="EXTRA EFFORT":
			tag.pivot_offset = Vector2(47,8)
			tag.create_tween().set_ignore_time_scale(m.tutorial!=null).tween_property(tag,"scale",Vector2.ONE,.2).from(Vector2.ONE*1.1)
		tag.text = "EXTRA EFFORT" if boost else names[i]
		tag.size = Vector2(94,15)
		tag.position = camera.unproject_position(p.position+Vector3.UP*2.15)-Vector2(47,22)
		if i and tags[0].get_rect().grow(12).intersects(tag.get_rect()):
			tag.position.y -= 44
		tag.modulate.a = .18 if tag.get_rect().grow(10).has_point(ball_screen) else 1
		bars[i].size = Vector2(60,6)
		bars[i].position = tag.position+Vector2(17,16)
		bars[i].modulate.a = tag.modulate.a*(flash if p.stamina<1 and not p.regenerating else 1.0)
		var cue := cues[i]
		cue.visible = tag.visible and not boost and (p.dive>=0 or p.stamina>=p.effort_cost)
		var active := p.effort>0 or p.dive>=0
		var effort_ready := p.cooldown<=0 and p.stamina>=p.effort_cost and not p.lunging
		cue.text = "DIVE" if p.dive>=0 else "EXTRA EFFORT" if p.effort>0 else ("EFFORT  " if effort_ready else "")+("DIVE" if p.stamina>=p.dive_cost else "")
		if p.plant_time>0 and p.plant_delay_ms>0:
			cue.visible = tag.visible
			active = p.planted
			cue.text = "PLANTED" if active else "SET  %d%%"%int(100000*p.plant_time/p.plant_delay_ms)
		cue.reset_size()
		cue.position = tag.position+Vector2((94-cue.size.x)*.5,24)
		cue.modulate = Color("ffea39") if active else TEAM[i]
		var bg := tag.get_theme_stylebox("normal") as StyleBoxFlat
		bg.bg_color = Color("ffea39" if active else "06152df2")
		tag.add_theme_color_override("font_color",Color("0a1031") if active else Color.WHITE)
	var actor := m.players[m.last if m.state==MatchManager.State.SERVE_SETUP or m.solo else 1-m.last]
	var c := actor.controls
	aim.visible = c.swing_held and actor.visible and c.channel!=PlayerInputChannel.Channel.NONE and c.target!=Vector3.INF and (m.live() or m.state==MatchManager.State.SERVE_SETUP)
	if not aim.visible:
		return
	aim.text = "⊕"
	aim.reset_size()
	aim.position = camera.unproject_position(c.target)-aim.size*.5
	aim.modulate = Color("58ff9a") if c.shot_type==PlayerInputChannel.Shot.DROP else Color("ffdb4d") if c.shot_type==PlayerInputChannel.Shot.LOB else Color("72f4ff")
	aim.modulate.a = float(v.indicatorOpacity)*.01

func draw_qte() -> void:
	if not match_data:
		return
	var m := match_data
	var w := qte.size.x
	var green := Color("28e881")
	qte.draw_set_transform_matrix(Transform2D(Vector2.RIGHT,Vector2(-.2126,1),Vector2.ZERO))
	qte.draw_rect(Rect2(Vector2.ZERO,qte.size),Color("0a1031"))
	qte.draw_rect(Rect2(w*m.zone,2,w*.12,14),green)
	qte.draw_rect(Rect2(clampf(w*pingpong(m.marker,1)-2.5,0,w-5),2,5,14),Color.WHITE)
	qte.draw_rect(Rect2(Vector2.ZERO,qte.size),green if m.stopped and m.power else Color.WHITE,false,2)


func filter_replay() -> void:
	burst.cancel()
	for control: Control in [aim,shot,hint,callout,qte,toast]:
		control.hide()
	for i: int in 2:
		tags[i].hide()
		cues[i].hide()
		bars[i].hide()

func draw_games(side: Label, i: int) -> void:
	if not match_data:
		return
	var rules := match_data.rules
	for j: int in ceili(rules.best_of*.5):
		var rect := Rect2(198-j*11 if i else 36+j*11,12,8,12)
		side.draw_rect(rect,TEAM[i] if j<rules.games[i] else Color("ffffff63"),j<rules.games[i])

func contact_popup(quality: float, origin: Vector3, outgoing: Vector3, player: SquashPlayer) -> void:
	var camera := get_viewport().get_camera_3d()
	if not camera or replaying or not settings.values.comicLabels:
		return
	var contact := camera.unproject_position(origin)
	var projected := camera.unproject_position(origin + outgoing*.04)
	var reduced := int(settings.values.graphics)==0 or DisplayServer.accessibility_should_reduce_animation()>0
	var detail := "TOO CLOSE!" if player.wall_pressure>=.30 else "VOLLEY" if player.volley_boost>0 else "PLANTED" if player.planted else ""
	burst.play(quality, contact, projected, size, get_window().size.x/get_viewport_rect().size.x, reduced, detail)

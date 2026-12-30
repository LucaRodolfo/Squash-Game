extends PanelContainer

const T = TutorialDirector.Task
const C = preload("res://scripts/input/PlayerInputChannel.gd")
const CYAN := Color("62ebff")
const GOLD := Color("ffda58")
const BOLD := preload("res://resources/ui/800.tres")
var heading: Label
var objective: Label
var title: Label
var tip: Label
var strip: Label
var checks: Array[Label] = []
var director: TutorialDirector
var advance_hint: Label

static func shortcut(action: StringName,k: Key,b: JoyButton) -> void:
	if InputMap.has_action(action):
		return
	InputMap.add_action(action)
	var key := InputEventKey.new()
	key.keycode = k
	InputMap.action_add_event(action,key)
	var button := InputEventJoypadButton.new()
	button.device = -1
	button.button_index = b
	InputMap.action_add_event(action,button)

func line(parent: Control,points: int,color: Color,font: Font = BOLD) -> Label:
	var label := Label.new()
	parent.add_child(label)
	label.add_theme_font_size_override("font_size",points)
	label.add_theme_font_override("font",font)
	label.add_theme_color_override("font_color",color)
	return label

func attach(t: TutorialDirector) -> void:
	director = t
	shortcut("tutorial_skip",KEY_F2,JOY_BUTTON_LEFT_STICK)
	shortcut("tutorial_retry",KEY_F3,JOY_BUTTON_RIGHT_STICK)
	mouse_filter = MOUSE_FILTER_IGNORE
	position = Vector2(18,18)
	var glass := StyleBoxFlat.new()
	glass.bg_color = Color("071931eb")
	glass.border_color = CYAN
	glass.border_width_left = 3
	glass.set_corner_radius_all(11)
	glass.set_content_margin_all(13)
	add_theme_stylebox_override("panel",glass)
	var list := VBoxContainer.new()
	add_child(list)
	list.add_theme_constant_override("separation",5)
	heading = line(list,13,CYAN)
	var italic := BOLD.duplicate() as FontVariation
	italic.variation_transform = Transform2D(Vector2.RIGHT,Vector2(-.16,1),Vector2.ZERO)
	title = line(list,22,Color.WHITE,italic)
	objective = line(list,16,Color.WHITE,preload("res://resources/ui/500.tres"))
	objective.custom_minimum_size = Vector2(368,42)
	objective.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	var row := HFlowContainer.new()
	list.add_child(row)
	row.add_theme_constant_override("h_separation",10)
	for i: int in 5:
		checks.append(line(row,13,Color.WHITE))
	tip = line(list,14,GOLD)
	tip.custom_minimum_size.y = 19
	if t is RulesTutorial:
		advance_hint = line(list,18,CYAN)
	strip = line(list,13,Color("b9cde5"))
	render()

func pad_name(b: JoyButton) -> String:
	var ps := director.game.players[0].controls.ps
	match b:
		JOY_BUTTON_A: return "×" if ps else "A"
		JOY_BUTTON_B: return "○" if ps else "B"
		JOY_BUTTON_X: return "□" if ps else "X"
		JOY_BUTTON_LEFT_SHOULDER: return "L1" if ps else "LB"
		JOY_BUTTON_RIGHT_SHOULDER: return "R1" if ps else "RB"
		JOY_BUTTON_LEFT_STICK: return "L3"
		JOY_BUTTON_RIGHT_STICK: return "R3"
		JOY_BUTTON_START: return "Options" if ps else "Start"
	return str(b)

func glyph(action: StringName,pad: bool) -> String:
	for e: InputEvent in InputMap.action_get_events(action):
		if pad and e is InputEventJoypadButton:
			return pad_name(e.button_index)
		if not pad and e is InputEventKey:
			return e.as_text()
	return "–"

func trigger(axis: JoyAxis,ps: bool) -> String:
	return ("L" if axis==JOY_AXIS_TRIGGER_LEFT else "R")+("2" if ps else "T")

func key(code: Key) -> String:
	return OS.get_keycode_string(code)

func instruction(c: PlayerInputChannel,pad: bool) -> String:
	var t := director
	var mouse := t.mouse and not pad
	var move := "Left stick / D-pad" if pad else key(C.MOVE_UP)+key(C.MOVE_LEFT)+key(C.MOVE_DOWN)+key(C.MOVE_RIGHT)
	var shuffle := trigger(C.SHUFFLE_AXIS,c.ps) if pad else "Left "+key(C.SHUFFLE_KEY)
	var lunge := pad_name(C.LUNGE_PAD) if pad else key(C.LUNGE_KEY)
	var ready := trigger(C.READY_AXIS,c.ps) if pad else key(C.READY_KEY)
	if mouse:
		ready = "LMB" if C.PRIMARY==MOUSE_BUTTON_LEFT else "RMB"
	var bank := pad_name(C.PS_BOAST_PAD if c.ps else C.BOAST_PAD) if pad else "Left "+key(C.BOAST_KEY)
	var drop := pad_name(C.DROP_PAD) if pad else key(C.DROP_KEY)
	var lob := pad_name(C.LOB_PAD) if pad else key(C.LOB_KEY)
	var aim := "right stick" if pad else "mouse"
	var box := pad_name(C.BOX_PAD) if pad else key(C.BOX_KEY)
	match t.task:
		T.RUN: return "Run across the court with [%s]."%move
		T.SHUFFLE: return "Hold [%s] while moving to shuffle at half speed."%shuffle
		T.EFFORT: return "Double-tap [%s] while running for Extra Effort."%shuffle
		T.LUNGE: return "Tap [%s] as the ball nears the outer ring. Let go for an automatic rail."%lunge
		T.DIVE: return "Wait for the wide feed. Move right and double-tap [%s] to dive."%lunge
		T.CORNER: return "Sprint to either back corner. Stamina drains and cannot recover off the T."
		T.REST: return "Stand still in the cyan T zone. Recover %d%% of your meter per second."%roundi(t.game.players[0].t_regen_rate*100)
		T.TIRED: return "Low stamina drill. Hold [%s] and release a little early for a weaker drive."%ready
		T.PERFECT: return "Hold [%s]. Release just before the ball is beside you for full power."%ready
		T.BOX: return "Switch service boxes with [%s]. Keep at least one foot inside."%box
		T.AIM: return "Hold [%s] for windup. Aim the line with the %s into the opposite back quarter."%[ready,aim]
		T.SERVE: return "Release [%s] for the toss and strike. Clear the service line and land across court."%ready
		T.RECEIVE: return "Read the windup and toss. Move %s from the T and release [%s] to return."%["left" if t.game.rules.box>0 else "right",ready]
		T.HEAT: return "Make three Good or better returns with [%s]. More heat means livelier rebounds."%ready
	if c.precision:
		var target := "straight ahead"
		if t.task==T.BOAST:
			target = "at the side wall first"
		elif t.task==T.DROP:
			target = "low with [%s]"%drop
		elif t.task==T.LOB:
			target = "high with [%s]"%lob
		return "Hold [%s]. Aim %s with the %s. %s"%[ready,target,aim,"Center it to hit." if pad else "Release to hit."]
	if t.task==T.DRIVE:
		return "Hold [%s] and release without moving or swiping for a straight drive."%ready
	if t.task==T.BOAST:
		if mouse:
			return "Hold and release [%s] to bank off the side wall."%("RMB" if C.BANK==MOUSE_BUTTON_RIGHT else "LMB")
		return "Hold [%s] with [%s] and release [%s] for a side-wall boast."%[ready,bank,ready]
	if pad or mouse:
		return "Hold [%s]. Swipe %s %s and %s."%[ready,aim,"down" if t.task==T.DROP else "up","return to center" if pad else "release"]
	return "Hold [%s] and release it while holding [%s]."%[ready,drop if t.task==T.DROP else lob]

func render_rules(t: RulesTutorial, pad: bool) -> void:
	var m := t.game
	advance_hint.visible = t.waiting
	advance_hint.text = "[%s]  %s"%[pad_name(JOY_BUTTON_A) if pad else "SPACE",t.advance_label()]
	position.y = 90 if t.cue==RulesTutorial.Cue.PLAY else 18
	var ready := trigger(C.READY_AXIS,m.players[0].controls.ps) if pad else "LMB" if t.mouse else key(C.READY_KEY)
	var appeal := ("△" if m.players[0].controls.ps else "Y") if pad else "R"
	heading.text = "RULES OF SQUASH     /     STEP %d / 5"%[t.index+1]
	title.text = t.TITLES[t.index].to_upper()
	objective.text = t.prompt.replace("%ready","["+ready+"]").replace("%let","["+appeal+"]")
	for i: int in checks.size():
		checks[i].visible = i==0
	var board := checks[0]
	board.modulate = CYAN
	board.add_theme_font_size_override("font_size",21 if t.index==3 and t.cue!=RulesTutorial.Cue.INTERVAL else 15)
	board.text = "%d / %d     •     "%[mini(t.progress+int(not t.passed),t.SEQUENCE[t.index].size()),t.SEQUENCE[t.index].size()]
	if t.index==3:
		board.text += "YOU    %d    –    %d    EASY"%[m.rules.points[0],m.rules.points[1]]
		if t.cue==RulesTutorial.Cue.INTERVAL:
			board.text = "NEXT GAME     /     STAMINA 100%     •     HEAT × 0.33"
	elif t.cue in [RulesTutorial.Cue.HIT,RulesTutorial.Cue.RETURN,RulesTutorial.Cue.SERVE,RulesTutorial.Cue.STROKE]:
		board.text += "YOUR TURN"
	else:
		board.text += "READ" if t.info_only else "WATCH"
	tip.text = t.feedback
	tip.modulate = Color("ff897c") if t.feedback.begins_with("FAULT") or t.feedback.begins_with("OUT") or t.feedback.begins_with("TIN") or t.feedback.begins_with("DOWN") else GOLD
	strip.text = "[%s] Skip Step     [%s] Retry     [%s] Exit Tutorial"%[glyph("tutorial_skip",pad),glyph("tutorial_retry",pad),pad_name(C.PAUSE_PAD) if pad else key(C.PAUSE_KEY)]
	reset_size()

func render() -> void:
	var t := director
	var p := t.game.players[0]
	var c := p.controls
	var pad := c.channel==C.Channel.GAMEPAD
	if t is RulesTutorial:
		render_rules(t as RulesTutorial,pad)
		return
	heading.text = "%s       /       STEP %d / %d"%[t.TRACK,t.index+1,t.MODULES.size()]
	if t.index==2:
		heading.text += "     •     "+("PRECISION" if c.precision else "STICK" if pad else "SWIPE" if t.mouse else "KEYBOARD")
	title.text = str(t.MODULES[t.index][0]).to_upper()
	objective.text = instruction(c,pad)
	for i: int in checks.size():
		var l := checks[i]
		l.visible = i<t.tasks.size()
		if l.visible:
			l.text = ("☑ " if i<t.progress else "☐ ")+str(t.LABELS[t.tasks[i]])
			l.modulate = CYAN if i<t.progress else GOLD if i==t.progress else Color("a8bbd6")
	tip.text = t.feedback
	if tip.text.is_empty():
		match t.index:
			0: tip.text = "Double-tap within %d ms. A dive costs two bars."%C.TAP_MS
			1: tip.text = "Stamina carries over points. New games refill it."
			2: tip.text = "Hit beside you   •   Mishit / Fair / Good / Great / Perfect"
			3:
				tip.text = "Watch the ball in hand, then the toss and strike."
				if t.game.marker>=0 and not t.game.release_queued:
					var stop := pad_name(C.LUNGE_PAD) if pad else key(C.LUNGE_KEY)
					tip.text = "Power serve   •   Press [%s] when the marker is green."%stop
					if t.game.stopped:
						tip.text = "Power serve ready" if t.game.power else "Normal serve ready"
			4: tip.text = "Start cold at 0%. Watch the flame grow with each hit."
		if t.approaching() and t.task in [T.TIRED,T.PERFECT,T.DRIVE,T.DROP,T.LOB,T.BOAST,T.HEAT,T.RECEIVE]:
			var diff := t.game.ball.position-p.position
			var lead := 1.68 if t.task==T.TIRED else 1.06
			if diff.z>=-lead and diff.z<-.22 and absf(diff.x)<1.2:
				tip.text = "RELEASE NOW"
	# Use wall time so the release cue stays readable even at contact speed.
	tip.modulate.a = .85 + .15*cos(Time.get_ticks_msec()*.012) if tip.text=="RELEASE NOW" else 1.0
	strip.text = "[%s] Skip Step     [%s] Retry Feed     [%s] Exit Tutorial"%[glyph("tutorial_skip",pad),glyph("tutorial_retry",pad),pad_name(C.PAUSE_PAD) if pad else key(C.PAUSE_KEY)]
	reset_size()

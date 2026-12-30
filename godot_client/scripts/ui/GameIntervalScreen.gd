extends PanelScreen

signal advance
var clock: Label
var summary: Label
var next: Button

func _ready() -> void:
	super()
	summary = label("")
	summary.add_theme_color_override("font_color",Color("69edff"))
	label("INTERVAL")
	clock = label("")
	clock.add_theme_font_override("font",preload("res://resources/ui/900.tres"))
	clock.add_theme_font_size_override("font_size",64)
	clock.modulate = Color("ffea39")
	next = action("Start next game    Enter / A",advance.emit)
	next.alignment = HORIZONTAL_ALIGNMENT_CENTER

func refresh(m: MatchManager, players: Array[String]) -> void:
	var w := m.rules.server
	var score := m.rules.history[-1]
	summary.text = "GAME TO %s\n%d–%d   ·   Games %d–%d   ·   Last rally %d shots" % [players[w].to_upper(),score[w],score[1-w],m.rules.games[0],m.rules.games[1],m.hits]
	summary.add_theme_font_size_override("font_size",22)
	var seconds := maxi(0,ceili(120-m.elapsed))
	clock.text = "%d:%02d" % [floori(seconds/60.0),seconds%60]
	if m.skips.has(true):
		next.text = "WAITING FOR "+players[m.skips.find(false)].to_upper() if m.skips.has(false) else "NEXT GAME"
	elif not m.cpu[0] and not m.cpu[1]:
		next.text = "NEXT GAME    SPACE + ENTER / BOTH PADS A"

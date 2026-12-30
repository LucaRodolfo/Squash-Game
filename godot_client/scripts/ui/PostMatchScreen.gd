extends PanelScreen

func row(title: String, a: String, b: String, header: bool = false) -> void:
	var line := HBoxContainer.new()
	list.add_child(line)
	target = line
	for value: String in [title,a,b]:
		var cell := label(value)
		cell.size_flags_horizontal = SIZE_EXPAND_FILL
		cell.clip_text = true
		cell.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		cell.autowrap_mode = TextServer.AUTOWRAP_OFF
		var column := cell.get_index()
		cell.size_flags_stretch_ratio = 1.45 if column==0 else 1.0
		if column==0:
			cell.horizontal_alignment = HORIZONTAL_ALIGNMENT_LEFT
		if header:
			cell.modulate = Color("ff897c" if column==2 else "69edff")
		var rule := StyleBoxFlat.new()
		rule.bg_color = Color.TRANSPARENT
		rule.border_width_bottom = 1
		rule.border_color = Color("afdeff38")
		cell.add_theme_stylebox_override("normal",rule)
	target = list

func populate(m: MatchManager, players: Array[String], winner: int, actions: Dictionary) -> void:
	var heading := label("You win the match!" if players[winner]=="You" else players[winner]+" wins the match",true)
	heading.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	heading.modulate = Color("ffea39")
	var strip := PackedStringArray()
	var bagel := false
	for score: Vector2i in m.rules.history:
		strip.append("%d–%d"%[score.x,score.y])
		bagel = bagel or score in [Vector2i(11,0),Vector2i(0,11)]
	label("    /    ".join(strip)+("    •    11–0 BAGELED" if bagel else "")).modulate = Color("ffea39")
	row("",players[0],players[1],true)
	row("Games",str(m.rules.games[0]),str(m.rules.games[1]))
	var fields := {"winners":"Winners","errors":"Errors (tin, out)","faults":"Service faults","strokes":"Strokes awarded","tins":"Tins","outs":"Outs","nicks":"Rolling nicks","dives":"Dives"}
	for key: String in fields:
		row(fields[key],str(m.tally[0][key]),str(m.tally[1][key]))
	row("Time on T","%.1f%%"%(100*m.tally[0].near/maxf(.01,m.live_time)),"%.1f%%"%(100*m.tally[1].near/maxf(.01,m.live_time)))
	label("%d rallies   ·   Longest %d shots   ·   %d %s   ·   Peak %.1f mph"%[m.rallies,m.longest,m.lets,"let" if m.lets==1 else "lets",m.peak])
	for key: String in actions:
		if items.size()%2==0:
			target = HBoxContainer.new()
			list.add_child(target)
		var button := action(key,actions[key])
		button.alignment = HORIZONTAL_ALIGNMENT_CENTER
	target = list

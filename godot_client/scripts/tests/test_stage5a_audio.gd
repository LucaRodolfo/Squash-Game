extends SceneTree

const Main = preload("res://scripts/Main.gd")
const Overlay = preload("res://scripts/ui/MusicOverlay.gd")
const Music = preload("res://scripts/audio/MusicManager.gd")
const Audio = preload("res://scripts/audio/AudioManager.gd")
const Listener = preload("res://scripts/audio/MatchAudio.gd")
const Sandbox = preload("res://scripts/Stage3PlayerTest.gd")
var failed := false

func _initialize() -> void:
	run.call_deferred()

func check(ok: bool,message: String) -> void:
	if not ok:
		push_error(message)
		failed = true

func check_impact(sound: Audio,previous: int,count: int,label: String) -> void:
	var sfx := AudioServer.get_bus_index(&"SFX")
	var master := AudioServer.get_bus_index(&"Master")
	check(not AudioServer.is_bus_mute(sfx) and not AudioServer.is_bus_mute(master),label+" unmuted buses")
	check(sound.impact_cursor==(previous+count)%sound.impact_players.size(),label+" voice count")
	for i: int in count:
		var player := sound.impact_players[(previous+i)%sound.impact_players.size()]
		var sample := player.stream as AudioStreamWAV
		check(player.playing and player.bus==&"SFX" and player.volume_db+AudioServer.get_bus_volume_db(sfx)+AudioServer.get_bus_volume_db(master)>-80,label+" active SFX voice")
		check(sample!=null and sample.format==AudioStreamWAV.FORMAT_16_BITS and sample.mix_rate in [32000,48000] and sample.get_length()>0,label+" PCM")
		if sample:
			var data := sample.data
			var peak := 0
			for offset: int in range(0,data.size(),2):
				peak = maxi(peak,absi(data.decode_s16(offset)))
			check(peak==32767,label+" normalized PCM")

func check_ball_impacts(ball: SquashBall,listener: Listener,sound: Audio) -> void:
	var previous: int
	var equal_speed_stream: AudioStreamWAV
	for surface: StringName in [&"front",&"side",&"back"]:
		previous = sound.impact_cursor
		sound.rng.seed = 12345
		match surface:
			&"front": ball.hit_front_wall.emit(Vector3.ZERO,20)
			&"side": ball.hit_side_wall.emit(Vector3.ZERO,1,20)
			&"back": ball.hit_back_wall.emit(Vector3.ZERO,20)
		listener.flush_wall()
		check_impact(sound,previous,1,str(surface)+" wall")
		var stream := sound.impact_players[previous].stream as AudioStreamWAV
		check(stream.get_meta(&"impact_surface")==surface and stream.get_meta(&"impact_source")=="wall","wall source routing")
		check(is_equal_approx(stream.get_length(),.155),"wall exact layer duration")
		var take := int(stream.get_meta(&"impact_variant"))%3
		check(stream.data==sound.impacts.velocity_clip("wall",20,30,take).data,"wall PCM from web synthesis")
		if equal_speed_stream:
			check(stream.data==equal_speed_stream.data,"same sound across wall surfaces")
		equal_speed_stream = stream
	previous = sound.impact_cursor
	ball.hit_front_wall.emit(Vector3.ZERO,20)
	ball.hit_tin.emit(Vector3.ZERO)
	listener.flush_wall()
	check_impact(sound,previous,1,"tin replaces wall")
	var tin_stream := sound.impact_players[previous].stream as AudioStreamWAV
	check(tin_stream.get_meta(&"impact_source")=="tin" and is_equal_approx(tin_stream.get_length(),.52),"tin metallic source and duration")
	check(tin_stream.data!=equal_speed_stream.data,"tin distinct from wall")
	check(listener.pending_wall<0,"tin override")
	previous = sound.impact_cursor
	ball.bounced_floor.emit(Vector3.ZERO,1,4)
	check_impact(sound,previous,1,"floor bounce")
	previous = sound.impact_cursor
	ball.bounced_floor.emit(Vector3.ZERO,2,0)
	check_impact(sound,previous,0,"silent roll end")

func check_original_samples(sound: Audio) -> void:
	var source := sound.impacts
	var counts := {"wall":903,"floor":303,"tin":3,"nick":3,"strike":6}
	for key: String in counts:
		var records: Array = source.Manifest.CLIPS[key]
		var atlas: AudioStreamWAV = source.ATLASES[key]
		check(records.size()==counts[key],key+" source variants")
		check(atlas.format==AudioStreamWAV.FORMAT_16_BITS and not atlas.stereo and atlas.mix_rate==(32000 if key=="strike" else 48000),key+" uncompressed source format")
		var original := FileAccess.get_file_as_bytes("res://assets/audio/sfx/original-"+key+".wav")
		check(atlas.data==original.slice(44),key+" imported source PCM")
		var last: Array = records.back()
		check(atlas.data.size()==(int(last[0])+int(last[1]))*2,key+" source length")
		for index: int in [0,records.size()-1]:
			var sample := source.clip(key,index)
			check(sample.get_length()>0 and is_equal_approx(float(sample.get_meta(&"impact_peak")),float(records[index][2])),key+" peak restoration")
	var soft := source.velocity_clip("wall",0,30,0)
	var hard := source.velocity_clip("wall",30,30,0)
	check(float(hard.get_meta(&"impact_peak"))>float(soft.get_meta(&"impact_peak")),"wall velocity level")
	check(source.velocity_clip("wall",40,30,0).data==hard.data,"wall speed clamp")
	check(source.velocity_clip("floor",-1,10,0).data==source.velocity_clip("floor",0,10,0).data,"floor speed clamp")

func check_scene_impacts() -> void:
	var stage := preload("res://scenes/Stage3PlayerTest.tscn").instantiate() as Sandbox
	root.add_child(stage)
	var test_levels := SettingsManager.new()
	test_levels.set_level(&"Master",1.0,false)
	test_levels.set_level(&"SFX",.8,false)
	stage.ball.active = false
	var listener: Listener
	for child: Node in stage.get_children():
		if child is Listener:
			listener = child
	check(listener!=null,"Stage3PlayerTest impact listener")
	if listener:
		check_ball_impacts(stage.ball,listener,stage.impact_audio)
		var previous := stage.impact_audio.impact_cursor
		stage.one.ball_struck.emit(0,0,20,true)
		check_impact(stage.impact_audio,previous,2,"Stage3PlayerTest racket")
	await create_timer(.6,true,false,true).timeout
	stage.free()
	await create_timer(.2,true,false,true).timeout
	var app := preload("res://scenes/Main.tscn").instantiate() as Main
	root.add_child(app)
	app.settings.values.voice = false
	app.mode = 2
	app.play()
	test_levels.set_level(&"Master",1.0,false)
	test_levels.set_level(&"SFX",.8,false)
	listener = null
	for child: Node in app.manager.get_children():
		if child is Listener:
			listener = child
	check(listener!=null,"Main MatchScene impact listener")
	if listener:
		check_ball_impacts(app.world.ball,listener,app.sound)
		# Confirm the real scene flushes a queued wall on its normal physics tick.
		var previous := app.sound.impact_cursor
		app.world.ball.hit_front_wall.emit(Vector3.ZERO,30)
		await physics_frame
		await physics_frame
		check_impact(app.sound,previous,1,"Main automatic wall flush")
	await create_timer(.6,true,false,true).timeout
	app.soundtrack.stop()
	for child: Node in app.sound.get_children():
		if child is AudioStreamPlayer:
			child.stop()
	await create_timer(.2,true,false,true).timeout
	app.free()
	await create_timer(.35,true,false,true).timeout

func run() -> void:
	check(load("res://default_bus_layout.tres") is AudioBusLayout,"bus layout")
	for bus: StringName in [&"Master",&"SFX",&"Music",&"UI"]:
		var index := AudioServer.get_bus_index(bus)
		check(index>=0 and (index==0 or AudioServer.get_bus_send(index)==&"Master"),bus)
	if failed:
		quit(1)
		return
	var prefs := SettingsManager.new()
	prefs.apply_audio()
	var sound := Audio.new()
	root.add_child(sound)
	sound.start(prefs)
	var bank := sound.bank
	check_original_samples(sound)
	check(sound.impacts.strikes.size()==6 and bank.shoes.size()==6 and bank.cues.size()==12 and bank.claps.size()==32,"sample counts")
	for group: Array in [sound.impacts.strikes,bank.shoes,bank.cues.values(),bank.claps]:
		for sample: AudioStreamWAV in group:
			check(sample!=null and sample.get_length()>0 and sample.mix_rate==32000,"generated WAV")
	for takes: Array in bank.variants.values():
		for take: AudioStreamWAV in takes:
			check(take!=null and take.get_length()>0,"noise variations")
	for sample: AudioStreamWAV in sound.impacts.strikes+bank.shoes:
		var data := sample.data
		var peak := 0
		for i: int in range(0,data.size(),2):
			peak = maxi(peak,absi(data.decode_s16(i)))
		check(peak==32767 and data.decode_s16(0)==0 and data.decode_s16(data.size()-2)==0,"normalization and seams")
	var fixture := load("res://assets/audio/sfx/court-audio.wav") as AudioStreamWAV
	check(fixture!=null and fixture.get_length()>0,"court recording")
	check(Music.TRACKS.size()==13,"track count")
	for file: String in Music.TRACKS.values():
		var mp3 := load("res://assets/audio/music/"+file) as AudioStreamMP3
		check(mp3!=null and mp3.get_length()>0 and not mp3.loop,file)
	var overlay := preload("res://scenes/ui/MusicOverlay.tscn").instantiate() as Overlay
	root.add_child(overlay)
	var music := Music.new()
	root.add_child(music)
	music.menu_visible = true
	prefs.values.musicVolume = 0.0
	prefs.apply_audio()
	music.start(prefs,overlay)
	check(not music.playing and not overlay.visible,"muted startup")
	prefs.values.musicVolume = .3
	prefs.apply_audio()
	var seen: Array[String] = []
	for i: int in 13:
		check(music.playing and overlay.visible and overlay.track.text==music.current.to_upper() and not seen.has(music.current),"playlist "+music.current)
		seen.append(music.current)
		await create_timer(.06).timeout
		overlay.skip_requested.emit()
	check(music.current!=seen.back(),"shuffle boundary")
	var title := music.current
	for key: String in ["masterVolume","volume","musicVolume"]:
		var bus: String = {"masterVolume":"Master","volume":"SFX","musicVolume":"Music"}[key]
		var index := AudioServer.get_bus_index(bus)
		var mute: String = {"Master":"masterMuted","SFX":"sfxMuted","Music":"musicMuted"}[bus]
		prefs.values[key] = 0.0
		prefs.apply_audio()
		check(AudioServer.is_bus_mute(index),bus+" zero")
		if bus=="SFX":
			check(AudioServer.is_bus_mute(AudioServer.get_bus_index("UI")),"UI mute")
		if bus=="Music":
			check(music.stream_paused and not overlay.visible and overlay.track.text.is_empty(),"silent music")
		prefs.values[key] = .42
		prefs.values[mute] = true
		prefs.apply_audio()
		check(AudioServer.is_bus_mute(index),bus+" mute")
		prefs.values[mute] = false
		prefs.apply_audio()
		check(not AudioServer.is_bus_mute(index) and is_equal_approx(AudioServer.get_bus_volume_db(index),linear_to_db(.42)),bus+" level")
	check(music.playing and not music.stream_paused and title==music.current and overlay.visible,"resume")
	for i: int in 60:
		music.mix(.05,true,true,true)
	check(is_equal_approx(music.gain,.18),"slow priority")
	for level: float in [.26,.54,1.0]:
		for i: int in 80:
			music.mix(.05,level<1,false,level==.26)
		check(is_equal_approx(music.gain,level),"music gain")
	prefs.path = "user://audio-test-%s.cfg"%Time.get_ticks_usec()
	check(prefs.save()==OK,"save settings")
	var restored := SettingsManager.new()
	restored.path = prefs.path
	restored.restore()
	check(restored.values==prefs.values,"restore settings")
	DirAccess.remove_absolute(ProjectSettings.globalize_path(prefs.path))
	var game := MatchManager.new()
	root.add_child(game)
	var ball := SquashBall.new()
	game.add_child(ball)
	var pair: Array[SquashPlayer] = [SquashPlayer.new(),SquashPlayer.new()]
	pair[1].player_id = 1
	for p: SquashPlayer in pair:
		p.ball = ball
		game.add_child(p)
	game.start(ball,pair,0,3)
	var listener := Listener.new()
	listener.attach(game,sound,["A","B"])
	var previous := sound.impact_cursor
	pair[0].ball_struck.emit(0,0,8,true)
	check_impact(sound,previous,1,"soft racket strike")
	var first := sound.last_strike
	previous = sound.impact_cursor
	pair[1].ball_struck.emit(1,0,44,false)
	check_impact(sound,previous,1,"hard racket strike")
	check(first>=0 and first!=sound.last_strike,"nonrepeating strikes")
	check_ball_impacts(ball,listener,sound)
	ball.hit_side_wall.emit(Vector3.ZERO,1,12)
	ball.rolling_nick_triggered.emit(Vector3.ZERO)
	check(listener.pending_wall<0,"nick override")
	pair[0].dive_started.emit(0)
	listener.movement(pair[0],listener.feet[0],1.0/240)
	game.change(MatchManager.State.RALLY)
	listener.feet[0].split = .136
	listener.movement(pair[0],listener.feet[0],1.0/240)
	check(sound.last_shoe>=0,"split landing")
	pair[0].velocity = Vector2(0,-3)
	listener.movement(pair[0],listener.feet[0],.01)
	var stride := listener.feet[0].stride
	pair[0].velocity = Vector2(0,3)
	listener.movement(pair[0],listener.feet[0],.01)
	check(stride>0 and is_zero_approx(listener.feet[0].stride),"reverse stride")
	game.rules.points[1] = 10
	game.finish(1,"WINNER")
	game.change(MatchManager.State.GAME_OVER)
	check(sound.applause_seconds==2.5,"game applause")
	game.match_ended.emit(1)
	check(sound.applause_seconds==4.5,"match applause")
	game.course_complete.emit()
	check(sound.applause_seconds==3,"course applause")
	sound.click()
	await create_timer(.2).timeout
	game.free()
	music.free()
	overlay.free()
	sound.free()
	# Let the audio thread retire stopped streams before engine shutdown.
	await create_timer(.35,true,false,true).timeout
	await check_scene_impacts()
	if failed:
		quit(1)
	else:
		print("Stage 5A audio passed")
		quit(0)

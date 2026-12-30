extends Node

const Bank = preload("res://scripts/audio/CourtSound.gd")
var bank := Bank.new()
var impacts := preload("res://scripts/audio/OriginalImpactBank.gd").new()
var rng := RandomNumberGenerator.new()
var prefs: SettingsManager
var fx: AudioStreamPlaybackPolyphonic
var ui: AudioStreamPlaybackPolyphonic
var impact_players: Array[AudioStreamPlayer] = []
var impact_cursor := 0
var last_strike := -1
var last_shoe := -1
var next_chirp := 0.0
var foot_next := Vector2.ZERO
var pair_due := 0.0
var pair_gain := 0.0
var pair_index := 0
var applause_start := 0.0
var applause_seconds := 0.0
var clap_index := 0
var clap_due := 0.0
var voice := ""
var tts := false

func start(settings: SettingsManager) -> void:
	process_mode = PROCESS_MODE_ALWAYS
	prefs = settings
	prefs.audio_changed.connect(check_voice)
	fx = pool(&"SFX",32)
	start_impacts()
	ui = pool(&"UI",4)
	get_tree().node_added.connect(hook_button)
	tts = DisplayServer.get_name()!="headless" and DisplayServer.has_feature(DisplayServer.FEATURE_TEXT_TO_SPEECH)
	if tts:
		for v: Dictionary in DisplayServer.tts_get_voices():
			var language := str(v.language).to_lower().replace("_","-")
			if language.begins_with("en-gb"):
				voice = v.id
				break
			if voice.is_empty() and language.begins_with("en"):
				voice = v.id

func pool(bus: StringName,count: int) -> AudioStreamPlaybackPolyphonic:
	var player := AudioStreamPlayer.new()
	var stream := AudioStreamPolyphonic.new()
	stream.polyphony = count
	player.stream = stream
	player.bus = bus
	add_child(player)
	player.play()
	return player.get_stream_playback() as AudioStreamPlaybackPolyphonic

# Separate non-positional voices keep ball impacts independent of other effects.
func start_impacts() -> void:
	for i: int in 32:
		var player := AudioStreamPlayer.new()
		player.bus = &"SFX"
		add_child(player)
		impact_players.append(player)

func play_impact(stream: AudioStreamWAV,gain: float = 1,rate: float = 1) -> void:
	if gain<.001 or Engine.time_scale>4:
		return
	# Restore the original synthesis amplitude after PCM peak normalization.
	var level := gain*float(stream.get_meta(&"impact_peak",1.0))
	var player := impact_players[impact_cursor]
	impact_cursor = (impact_cursor+1)%impact_players.size()
	player.stop()
	player.stream = stream
	player.volume_db = linear_to_db(level)
	player.pitch_scale = rate
	player.play()

func hook_button(node: Node) -> void:
	if node is BaseButton and get_parent().is_ancestor_of(node) and not node.pressed.is_connected(click):
		node.pressed.connect(click)

func click() -> void:
	ui.play_stream(bank.cues[&"click"],0,0,1,AudioServer.PLAYBACK_TYPE_STREAM,&"UI")

func play(stream: AudioStreamWAV,gain: float = 1,rate: float = 1) -> void:
	if gain>=.001 and Engine.time_scale<=4:
		fx.play_stream(stream,0,linear_to_db(gain),rate,AudioServer.PLAYBACK_TYPE_STREAM,&"SFX")

func cue(key: StringName,gain: float = 1) -> void:
	if bank.variants.has(key):
		play(bank.variants[key][rng.randi_range(0,5)],gain)
	else:
		play(bank.cues[key],gain)

func hit(speed: float) -> void:
	var k := clampf((speed-8)/29,0,1)
	var angle := k*k*(3-2*k)*PI*.5
	var gain := .29+.61*k
	var rate := .91+k*.1+rng.randf()*.08
	last_strike = (last_strike+rng.randi_range(1,2))%3
	play_impact(impacts.strikes[last_strike],gain*cos(angle),rate)
	play_impact(impacts.strikes[3+last_strike],gain*sin(angle),rate)

func wall(speed: float,surface: StringName = &"front") -> void:
	# All wall surfaces use the same Web Audio wall() synthesis.
	var stream := impacts.velocity_clip("wall",speed,30,rng.randi_range(0,2))
	stream.set_meta(&"impact_surface",surface)
	play_impact(stream)

func floor_hit(speed: float) -> void:
	play_impact(impacts.velocity_clip("floor",speed,10,rng.randi_range(0,2)))

func tin() -> void:
	play_impact(impacts.clip("tin",rng.randi_range(0,2)))

func nick() -> void:
	play_impact(impacts.clip("nick",rng.randi_range(0,2)))

func squeak(i: int,strength: float = 1) -> void:
	var now := Time.get_ticks_usec()*.000001
	var gap := .1 if strength<1 else 0.0
	if now<foot_next[i]+gap or now<next_chirp+gap:
		return
	var pair := strength==1 and rng.randf()<.33
	foot_next[i] = now+(.42 if pair else .31)
	next_chirp = now+(.32 if pair else .17)
	last_shoe = (last_shoe+rng.randi_range(1,5))%6
	var gain := (.07+rng.randf()*.045)*strength
	play(bank.shoes[last_shoe],gain,.91+.17*rng.randf())
	if pair:
		pair_index = (last_shoe+1)%3
		pair_gain = gain*.69
		pair_due = now+.089+rng.randf()*.055

func applause(seconds: float) -> void:
	if Engine.time_scale>4:
		return
	applause_seconds = seconds
	applause_start = Time.get_ticks_usec()*.000001
	clap_index = 0
	clap_due = applause_start+rng.randf()*.04

func _process(_dt: float) -> void:
	var now := Time.get_ticks_usec()*.000001
	if pair_due>0 and now>=pair_due:
		play(bank.shoes[pair_index],pair_gain,1.02)
		pair_due = 0
	var n := floori(applause_seconds*55)
	while clap_index<n and now>=clap_due:
		if now-clap_due<.1:
			play(bank.claps[rng.randi_range(0,31)],(.08*sin(PI*clap_index/n)+.01)/.09)
		clap_index += 1
		clap_due = applause_start+clap_index*applause_seconds/n+rng.randf()*.04

func speaking() -> bool:
	return tts and DisplayServer.tts_is_speaking()

func hush() -> void:
	if tts:
		DisplayServer.tts_stop()

func check_voice() -> void:
	if not prefs.values.voice or speech_volume()==0:
		hush()

func speech_volume() -> int:
	if prefs.values.masterMuted or prefs.values.sfxMuted:
		return 0
	return roundi(100*prefs.values.masterVolume*prefs.values.volume)

func say(words: String) -> void:
	if tts and prefs.values.voice and speech_volume()>0 and Engine.time_scale<=4:
		DisplayServer.tts_speak(words.replace("–"," ").replace("-all"," all"),voice,speech_volume(),1,1.12,0,true)

func _exit_tree() -> void:
	hush()

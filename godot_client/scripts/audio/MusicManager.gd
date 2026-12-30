extends AudioStreamPlayer

const Overlay = preload("res://scripts/ui/MusicOverlay.gd")
const TRACKS := {
	"Rue Royale": "atlasaudio-house-518082.mp3",
	"Night Swim": "atlasaudio-house-593049.mp3",
	"Velvet Filter": "aurec-filter-house-590524.mp3",
	"Club Privé": "aurec-house-575916.mp3",
	"Cala Blanca": "aurec-ibiza-house-591481.mp3",
	"Apricot Sky": "aurec-sunset-house-598438.mp3",
	"After Hours": "danyvin-house-dance-641390.mp3",
	"Silk & Soda": "iepmusic-house-house-music-650962.mp3",
	"Blue Hour": "kulakovka-ambient-house-624653.mp3",
	"Suite 909": "monume-house-629802.mp3",
	"Palm Shadows": "sunset-house-grooves-deep-house-sunset-538759.mp3",
	"Last Light": "sunset-house-grooves-sunset-house-classic-538760.mp3",
	"In Transit": "tape-echo-house-flying-580004.mp3"
}

var prefs: SettingsManager
var overlay: Overlay
var settings_label: Label
var queue: Array[String] = []
var failed: Dictionary[String,bool] = {}
var current := ""
var menu_visible := false
var gain := 0.0
var rng := RandomNumberGenerator.new()

func start(settings: SettingsManager,display: Overlay) -> void:
	process_mode = PROCESS_MODE_ALWAYS
	bus = &"Music"
	prefs = settings
	overlay = display
	overlay.skip_requested.connect(next)
	finished.connect(next)
	prefs.audio_changed.connect(sync)
	sync()

func sync() -> void:
	if AudioServer.is_bus_mute(AudioServer.get_bus_index(bus)):
		stream_paused = true
		gain = 0
		volume_linear = 0
		display_title("")
	elif stream == null:
		next()
	elif stream_paused:
		stream_paused = false
		display_title(current)

func refill() -> void:
	for title: String in TRACKS:
		if not failed.has(title):
			queue.append(title)
	for i: int in range(queue.size()-1,0,-1):
		swap(i,rng.randi_range(0,i))
	if queue.size()>1 and queue[0]==current:
		swap(0,rng.randi_range(1,queue.size()-1))

func swap(i: int,j: int) -> void:
	var temp := queue[i]
	queue[i] = queue[j]
	queue[j] = temp

func next() -> void:
	if AudioServer.is_bus_mute(AudioServer.get_bus_index(bus)):
		return
	stop()
	stream = null
	gain = 0
	volume_linear = 0
	while failed.size()<TRACKS.size():
		if queue.is_empty():
			refill()
		current = queue.pop_front()
		var path := "res://assets/audio/music/"+str(TRACKS[current])
		if ResourceLoader.exists(path):
			stream = load(path) as AudioStreamMP3
			if stream and stream.get_length()>0:
				play()
				if playing:
					display_title(current)
					return
		failed[current] = true
		stream = null
	current = ""
	display_title("")

func display_title(title: String) -> void:
	overlay.track.text = title.to_upper()
	if is_instance_valid(overlay.dock):
		overlay.dock.visible = not title.is_empty()
	if menu_visible and not title.is_empty():
		overlay.now_playing(title)
	else:
		overlay.hide()
	if is_instance_valid(settings_label):
		settings_label.text = "Music Volume    %d%%    %s"%[roundi(prefs.values.musicVolume*100),title]

func mix(dt: float,in_game: bool,slow: bool,speaking: bool) -> void:
	if not playing or stream_paused:
		return
	var target := .18 if slow else .26 if speaking else .54 if in_game else 1.0
	var gap := target-gain
	gain = target if absf(gap)*float(prefs.values.musicVolume)<.0005 else gain+gap*(1-exp(-minf(dt,.05)*(11 if gap<0 else 3.8)))
	volume_linear = gain

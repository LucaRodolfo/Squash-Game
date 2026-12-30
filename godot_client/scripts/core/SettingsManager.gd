class_name SettingsManager
extends RefCounted

const OPTIONS := {"graphics":["Performance","Balanced","Cinematic","+Ultra"],"difficulty":["Riley","Morgan","Casey"],"aimMode":["Swipe","Precision"],"bestOf":[1,3,5],"pace":[.55,.7,.85,1.0],"court":["Pro Glass","Club","Rooftop","Open Meadow"]}
signal audio_changed

var path: String = "user://settings.cfg"
var values: Dictionary = {"gameplayComplete":false,"rulesComplete":false,"aimMode":0,"female":false,"characterChosen":false,"masterVolume":1.0,"masterMuted":false,"sfxMuted":false,"musicMuted":false,"volume":.8,"musicVolume":.3,"voice":true,"landing":true,"prediction":true,"comicLabels":true,"shotInfo":true,"indicatorOpacity":100,"graphics":1,"adaptiveCinema":false,"supersample":false,"performanceStats":false,"courtIntro":true,"replay":false,"celebrations":true,"dynamicCamera":true,"shake":true,"rumble":true,"autoMove":false,"fullscreen":true,"pace":.85,"sensitivity":1.0,"difficulty":1,"court":0,"bestOf":5,"power":.5,"legs":.5,"name":""}

func _user_file() -> bool:
	return path.begins_with("user://") and path.trim_prefix("user://").is_valid_filename()

func restore() -> void:
	if not _user_file() or not FileAccess.file_exists(path):
		return
	var file := ConfigFile.new()
	if file.load(path)!=OK:
		return
	for key: String in values:
		var v: Variant = file.get_value("preferences",key,values[key])
		if key=="court" and v is String:
			v = {"championship":0,"neon":2,"meadow":3,"court_meadow":3,"court_club":1,"court_rooftop":2}.get(v,0)
		if typeof(v)!=typeof(values[key]):
			continue
		if OPTIONS.has(key):
			if key in ["pace","bestOf"]:
				if not OPTIONS[key].has(v):
					continue
			elif v<0 or v>=OPTIONS[key].size():
				continue
		if key in ["masterVolume","volume","musicVolume","power","legs"]:
			v = clampf(v,0,1)
		elif key=="indicatorOpacity":
			v = clampi(v,0,100)
		elif key=="sensitivity":
			v = clampf(v,.3,2.5)
		elif key=="name":
			v = str(v).left(14)
		values[key] = v

func save() -> Error:
	if not _user_file():
		return ERR_INVALID_PARAMETER
	var file := ConfigFile.new()
	for key: String in values:
		file.set_value("preferences",key,values[key])
	return file.save(path)

func apply(world: Node) -> void:
	const Graphics = preload("res://scripts/GraphicsPresets.gd")
	Graphics.apply(world.get_node("World"),world.get_node("Key"),world.get_node("Spot"),values.graphics,values.court)
	if world.get("atmosphere") != null:
		world.atmosphere.configure(values.graphics,values.court)
		if world.get("arena") != null:
			Graphics.arena_finish(world.arena,values.graphics,values.court)
	world.get_viewport().scaling_3d_scale = 1.25 if values.graphics==3 and values.supersample else 1.0
	apply_audio()

func apply_audio() -> void:
	set_level("Master",values.masterVolume,values.masterMuted)
	set_level("Music",values.musicVolume,values.musicMuted)
	set_level("SFX",values.volume,values.sfxMuted)
	set_level("UI",values.volume,values.sfxMuted)
	audio_changed.emit()

func set_level(bus: StringName,value: float,muted: bool) -> void:
	var index := AudioServer.get_bus_index(bus)
	var level := clampf(value,0,1) if is_finite(value) else 0.0
	AudioServer.set_bus_volume_db(index,linear_to_db(level) if level>0 else -80.0)
	AudioServer.set_bus_mute(index,muted or level==0)



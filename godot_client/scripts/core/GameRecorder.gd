class_name GameRecorder
extends Node

signal notice(text: String)
const ENCODER := "res://.encoder/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v7.1.exe"
var recording: bool
var finishing: bool
var audio := AudioEffectRecord.new()
var capture_sound: bool
var worker := Thread.new()
var stream: FileAccess
var base: String
var output: String
var frames: int
var started: int
var encoder: String
var destination: String

func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	encoder = OS.get_environment("BAGELED_FFMPEG")
	if encoder.is_empty():
		encoder = ProjectSettings.globalize_path(ENCODER)
	destination = OS.get_system_dir(OS.SYSTEM_DIR_MOVIES)
	if not DirAccess.dir_exists_absolute(destination):
		destination = OS.get_user_data_dir()

func toggle() -> void:
	if finishing:
		return
	if recording:
		stop()
		return
	if not FileAccess.file_exists(encoder):
		notice.emit("Recording unavailable   /   Set BAGELED_FFMPEG")
		return
	var stamp := Time.get_datetime_string_from_system().replace(":","-")
	var namepart := "Bageled-"+stamp+"-"+str(Time.get_ticks_usec())
	base = OS.get_user_data_dir().path_join(namepart)
	output = destination.path_join(namepart)
	stream = FileAccess.open(base+".mjpg",FileAccess.WRITE)
	if not stream:
		notice.emit("Recording failed")
		return
	frames = 0
	capture_sound = DisplayServer.get_name()!="headless"
	if capture_sound:
		AudioServer.add_bus_effect(0,audio)
		audio.set_recording_active(true)
	started = Time.get_ticks_usec()
	recording = true
	notice.emit("Recording   /   F8 to stop")

func capture(image: Image) -> void:
	if image==null or image.is_empty():
		return
	var w := image.get_width()
	var h := image.get_height()
	var unit := mini(floori(w/16.0),floori(h/9.0))
	if unit<1:
		return
	if w!=unit*16 or h!=unit*9:
		image = image.get_region(Rect2i(floori((w-unit*16)*.5),floori((h-unit*9)*.5),unit*16,unit*9))
	if image.get_width()!=1280:
		image.resize(1280,720)
	if not stream.store_buffer(image.save_jpg_to_buffer(.9)):
		stop()
		return
	frames += 1

func _process(_dt: float) -> void:
	if finishing and not worker.is_alive():
		finish()
	if recording and Time.get_ticks_usec()-started>=frames*(1000000.0/60):
		capture(get_viewport().get_texture().get_image())

func stop() -> void:
	if not recording:
		return
	recording = false
	var duration := (Time.get_ticks_usec()-started)*.000001
	stream.close()
	var track: AudioStreamWAV
	if capture_sound:
		audio.set_recording_active(false)
		if duration>.25 and frames>=2:
			track = audio.get_recording()
	for i: int in AudioServer.get_bus_effect_count(0):
		if AudioServer.get_bus_effect(0,i)==audio:
			AudioServer.remove_bus_effect(0,i)
			break
	if frames<2:
		DirAccess.remove_absolute(base+".mjpg")
		notice.emit("Recording was too short")
		return
	var sound := track!=null and track.get_length()>0 and track.save_to_wav(base+".wav")==OK
	finishing = true
	notice.emit("Saving clip…")
	if worker.start(encode.bind(duration,sound))!=OK:
		finishing = false
		notice.emit("Could not start encoder")

func encode(duration: float,sound: bool) -> String:
	var args := PackedStringArray(["-nostdin","-loglevel","error","-n","-f","mjpeg","-framerate",str(clampf(frames/duration,.1,60)),"-i",base+".mjpg"])
	if sound:
		args.append_array(["-i",base+".wav"])
	else:
		args.append_array(["-f","lavfi","-i","anullsrc=cl=stereo:r=48000"])
	args.append_array(["-af","apad","-t",str(duration),"-r","60","-pix_fmt","yuv420p","-ac","2","-b:v","2M","-b:a","96k"])
	var result := ""
	for mp4: bool in [true,false]:
		var path := output+(".mp4" if mp4 else ".webm")
		var codecs := PackedStringArray(["-c:v","libx264" if mp4 else "libvpx","-c:a","aac" if mp4 else "libopus",path])
		var log: Array = []
		if OS.execute(encoder,args+codecs,log,true,false)==0:
			result = path
			break
	DirAccess.remove_absolute(base+".mjpg")
	if sound:
		DirAccess.remove_absolute(base+".wav")
	return result

func finish() -> void:
	var path: String = worker.wait_to_finish()
	finishing = false
	notice.emit("Recording failed" if path.is_empty() else "Saved   /   "+path)

func _exit_tree() -> void:
	stop()
	if finishing:
		finish()

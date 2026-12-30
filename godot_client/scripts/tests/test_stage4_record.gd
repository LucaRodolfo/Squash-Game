extends SceneTree

func _initialize() -> void:
	run.call_deferred()

func run() -> void:
	var rec := GameRecorder.new()
	root.add_child(rec)
	rec.destination = OS.get_user_data_dir()
	rec.toggle()
	if not rec.recording:
		quit(1)
		return
	var img := Image.create(1280,720,false,Image.FORMAT_RGB8)
	for i: int in 10:
		img.fill(Color.from_hsv(.1*i,.8,.9))
		rec.capture(img)
	rec.started = Time.get_ticks_usec()-500000
	rec.stop()
	rec.finish()
	var path := rec.output+".mp4"
	var log: Array = []
	var code := OS.execute(rec.encoder,["-hide_banner","-i",path,"-map","0:v","-map","0:a","-f","null","-"],log,true,false)
	var info := str(log)
	if code!=0 or not info.contains("1280x720") or not info.contains("60 fps") or not info.contains("stereo") or not info.contains("time=00:00:00.50"):
		printerr(log)
		code = 1
	else:
		print("Decoded 30 frames at 1280x720 60 fps with stereo audio, duration 0.50 s")
	if FileAccess.file_exists(path):
		DirAccess.remove_absolute(path)
	rec.free()
	quit(code)

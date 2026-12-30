extends SceneTree

const Stage = preload("res://scripts/LookDev.gd")
const SCENE: PackedScene = preload("res://scenes/Stage1LookDev.tscn")

func _initialize() -> void:
	call_deferred("capture")

func capture() -> void:
	var stage := SCENE.instantiate() as Stage
	var args := OS.get_cmdline_user_args()
	stage.tier = 2 if "--cinematic" in args else 3
	if "--balanced" in args:
		stage.tier = 1
	if "--performance" in args:
		stage.tier = 0
	root.add_child(stage)
	stage.body.visible = "--player" in args
	stage.ball.visible = stage.body.visible
	var folder := "res://.godot/court-review/"
	DirAccess.make_dir_recursive_absolute(folder)
	for index: int in Stage.COURTS.size():
		if stage.court != index:
			stage.court = index
			stage.load_court()
		if "--intro" in args:
			const Intro = preload("res://scripts/match/MatchCinematics.gd")
			var camera := root.get_camera_3d()
			camera.position = Intro.INTRO_PATHS[index*3]
			camera.look_at(Intro.INTRO_TARGETS[index])
		for frame: int in 18:
			await RenderingServer.frame_post_draw
		var path := folder + ("court" if args.is_empty() else args[0]) + "_" + Stage.COURTS[index] + ".png"
		var error := root.get_texture().get_image().save_png(path)
		print(path, " ", error_string(error), " draws ", Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME))
		if error != OK:
			quit(1)
			return
	quit()

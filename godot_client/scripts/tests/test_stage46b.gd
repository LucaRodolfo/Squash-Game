extends SceneTree
func _initialize() -> void:
	run.call_deferred()
func run() -> void:
	for girl in [false,true]:
		var rig := preload("res://scenes/characters/CharacterRig.tscn").instantiate() as CharacterRig
		rig.girl = girl
		var actor := SquashPlayer.new()
		root.add_child(actor)
		actor.add_child(rig)
		var player := rig.tree.get_node(rig.tree.anim_player) as AnimationPlayer
		var lib := player.get_animation_library("")
		var skel := rig.modifier.get_skeleton()
		for name in ["Walking","Running","FistPump","Idle","Dive"]:
			assert(lib.has_animation(name))
			var clip := lib.get_animation(name)
			assert(clip.get_track_count()>0)
			print(girl," ",name," ",clip.get_track_count()," ",clip.length)
			for i in clip.get_track_count():
				var path := clip.track_get_path(i)
				assert(clip.track_get_key_count(i)>0 and skel.find_bone(path.get_concatenated_subnames())>=0)
		var socket := skel.find_children("*","BoneAttachment3D",true,false)[0] as BoneAttachment3D
		assert(socket.bone_name=="Bone_012" and socket.get_child_count()>0)
		skel.modifier_callback_mode_process = Skeleton3D.MODIFIER_CALLBACK_MODE_PROCESS_MANUAL
		rig.tree.callback_mode_process = AnimationMixer.ANIMATION_CALLBACK_MODE_PROCESS_MANUAL
		rig.tree.advance(0)
		actor.velocity = Vector2(4,0)
		for frame in 30:
			actor.swing = frame/120.0
			if frame==10:
				actor.struck = true
				actor.ball_struck.emit(0,0,20,true)
			rig._process(1.0/120)
			rig.tree.advance(1.0/120)
			rig.modifier._process_modification_with_delta(1.0/120)
		assert(rig.modifier.action>.5 and rig.modifier.sweep>.5)
		actor.swing = -1
		for state in ["Dive","FistPump"]:
			if state=="Dive":
				actor.dive = 0
			else:
				actor.state = SquashPlayer.State.CELEBRATE
			for frame in 270:
				rig._process(1.0/120)
				rig.tree.advance(1.0/120)
				rig.modifier._process_modification_with_delta(1.0/120)
				if frame==40:
					assert(rig.modifier.weight==0)
					assert(rig.playback.get_current_node()==state)
				if actor.dive>=0:
					actor.dive += 1.0/120
					if actor.dive>=actor.finish:
						actor.dive = -1
			assert(rig.playback.get_current_node()=="Move")
			assert(actor.state!=SquashPlayer.State.CELEBRATE)
		actor.free()
	print("Both rigs passed")
	quit()



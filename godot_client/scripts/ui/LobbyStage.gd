extends SubViewport

const Match = preload("res://scripts/match/MatchScene.gd")
var court := -1
var arena: Node3D
var actors: Array[SquashPlayer] = []

func showcase(settings: SettingsManager, girls: Array[bool], solo: bool, cpu: CPUProfile = null, seat: int = -1) -> void:
	if court != settings.values.court:
		if arena:
			arena.free()
		court = settings.values.court
		var tier: int = settings.values.graphics
		var packed := load("res://assets/courts/court_%s.glb" % Match.COURTS[court]) as PackedScene
		arena = packed.instantiate() as Node3D
		arena.position.z = CourtBounds.LENGTH / 2
		add_child(arena)
		Match.Converter.convert(arena,court>=2,false,false)
		Match.Graphics.apply($World,$Key,$Spot,tier,court)
		Match.Graphics.arena_finish(arena,tier,court)
	for i: int in 2:
		if i==1 and solo:
			if actors.size()==2:
				actors.pop_back().free()
			break
		if actors.size()<=i:
			var athlete := SquashPlayer.new()
			athlete.process_mode = PROCESS_MODE_DISABLED
			athlete.player_id = i
			athlete.position = Vector3(-.35,0,5.56) if i==0 else Vector3(-.32,0,2.8)
			athlete.face = PI-.56 if i==0 else PI+.04
			add_child(athlete)
			actors.append(athlete)
		var actor := actors[i]
		var rig := actor.get_node_or_null("Rig") as CharacterRig
		var kit := cpu.id if cpu and seat==i else ""
		if not rig or rig.girl!=girls[i] or rig.get_meta("kit","")!=kit:
			if rig:
				rig.free()
			rig = CharacterRig.new()
			rig.name = "Rig"
			rig.girl = girls[i]
			rig.set_meta("kit",kit)
			if kit!="":
				cpu.prepare_rig(rig)
			rig.process_mode = PROCESS_MODE_ALWAYS
			actor.add_child(rig)
		for mesh: MeshInstance3D in rig.find_children("*","MeshInstance3D",true,false):
			mesh.set_instance_shader_parameter("meadow",court==3)
			mesh.set_instance_shader_parameter("rooftop",court==2)

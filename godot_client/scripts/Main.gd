extends Node

const World = preload("res://scripts/match/MatchScene.gd")
const Channel = PlayerInputChannel.Channel
const State = MatchManager.State
const PLAYER = preload("res://scenes/player/SquashPlayer.tscn")
const AI := -3
const KB1 := -2
const KB2 := -1
@export var difficulty_profiles: Array[SquashAIController] = [
	preload("res://resources/presets/Riley.tres"),
	preload("res://resources/presets/Morgan.tres"),
	preload("res://resources/presets/Casey.tres")
]
var settings := SettingsManager.new()
var panel: PanelScreen
var focus_stack: Array[Dictionary] = []
const Lobby = preload("res://scripts/ui/MatchLobby.gd")

func remember_panel() -> void:
	if not panel or title_active:
		return
	var index := panel.items.find(get_viewport().gui_get_focus_owner())
	if index<0:
		index = panel.items.find(panel.nav.last)
	focus_stack.append({"screen":panel.name,"index":index})

func restore_panel(id: String) -> void:
	for i: int in range(focus_stack.size()-1,-1,-1):
		if focus_stack[i].screen==id:
			panel.restore_index = focus_stack[i].index
			focus_stack.resize(i)
			return

const Interval = preload("res://scripts/ui/GameIntervalScreen.gd")
const Results = preload("res://scripts/ui/PostMatchScreen.gd")
const Online = preload("res://scripts/ui/OnlineOverlay.gd")
const Music = preload("res://scripts/ui/MusicOverlay.gd")
const Replay = preload("res://scripts/ui/ReplayOverlay.gd")
var sound := preload("res://scripts/audio/AudioManager.gd").new()
var soundtrack := preload("res://scripts/audio/MusicManager.gd").new()
var music: Music
var replay: Replay
const ReplaySystem = preload("res://scripts/replay/ReplaySystem.gd")
var replay_system: ReplaySystem
const Cinematics = preload("res://scripts/match/MatchCinematics.gd")
var cinematics: Cinematics
const Coach = preload("res://scripts/ui/TutorialHUD.gd")
var coach: Coach
var hud: MatchHUD
var world: World
var manager: MatchManager
var online_match: bool 
var mode: int
var seats: Array[int] = [KB1,AI]
# Optional offline opponent for a tournament fixture or -- --cpu=<id>.
var roster_cpu_id := ""
var local_opponent_id := ""
var ranked_match := false
var girls: Array[bool] = [false,true]
var names: Array[String] = ["P1","P2"]
var old_rate: int
var old_steps: int
var title_active: bool
var load_bar: ProgressBar
var load_label: Label
var waiting: Array[String] = []
var loaded: Array[Resource] = []
var settled: float
var playable_courts: Array[int] = []

func title() -> void:
	title_active = true
	screen("MainMenu","11–0    /    BAGELED")
	panel.label("Version: %s — The Bagels and Fries Update" % ProjectSettings.get_setting("application/config/version"))
	load_label = panel.label("Preparing players and court…")
	load_bar = ProgressBar.new()
	load_bar.value = 12
	panel.list.add_child(load_bar)
	if playable_courts.is_empty():
		load_label.text = "No court found. Check assets and reimport the project."
		return
	waiting = ["res://assets/boy.glb","res://assets/girl.glb","res://assets/courts/court_%s.glb"%World.COURTS[settings.values.court]]
	for path: String in waiting:
		if ResourceLoader.load_threaded_request(path)!=OK:
			load_label.text = "Cannot load "+path
			waiting.clear()
			return

func update_title(dt: float) -> void:
	if waiting.is_empty():
		return
	var total := 0.0
	var done := true
	for i: int in waiting.size():
		var progress: Array = []
		var status := ResourceLoader.load_threaded_get_status(waiting[i],progress)
		if status==ResourceLoader.THREAD_LOAD_FAILED or status==ResourceLoader.THREAD_LOAD_INVALID_RESOURCE:
			load_label.text = "Could not load "+waiting[i]
			waiting.clear()
			return
		if status!=ResourceLoader.THREAD_LOAD_LOADED:
			done = false
		total += (1.0 if status==ResourceLoader.THREAD_LOAD_LOADED else float(progress[0]) if not progress.is_empty() else 0.0)*(.25 if i<2 else .5)
	load_bar.indeterminate = total==0
	load_bar.value = 12+88*total
	if done:
		settled += dt
		if settled>=.23:
			for path: String in waiting:
				loaded.append(ResourceLoader.load_threaded_get(path))
			waiting.clear()
			load_bar.hide()
			load_label.hide()
			panel.action("Play",menu)
var recorder := GameRecorder.new()
var record_status := Label.new()
var status_time: float
var guard: float

func _ready() -> void:
	PanelScreen.Focus.install_actions()
	NetworkManager.instance.match_started.connect(begin_network_match)
	NetworkManager.instance.disconnected.connect(network_disconnected)
	NetworkManager.instance.invite_requested.connect(steam_invite)
	old_steps = Engine.max_physics_steps_per_frame
	old_rate = Engine.physics_ticks_per_second
	Engine.physics_ticks_per_second = 240
	get_window().min_size = Vector2i(960,540)
	add_child(recorder)
	$Interface.add_child(record_status)
	record_status.z_index = 100
	record_status.set_anchors_preset(Control.PRESET_CENTER_TOP)
	record_status.grow_horizontal = Control.GROW_DIRECTION_BOTH
	record_status.offset_top = 12
	record_status.offset_bottom = 12
	var recording_box := StyleBoxFlat.new()
	recording_box.bg_color = Color("0e1945f5")
	recording_box.border_color = Color("afdeff38")
	recording_box.set_border_width_all(1)
	recording_box.set_corner_radius_all(6)
	recording_box.content_margin_left = 10
	recording_box.content_margin_right = 10
	recording_box.content_margin_top = 6
	recording_box.content_margin_bottom = 6
	record_status.add_theme_stylebox_override("normal",recording_box)
	record_status.hide()
	record_status.mouse_filter = Control.MOUSE_FILTER_IGNORE
	record_status.focus_mode = Control.FOCUS_NONE
	recorder.notice.connect(func(s: String) -> void:
		record_status.text = s
		status_time = 4
	)
	settings.restore()
	music = preload("res://scenes/ui/MusicOverlay.tscn").instantiate() as Music
	music.prefs = settings
	music.volume_requested.connect(func(value: float) -> void: store_value(value,"musicVolume"))
	$Interface.add_child(music)
	settings.apply_audio()
	add_child(sound)
	sound.start(settings)
	add_child(soundtrack)
	soundtrack.start(settings,music)
	replay = preload("res://scenes/ui/ReplayOverlay.tscn").instantiate() as Replay
	$Interface.add_child(replay)
	for i: int in World.COURTS.size():
		if ResourceLoader.exists("res://assets/courts/court_%s.glb"%World.COURTS[i]):
			playable_courts.append(i)
	if not playable_courts.is_empty() and not playable_courts.has(settings.values.court):
		settings.values.court = playable_courts[0]
	apply_window()
	Input.joy_connection_changed.connect(connection)
	if DisplayServer.get_name()=="headless":
		menu()
	else:
		title()

	if NetworkManager.instance.steam.pending_invite > 0:
		var id: int = NetworkManager.instance.steam.pending_invite
		NetworkManager.instance.steam.pending_invite = 0
		steam_invite.call_deferred(id)

func steam_invite(id: int) -> void:
	menu()
	online(false)
	var room: Online = panel as Online
	room.adapter.host = false
	room.adapter.listen()
	NetworkManager.instance.join_invite(id, room.adapter.options)

func _exit_tree() -> void:
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	Engine.max_physics_steps_per_frame = old_steps
	Engine.physics_ticks_per_second = old_rate
	Engine.time_scale = 1
	get_tree().paused = false

func clear_panel() -> void:
	soundtrack.menu_visible = false
	music.dock = null
	music.menu_badge = false
	music.hide()
	if panel:
		if panel is Lobby:
			(panel as Lobby).release_stage()
		panel.hide()
		panel.name = "Closing%d"%panel.get_instance_id()
		panel.queue_free()
		panel = null

func screen(id: String,title: String) -> void:
	clear_panel()
	music.hide()
	panel = (load("res://scenes/ui/"+id+".tscn") as PackedScene).instantiate() as PanelScreen
	$Interface.add_child(panel)
	restore_panel(id)
	if not title.is_empty():
		panel.label(title,true)
	soundtrack.menu_visible = id in ["MainMenu","PauseMenu"] and not title_active
	music.menu_badge = id=="MainMenu" and not title_active
	if soundtrack.menu_visible:
		if id=="PauseMenu":
			music.dock = Control.new()
			music.dock.mouse_filter = Control.MOUSE_FILTER_IGNORE
			music.dock.custom_minimum_size.y = 58
			panel.list.add_child(music.dock)
			music.dock.visible = not music.track.text.is_empty()
		$Interface.move_child(music,-1)
		if not music.track.text.is_empty():
			music.now_playing(music.track.text)

func cleanup() -> void:
	if is_instance_valid(cinematics):
		cinematics.skip()
		cinematics = null
	sound.hush()
	recorder.stop()
	music.hide()
	if is_instance_valid(replay_system):
		replay_system.stop()
	replay.hide_replay()
	get_tree().paused = false
	Engine.time_scale = 1
	if manager and manager.tutorial:
		manager.tutorial.stop()
	if world:
		world.process_mode = Node.PROCESS_MODE_DISABLED
		# A rematch can install the next court before queue_free runs.
		(world.get_node("World") as WorldEnvironment).environment = null
		world.queue_free()
		hud.hide()
		hud.queue_free()
		world = null
		manager = null

const Tour = preload("res://scripts/match/TournamentRun.gd")
const DrawScreen = preload("res://scripts/ui/TournamentScreen.gd")
var tournament: Tour

func open_tournament() -> void:
	tournament = Tour.new()
	add_child(tournament)
	if tournament.bracket.rounds.is_empty():
		menu()
		panel.label("Tournament unavailable. Check the roster and all 15 CPU models.")
		return
	show_draw()

func show_draw() -> void:
	cleanup()
	guard = 0
	screen("TournamentScreen","")
	(panel as DrawScreen).setup(tournament,play_fixture,menu)

func play_fixture() -> void:
	var game := tournament.human_game()
	if game.is_empty() or tournament.playing:
		return
	mode = 0
	var pads := Input.get_connected_joypads()
	seats.assign([pads[0] if pads.size()>0 else KB1,AI])
	girls[0] = settings.values.female
	roster_cpu_id = game.b
	tournament.playing = true
	play()

func menu() -> void:
	roster_cpu_id = ""
	ranked_match = false
	if tournament:
		tournament.set_process(false)
		tournament.queue_free()
		tournament = null
	if NetworkManager.instance.state != NetworkManager.State.OFFLINE:
		NetworkManager.instance.leave_room()
	online_match = false
	NetworkManager.instance.steam.presence("In Menu")
	title_active = false
	cleanup()
	screen("MainMenu","Singles squash")
	panel.wordmark()
	panel.action("Local",func() -> void:
		select_mode(0)
	)
	panel.action("Tournament",open_tournament)
	panel.action("Tutorial",select_mode.bind(3))
	panel.action("How to play",guide)
	panel.action("Dev Log",log_screen)
	panel.action("Settings",preferences)
	panel.action("Fullscreen",fullscreen)
	panel.action("Feedback",feedback)
	panel.action("Quit",confirm_quit)
	panel.action("Ranked",func() -> void:
		ranked_match = true
		select_mode(0)
	)
	panel.action("Solo",select_mode.bind(2))
	panel.action("Create room",online.bind(true))
	panel.action("Join room",online.bind(false))
	if NetworkManager.instance.steam.available:
		panel.action("Online: Steam" if not NetworkManager.instance.use_enet else "Online: LAN / Localhost", toggle_online_transport)

func confirm_quit() -> void:
	remember_panel()
	screen("ConfirmDialog","Quit Bageled?")
	panel.label("Return to the desktop?")
	panel.target = HBoxContainer.new()
	panel.list.add_child(panel.target)
	panel.action("Cancel",menu)
	panel.action("Quit",get_tree().quit)

func toggle_online_transport() -> void:
	remember_panel()
	NetworkManager.instance.use_enet = not NetworkManager.instance.use_enet
	menu()

func online(host: bool) -> void:
	if panel and panel.home:
		remember_panel()
	if NetworkManager.instance.state!=NetworkManager.State.OFFLINE:
		NetworkManager.instance.leave_room()
	online_match = false
	clear_panel()
	music.hide()
	var room := preload("res://scenes/ui/OnlineOverlay.tscn").instantiate() as Online
	room.adapter.options = settings.values.duplicate()
	room.closed.connect(menu)
	panel = room
	$Interface.add_child(room)
	if host:
		room.adapter.open("",true)

func guide() -> void:
	remember_panel()
	screen("SettingsMenu","HOW TO PLAY")
	panel.label("First to 11, win by two. Serve above the service line into the opposite back quarter. Return before the second bounce. Hit the front above the tin before the floor.\n\nWASD / arrows / left stick to move. Shift / LT to shuffle. Hold it without moving to plant your feet. In local play, F6 or Pause changes the timing. Space / Enter / A to lunge. Double tap for a dive or double tap shuffle for Extra Effort.\n\nReady with F / slash / RT. Release for a drive. Q / comma to drop, E / period to lob. Swipe with mouse or right stick. Right click to boast. R / right Ctrl / Y requests a let.")
	panel.action("Back",menu)

func log_screen() -> void:
	remember_panel()
	screen("SettingsMenu","DEV LOG")
	var entries: Array = JSON.parse_string(FileAccess.get_file_as_string("res://assets/devlog.json"))
	panel.label("Release history")
	for entry: Dictionary in entries:
		panel.label(entry.title+"   /   "+entry.date).modulate = Color("ffea39")
		for item: Array in entry.changes:
			panel.label(item[0]+"   •   "+item[1])
	panel.action("Back",menu)

func select_mode(i: int) -> void:
	if panel and panel.home:
		remember_panel()
	if NetworkManager.instance.state!=NetworkManager.State.OFFLINE:
		NetworkManager.instance.leave_room()
	online_match = false
	mode = i
	var pads := Input.get_connected_joypads()
	seats[0] = pads[0] if pads.size()>0 else KB1
	seats[1] = (pads[1] if pads.size()>1 else KB2) if i==1 else AI
	girls[0] = settings.values.female
	girls[1] = not girls[0]
	lobby()

func connection(id: int,connected: bool) -> void:
	var pads := Input.get_connected_joypads()
	if not connected and seats.has(id):
		if manager and not panel:
			pause_menu()
		seats[seats.find(id)] = KB1 if not seats.has(KB1) else KB2
	if pads.size()>=2:
		for i: int in 2:
			if seats[i] in [KB1,KB2]:
				for pad: int in pads:
					if not seats.has(pad):
						seats[i] = pad
						break
	if manager:
		for p: SquashPlayer in manager.players:
			bind_player(p)
		hud.banner("Controller connected" if connected else "Controller disconnected")
	elif panel is Lobby:
		(panel as Lobby).refresh_stage()

var rules_track: bool

func lobby() -> void:
	cleanup()
	screen("MatchLobby","")
	var setup := panel as Lobby
	setup.local_opponent_id = roster_cpu_id if not roster_cpu_id.is_empty() else local_opponent_id
	if ranked_match:
		setup.ranked = CPURosterRegistry.new().get_cpus_by_seed()
		for cpu: CPUProfile in setup.ranked:
			if cpu.id==roster_cpu_id:
				setup.rank_index = cpu.seed-1
	setup.configure(settings,seats,girls,mode,playable_courts)
	setup.leave.connect(menu)
	setup.mode_changed.connect(func(kind: int) -> void: mode = kind)
	setup.launch.connect(func(kind: int) -> void:
		mode = kind
		var cpu := setup.selected_cpu()
		roster_cpu_id = cpu.id if cpu else ""
		if not ranked_match and mode==0:
			local_opponent_id = roster_cpu_id
		rules_track = kind==3 and setup.track==1
		play()
	)

func model(index: int,i: int) -> void:
	girls[i] = index==1
	if i==0:
		settings.values.female = girls[i]
		settings.values.characterChosen = true
		settings.save()

func option(key: String) -> void:
	var choices: Array = SettingsManager.OPTIONS[key]
	if key=="court":
		var courts: Array[String] = []
		for i: int in playable_courts:
			courts.append(choices[i])
		panel.picker("Court",courts,playable_courts.find(settings.values.court),func(j: int) -> void: store_value(playable_courts[j],"court"))
		return
	var numeric := key in ["pace","bestOf"]
	var display: Array = ["55%","70%","85%","100%"] if key=="pace" else choices
	if key=="difficulty":
		display = ["Easy · Riley","Medium · Morgan","Hard · Casey"]
	panel.picker(key.capitalize(),display,choices.find(settings.values[key]) if numeric else int(settings.values[key]),func(j: int) -> void:
		settings.values[key] = choices[j] if numeric else j
		settings.save()
	)

func preferences() -> void:
	remember_panel()
	screen("SettingsMenu","SETTINGS")
	panel.nav.native_columns = true
	var row := panel.columns()
	var groups := {
		"DISPLAY":["graphics","adaptiveCinema","supersample","performanceStats","fullscreen","courtIntro","replay","celebrations","dynamicCamera","shake"],
		"CONTROLS & AUDIO":["aimMode","pace","sensitivity","rumble","autoMove","volume","musicVolume","voice"],
		"COURT & INDICATORS":["court","difficulty","bestOf","landing","prediction","comicLabels","shotInfo","indicatorOpacity","name"]
	}
	for heading: String in groups:
		panel.column(row,heading)
		for key: String in groups[heading]:
			setting(key)
	panel.columns()
	panel.picker("Player",["Boy","Girl"],int(settings.values.female),model.bind(0))
	panel.action("Done",back)

func setting(key: String) -> void:
	var v: Variant = settings.values[key]
	if SettingsManager.OPTIONS.has(key):
		if not manager or key not in ["court","difficulty","bestOf"]:
			option(key)
	elif v is bool:
		var toggle := CheckButton.new()
		var captions := {"adaptiveCinema":"Adaptive resolution","supersample":"1.25× render scale","performanceStats":"Show performance stats","voice":"Spoken marker calls","prediction":"Ball prediction line","landing":"Show where the ball will bounce","comicLabels":"Comic shot labels","shotInfo":"Shot information","autoMove":"Auto-positioning","rumble":"Controller vibration","courtIntro":"Cinematic court introductions","celebrations":"Point winner close-ups","shake":"Camera shake on hard shots","replay":"Slow-motion replay"}
		toggle.text = str(captions.get(key,key.capitalize()))
		toggle.button_pressed = v
		toggle.toggled.connect(store_value.bind(key))
		panel.item(toggle)
	elif v is String:
		var edit := LineEdit.new()
		edit.placeholder_text = "Player name"
		edit.max_length = 14
		edit.text = v
		edit.text_changed.connect(store_value.bind(key))
		panel.item(edit)
	else:
		var l := panel.label(key.capitalize()+"    "+str(v))
		if key=="musicVolume":
			soundtrack.settings_label = l
			soundtrack.display_title("" if soundtrack.stream_paused else soundtrack.current)
		var slider := HSlider.new()
		slider.min_value = .3 if key=="sensitivity" else 0
		slider.max_value = 100 if key=="indicatorOpacity" else 2.5 if key=="sensitivity" else 1
		slider.step = 5 if key=="indicatorOpacity" else .1 if key=="sensitivity" else .01 if key in ["power","legs"] else .05
		slider.value = v
		slider.value_changed.connect(func(val: float) -> void:
			l.text = key.capitalize()+"    "+str(val)
			store_value(val,key)
		)
		panel.item(slider)


func store_value(v: Variant,key: String) -> void:
	if key=="indicatorOpacity":
		settings.values[key] = int(v)
	else:
		settings.values[key] = v
	if key in ["masterVolume","volume","musicVolume","masterMuted","sfxMuted","musicMuted","voice"]:
		settings.apply_audio()
		if key=="musicVolume" and is_instance_valid(soundtrack.settings_label):
			soundtrack.display_title("" if soundtrack.stream_paused else soundtrack.current)
	if key=="fullscreen":
		apply_window()
	settings.save()

func fullscreen() -> void:
	store_value(get_window().mode!=Window.MODE_FULLSCREEN,"fullscreen")

func apply_window() -> void:
	if DisplayServer.get_name()!="headless":
		get_window().mode = Window.MODE_FULLSCREEN if settings.values.fullscreen else Window.MODE_WINDOWED

func bind_player(p: SquashPlayer) -> void:
	p.controls.precision = (NetworkManager.instance.profiles[p.player_id].get("aimMode",settings.values.aimMode) if online_match else settings.values.aimMode)==1
	p.controls.sensitivity = settings.values.sensitivity
	var d := seats[p.player_id]
	p.controls.bind(Channel.NONE if d==AI or d==-4 else Channel.KB_1 if d==KB1 else Channel.KB_2 if d==KB2 else Channel.GAMEPAD,maxi(0,d))

func play() -> void:
	if roster_cpu_id.is_empty():
		for arg: String in OS.get_cmdline_user_args():
			if arg.begins_with("--cpu="):
				roster_cpu_id = arg.trim_prefix("--cpu=")
	focus_stack.clear()
	cleanup()
	clear_panel()
	var v: Dictionary = settings.values.duplicate()
	if online_match:
		for key: String in ["court","bestOf","pace","prediction","replay"]:
			v[key] = NetworkManager.instance.options.get(key,v[key])
	NetworkManager.instance.steam.presence("In Match — %s" % SettingsManager.OPTIONS.court[int(v.court)])
	world = (load("res://scenes/MatchScene.tscn") as PackedScene).instantiate() as World
	world.process_mode = Node.PROCESS_MODE_PAUSABLE
	add_child(world)
	var match_settings: SettingsManager = settings
	if mode==3:
		match_settings = SettingsManager.new()
		v.prediction = true
		v.landing = true
		v.comicLabels = true
		v.indicatorOpacity = 100
		match_settings.values = v
	elif online_match:
		match_settings = SettingsManager.new()
		v.celebrations = false
		match_settings.values = v
	world.configure(match_settings)
	match_settings.apply(world)
	Engine.time_scale = 1.0
	manager = MatchManager.new()
	world.add_child(manager)
	world.attach_guides(match_settings,manager)
	manager.solo = mode>=2
	manager.celebrations = v.celebrations
	manager.assist = v.autoMove and mode==0
	var pair: Array[SquashPlayer] = []
	for i: int in 2:
		var p := PLAYER.instantiate() as SquashPlayer
		p.player_id = i
		p.fixed_plant = online_match
		p.ball = world.ball
		p.visible = i==0 or not manager.solo
		(p.get_node("CharacterRig") as CharacterRig).girl = girls[i]
		bind_player(p)
		names[i] = ("You" if i==NetworkManager.instance.local_index() else str(NetworkManager.instance.profiles[i].name)) if online_match else ("You" if mode!=1 else "P%d"%(i+1))
		var opponent: CPUProfile
		var registry: CPURosterRegistry
		if seats[i]==AI and mode==0 and not online_match and not roster_cpu_id.is_empty():
			registry = tournament.registry if tournament else CPURosterRegistry.new()
			opponent = registry.get_cpu_by_id(roster_cpu_id)
		if opponent:
			manager.cpu[i] = registry.spawn(opponent,p,randi())
			names[i] = opponent.name
			if manager.cpu[i] is MLPolicyController:
				MLPolicyController.bind_channel(manager,p)
		elif seats[i]==AI:
			var level: int = 0 if mode==3 else v.difficulty
			var ai := difficulty_profiles[level].duplicate() as SquashAIController
			ai.rng.randomize()
			manager.cpu[i] = ai
			names[i] = SettingsManager.OPTIONS.difficulty[ai.level]
			p.speed = ai.speeds[ai.level]
			p.sigma = ai.errors[ai.level]
		else:
			var attributes: Dictionary = NetworkManager.instance.profiles[i] if online_match else v
			p.speed = 4+2.4*attributes.legs
			p.bars = 7-4*attributes.legs
			p.sigma = .036*pow(attributes.power,1.3)
			p.drive_speed = 23+15*attributes.power
		world.add_child(p)
		world.coverage(p)
		pair.append(p)
	hud = (load("res://scenes/ui/MatchHUD.tscn") as PackedScene).instantiate() as MatchHUD
	$Interface.add_child(hud)
	manager.rally_callout.connect(hud.banner)
	manager.match_ended.connect(results)
	manager.start(world.ball,pair,0 if manager.solo or online_match else randi_range(0,1),1 if tournament else v.bestOf)
	if NetworkManager.instance.steam.production_app_id_active:
		var achievements := SteamAchievements.new()
		world.add_child(achievements)
		achievements.attach(NetworkManager.instance.steam, manager, NetworkManager.instance.local_index() if online_match else 0)
	preload("res://scripts/audio/MatchAudio.gd").new().attach(manager,sound,names)
	if not manager.solo:
		hud.banner("%s to serve   •   %s to receive   •   Love-all"%[names[manager.last],names[1-manager.last]])
	hud.attach(manager,match_settings)
	var effects := preload("res://scripts/vfx/MatchVFXManager.gd").new()
	world.add_child(effects)
	effects.attach(world.ball,match_settings,world.get_node("MatchCam") as Camera3D,manager)
	replay_system = preload("res://scripts/replay/ReplaySystem.gd").new()
	world.add_child(replay_system)
	replay_system.attach(manager,match_settings,world.get_node("MatchCam") as Camera3D,replay,effects)
	$Interface.move_child(replay,-1)
	cinematics = Cinematics.new()
	world.add_child(cinematics)
	cinematics.attach(manager,match_settings,world.get_node("MatchCam") as Camera3D,replay_system,v.court)
	if online_match:
		var sync := OnlineMatchSync.new()
		world.add_child(sync)
		sync.attach(manager,replay_system)
	elif mode!=3:
		cinematics.begin_intro()
	if mode==3:
		manager.tutorial = RulesTutorial.new() if rules_track else TutorialDirector.new()
		manager.tutorial.begin(manager)
		manager.tutorial.checked.connect(sound.click)
		coach = Coach.new()
		hud.add_child(coach)
		coach.attach(manager.tutorial)
		manager.course_complete.connect(completed.bind(manager),CONNECT_DEFERRED)

func start_track(rules: bool) -> void:
	rules_track = rules
	play()

func completed(source: MatchManager) -> void:
	if not is_instance_valid(source) or source!=manager:
		return
	manager.pause(true)
	get_tree().paused = true
	var skipped := manager.tutorial.skipped
	screen("ConfirmDialog","PRACTICE ENDED" if skipped else "TRACK COMPLETE")
	panel.label("RULES OF SQUASH" if rules_track else TutorialDirector.TRACK)
	if not skipped:
		settings.values["rulesComplete" if rules_track else "gameplayComplete"] = true
		if settings.save()!=OK:
			panel.label("Could not save progress.")
	else:
		panel.label("Finish all five steps to earn the checkmark.")
	if not rules_track:
		panel.action("NEXT: RULES OF SQUASH",start_track.bind(true))
	panel.action("PLAY 1 VS AI",select_mode.bind(0))
	if rules_track:
		var verb := "REPLAY" if settings.values.gameplayComplete else "TRY"
		panel.action(verb+" GAMEPLAY & CONTROLS",start_track.bind(false))
	panel.action("BACK TO MENU",menu)

var plant_button: Button

func plant_description() -> String:
	var ms := SquashPlayer.plant_ms()
	return "Plant feet   /   "+(str(ms)+" ms" if ms else "Off")+"   /   F6"

func cycle_plant() -> void:
	SquashPlayer.plant_index = (SquashPlayer.plant_index+1)%SquashPlayer.PLANT_TIMES.size()
	for p: SquashPlayer in manager.players:
		p.plant_time = 0
	if is_instance_valid(plant_button):
		plant_button.text = plant_description()
	record_status.text = plant_description()+"     Hold Shuffle while stationary"
	status_time = 2.0

func pause_menu() -> void:
	if online_match:
		screen("PauseMenu","Online match")
		panel.label("The match continues while this menu is open.")
		panel.action("Resume",clear_panel)
		panel.action("Leave match",menu)
		return
	if is_instance_valid(cinematics):
		cinematics.skip()
	if is_instance_valid(replay_system):
		replay_system.stop()
	if manager.state!=State.PAUSED:
		manager.pause(true)
		for p: SquashPlayer in manager.players:
			bind_player(p)
	get_tree().paused = true
	screen("PauseMenu","Paused")
	panel.action("Resume",resume)
	if manager.tutorial:
		panel.action("Exit Tutorial",menu)
	panel.action("Restart tutorial" if manager.tutorial else "Restart match",play)
	panel.action("Stop recording   /   F8" if recorder.recording else "Start recording   /   F8",record_toggle).disabled = recorder.finishing
	panel.action("Settings",preferences)
	plant_button = panel.action(plant_description(),cycle_plant)
	panel.action("Feedback",feedback)
	if not tournament:
		panel.action("Exit to lobby",lobby)
	if not manager.tutorial:
		panel.action("Main menu",menu)

func resume() -> void:
	if online_match:
		clear_panel()
		return
	clear_panel()
	settings.apply(world)
	Engine.time_scale = 1.0
	manager.celebrations = settings.values.celebrations
	manager.assist = settings.values.autoMove and mode==0
	for p: SquashPlayer in manager.players:
		bind_player(p)
	manager.pause(false)
	get_tree().paused = false

func record_toggle() -> void:
	recorder.toggle()
	if panel and panel.name=="PauseMenu":
		pause_menu()

func results(i: int) -> void:
	recorder.stop()
	guard = .6
	get_tree().paused = not online_match
	screen("PostMatchScreen","")
	if tournament:
		tournament.submit(i,manager.rules.history.back())
		(panel as Results).populate(manager,names,i,{"View bracket":show_draw,"Main menu":menu})
		return
	(panel as Results).populate(manager,names,i,{"Rematch":network_rematch,"Leave match":menu} if online_match else {"Rematch":play,"Swap sides":swap,"Main menu":menu,"Lobby":lobby})

func interval_action() -> void:
	if online_match:
		if NetworkManager.instance.is_host():
			manager.skips[0] = true
		else:
			NetworkManager.instance.match_action.rpc_id(1,"skip")
		return
	if seats.has(AI):
		manager.skips.fill(true)
	else:
		manager.skips[0] = true

func interval_update() -> void:
	if manager.state==State.GAME_OVER and not panel:
		screen("GameIntervalScreen","")
		(panel as Interval).advance.connect(interval_action)
	if panel is Interval:
		if manager.state!=State.GAME_OVER:
			clear_panel()
		else:
			(panel as Interval).refresh(manager,names)

func swap() -> void:
	seats.reverse()
	girls.reverse()
	play()

func back() -> void:
	if online_match and panel and panel.name=="PostMatchScreen":
		menu()
		return
	if manager:
		if manager.tutorial and manager.tutorial.finished:
			menu()
		elif panel and panel.name=="PostMatchScreen":
			if tournament:
				show_draw()
			else:
				lobby()
		elif panel and panel.name=="PauseMenu":
			resume()
		else:
			pause_menu()
	else:
		menu()

func _process(dt: float) -> void:
	var playing := manager!=null and manager.state!=State.PAUSED
	var slow := replay.visible or (playing and manager.tutorial!=null and Engine.time_scale<.8)
	soundtrack.mix(dt/maxf(Engine.time_scale,.001),playing,slow,sound.speaking())
	if title_active:
		update_title(dt)
		return
	Engine.max_physics_steps_per_frame = ceili(12*Engine.time_scale)+2
	status_time -= dt
	if status_time<=0:
		record_status.text = "REC   /   F8" if recorder.recording else "Saving clip…" if recorder.finishing else ""
	record_status.visible = not record_status.text.is_empty()
	guard = maxf(0,guard-dt)
	if manager:
		interval_update()
		hud.visible = (not panel or panel.name=="PauseMenu") and (not is_instance_valid(cinematics) or cinematics.mode!=Cinematics.Mode.INTRO)
	var capture_mouse := manager != null and panel == null and get_window().has_focus()
	var mouse_mode := Input.MOUSE_MODE_CAPTURED if capture_mouse else Input.MOUSE_MODE_VISIBLE
	if Input.mouse_mode != mouse_mode:
		Input.mouse_mode = mouse_mode
	if manager and not panel:
		hud.replaying = replay.visible
		var hud_dt := dt/Engine.time_scale if manager.tutorial else dt
		hud.update_match(manager,hud_dt,names)
		if online_match:
			hud.hint.text += "   /   %d ms"%NetworkManager.instance.rtt_ms
		if replay.visible:
			hud.filter_replay()
			return
		if manager.tutorial:
			hud.hint.text = ""
			hud.callout.text = ""
			var rules := manager.tutorial as RulesTutorial
			if not rules or rules.cue!=RulesTutorial.Cue.PLAY:
				hud.board.hide()
				for group: Array in [hud.sides,hud.scores,hud.badges]:
					for label: Label in group:
						label.hide()
			coach.render()

func tutorial_input(e: InputEvent) -> bool:
	var t := manager.tutorial
	var device := seats[0]
	if (e is InputEventJoypadButton and e.pressed) or (e is InputEventJoypadMotion and absf(e.axis_value)>.45):
		device = e.device
	elif (e is InputEventKey or e is InputEventMouseButton) and e.is_pressed():
		device = KB1
		if e is InputEventMouseButton:
			t.mouse = true
		elif e.keycode==PlayerInputChannel.READY_KEY:
			t.mouse = false
	if device!=seats[0]:
		seats[0] = device
		bind_player(manager.players[0])
		# The player's child input callback ran before the channel changed.
		manager.players[0].controls.event(e)
	var lesson := t as RulesTutorial
	if lesson and lesson.waiting and e.is_pressed() and not e.is_echo():
		if (e is InputEventKey and e.keycode==KEY_SPACE) or (e is InputEventJoypadButton and e.button_index==JOY_BUTTON_A):
			lesson.advance()
			return true
	if e.is_action_pressed("tutorial_skip"):
		t.skip()
	elif e.is_action_pressed("tutorial_retry"):
		t.retry()
	else:
		return false
	return true

func _notification(what: int) -> void:
	if what==NOTIFICATION_APPLICATION_FOCUS_OUT:
		Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
		if manager and not panel and not online_match:
			pause_menu()

func _input(e: InputEvent) -> void:
	if manager and not online_match and (not panel or panel.name=="PauseMenu") and e is InputEventKey and e.keycode==KEY_F6 and e.pressed and not e.echo:
		cycle_plant()
		get_viewport().set_input_as_handled()
		return
	if manager and manager.tutorial and not panel and tutorial_input(e):
		get_viewport().set_input_as_handled()
		return
	if is_instance_valid(cinematics) and cinematics.can_skip() and e.is_pressed() and not e.is_echo() and ((e is InputEventKey and e.keycode in [KEY_SPACE,KEY_ENTER]) or (e is InputEventJoypadButton and e.button_index==JOY_BUTTON_A) or (e is InputEventMouseButton and e.button_index==MOUSE_BUTTON_LEFT)):
		cinematics.skip()
		get_viewport().set_input_as_handled()
		return
	if is_instance_valid(replay_system) and replay_system.active and e.is_pressed() and ((e is InputEventKey and e.keycode in [KEY_SPACE,KEY_ENTER]) or (e is InputEventJoypadButton and e.button_index in [JOY_BUTTON_A,JOY_BUTTON_B,JOY_BUTTON_X,JOY_BUTTON_Y]) or (e is InputEventMouseButton and e.button_index==MOUSE_BUTTON_LEFT)):
		if online_match and not NetworkManager.instance.is_host():
			NetworkManager.instance.match_action.rpc_id(1,"replay_skip")
		else:
			replay_system.request_stop()
		get_viewport().set_input_as_handled()
		return
	if soundtrack.menu_visible and e is InputEventKey and e.pressed and not e.echo and e.keycode in [KEY_M,KEY_N]:
		if e.keycode==KEY_M:
			music.toggle_mute()
		else:
			music.skip_requested.emit()
		get_viewport().set_input_as_handled()
		return
	if title_active:
		if not load_bar.visible and e.is_pressed() and not e.is_echo() and (e is InputEventJoypadButton or (e is InputEventKey and not e.is_alt_pressed() and not e.is_ctrl_pressed() and not e.is_meta_pressed() and not e.is_shift_pressed())):
			sound.click()
			menu()
			get_viewport().set_input_as_handled()
		return
	if panel:
		panel.nav.refresh(panel.items)
		var focus := get_viewport().gui_get_focus_owner()
		if e.is_action_pressed("ui_cancel") and guard<=0:
			if panel is Online:
				(panel as Online).leave()
			elif not panel.home:
				if e is InputEventJoypadButton:
					sound.click()
				back()
			get_viewport().set_input_as_handled()
			return
		if (panel is Lobby and (panel as Lobby).handle(e,focus)) or panel.nav.navigate(e,focus):
			get_viewport().set_input_as_handled()
			return
	if not e.is_pressed() or e.is_echo() or not (e is InputEventKey or e is InputEventJoypadButton):
		return
	if get_viewport().gui_get_focus_owner() is LineEdit and e is InputEventKey and e.keycode!=KEY_ESCAPE:
		return
	var key: int = e.keycode if e is InputEventKey else 0
	var pad: int = e.button_index if e is InputEventJoypadButton else -1
	var d := e.device if pad>=0 else KB2 if key in [KEY_BACKSPACE,KEY_ENTER,KEY_CTRL] else KB1
	if guard>0:
		get_viewport().set_input_as_handled()
		return
	if panel is Interval and (key in [KEY_SPACE,KEY_ENTER] or pad==JOY_BUTTON_A):
		if online_match or seats.has(AI):
			interval_action()
		elif seats.has(d):
			manager.skips[seats.find(d)] = true
	elif key==KEY_F and panel and not manager and panel.name=="MainMenu":
		fullscreen()
	elif key==KEY_F8 and manager and not online_match and (not panel or panel.name=="PauseMenu"):
		record_toggle()
	elif key==KEY_F11 or pad==JOY_BUTTON_BACK:
		fullscreen()
	elif key==PlayerInputChannel.PAUSE_KEY or pad==PlayerInputChannel.PAUSE_PAD or (key==KEY_P and not panel):
		back()
	elif panel:
		return
	elif manager.state==State.GAME_OVER and key in [KEY_SPACE,KEY_ENTER]:
		if seats.has(AI):
			manager.skips.fill(true)
		elif seats.has(KB1 if key==KEY_SPACE else KB2):
			manager.skips[seats.find(KB1 if key==KEY_SPACE else KB2)] = true
	elif seats.has(d):
		var lesson := manager.tutorial as RulesTutorial
		if lesson and lesson.waiting:
			return
		var i := seats.find(d)
		if manager.state==State.SERVE_SETUP and (key in [PlayerInputChannel.BOX_KEY,KEY_BACKSPACE] or pad in [PlayerInputChannel.BOX_PAD,JOY_BUTTON_RIGHT_SHOULDER]):
			if i==manager.rules.server:
				if online_match and not NetworkManager.instance.is_host():
					NetworkManager.instance.match_action.rpc_id(1,"box")
				else:
					manager.switch_box()
		elif key==KEY_R or (key==KEY_CTRL and e.location==KEY_LOCATION_RIGHT) or pad==JOY_BUTTON_Y:
			if lesson and lesson.cue not in [RulesTutorial.Cue.STROKE,RulesTutorial.Cue.PLAY]:
				return
			if online_match and not NetworkManager.instance.is_host():
				NetworkManager.instance.match_action.rpc_id(1,"let")
			else:
				manager.request_let(i)
		elif (key==KEY_ENTER or pad==JOY_BUTTON_A) and manager.state==State.GAME_OVER:
			manager.skips[i] = true
		else:
			return
	get_viewport().set_input_as_handled()

func feedback() -> void:
	remember_panel()
	screen("SettingsMenu","PRIVATE FEEDBACK")
	panel.action("Back",back)
	var category := panel.picker("Type",["Bug","Suggestion","Feedback"],0,func(_i: int) -> void: pass)
	var severity := panel.picker("Severity",["Minor","Major","Game breaking"],0,func(_i: int) -> void: pass)
	var fields: Array[LineEdit] = []
	for title: String in ["Title","Description","Contact (optional)"]:
		var field := LineEdit.new()
		field.placeholder_text = title
		field.max_length = [100,2500,150][fields.size()]
		fields.append(field)
		panel.item(field)
	var diag := CheckButton.new()
	diag.text = "Include diagnostics    /    %s   %d FPS   mode %d   aim %d"%[OS.get_name(),Engine.get_frames_per_second(),mode,settings.values.aimMode]
	panel.item(diag)
	var status := panel.label("")
	var http := HTTPRequest.new()
	http.timeout = 12
	panel.add_child(http)
	var send := panel.action("Send report",func() -> void: pass)
	send.pressed.connect(func() -> void:
		var data := {"category":["Bug","Suggestion","Feedback"][category.selected],"severity":["Minor","Major","Game breaking"][severity.selected],"version":ProjectSettings.get_setting("application/config/version"),"title":fields[0].text.strip_edges(),"description":fields[1].text.strip_edges()}
		if data.title=="" or data.description=="":
			status.text = "Title and description required"
			return
		if fields[2].text.strip_edges()!="":
			data.contact = fields[2].text.strip_edges()
		if diag.button_pressed:
			data.diagnostics = diag.text
		send.disabled = true
		status.text = "Sending…"
		if http.request("https://bageled-feedback.bageled.workers.dev/reports",["Origin: null","Content-Type: application/json"],HTTPClient.METHOD_POST,JSON.stringify(data))!=OK:
			send.disabled = false
			status.text = "Could not send. Retry."
	)
	http.request_completed.connect(func(_result: int,code: int,_headers: PackedStringArray,_body: PackedByteArray) -> void:
		send.disabled = false
		status.text = "Sent" if code==201 else "Please wait before retrying" if code==429 else "Could not send. Retry."
		if code==201:
			for f: LineEdit in fields:
				f.clear()
			diag.button_pressed = false
	)








func begin_network_match() -> void:
	online_match = true
	mode = 1
	girls.assign(NetworkManager.instance.rigs)
	seats.assign([-4,-4])
	var pads: Array[int] = Input.get_connected_joypads()
	seats[NetworkManager.instance.local_index()] = pads[0] if not pads.is_empty() else KB1
	play()

func network_disconnected(message: String) -> void:
	if online_match or (panel is Online and (panel as Online).in_room):
		menu()
		panel.label(message)

func network_rematch() -> void:
	NetworkManager.instance.request_rematch()
	if panel and panel.name == "PostMatchScreen":
		panel.label("Waiting for opponent to confirm rematch")








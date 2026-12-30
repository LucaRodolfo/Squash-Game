extends SceneTree

const Lobby = preload("res://scripts/ui/MatchLobby.gd")
var failures := 0

func check(ok: bool, context: String) -> void:
	if not ok:
		push_error(context)
		failures += 1

func inert(node: Node) -> void:
	if node is Control:
		check(node.mouse_filter == Control.MOUSE_FILTER_IGNORE and node.focus_mode == Control.FOCUS_NONE,str(node.get_path()))
	for child: Node in node.get_children():
		inert(child)

func _initialize() -> void:
	verify.call_deferred()

func verify() -> void:
	var theme := load("res://resources/ui/main_theme.tres") as Theme
	check(theme != null and theme.default_font != null,"Theme")
	for weight: int in [500,700,800,900]:
		var face := load("res://resources/ui/%d.tres"%weight) as FontVariation
		check(face != null and face.base_font != null and face.has_char(65) and face.get_font_name().contains("Barlow"),str(weight))
	for folder: String in ["fonts","icons"]:
		var path := "res://assets/ui/"+folder+"/"
		for file: String in ResourceLoader.list_directory(path):
			if file.get_extension() in ["svg","res","woff2"]:
				check(load(path+file) != null,file)
	for id: String in ["MainMenu","MatchLobby","PauseMenu","SettingsMenu","PostMatchScreen","MatchHUD"]:
		var packed := load("res://scenes/ui/"+id+".tscn") as PackedScene
		check(packed != null,id)
		if not packed:
			continue
		var scene := packed.instantiate() as Control
		root.add_child(scene)
		if scene is Lobby:
			# The live lobby builds its focus graph during configure().
			var lobby: Lobby = scene as Lobby
			var seats: Array[int] = [-2,-3]
			var girls: Array[bool] = [false,true]
			var courts: Array[int] = [0,1,2,3]
			lobby.configure(SettingsManager.new(),seats,girls,0,courts)
			await process_frame
			await process_frame
			check(lobby.court_grid.has_focus() and lobby.side.get_node(lobby.side.focus_neighbor_bottom)==lobby.court_grid,id+" focus")
			check(lobby.start.get_node(lobby.start.focus_neighbor_bottom)==lobby.side,id+" wrap")
			check(lobby.scroll.size.y>0 and lobby.court_grid.size.x>0,id+" layout")
		elif scene is PanelScreen:
			scene.label(id,true)
			if id == "MainMenu":
				scene.wordmark()
			# Use two separate home rows. Singles belongs to the horizontal shortcuts.
			var first: Button = scene.action("Local" if id=="MainMenu" else "Singles",func() -> void: pass)
			var last: Button = scene.action("Tutorial" if id=="MainMenu" else "Back",func() -> void: pass)
			await process_frame
			await process_frame
			check(first.has_focus() and first.get_node(first.focus_neighbor_bottom)==last and last.get_node(last.focus_neighbor_bottom)==first,id+" focus")
			check(scene.scroll.size.y>0 and first.size.x>0,id+" layout")
		elif scene is MatchHUD:
			scene.banner("Controller connected")
			scene.banner("TIN")
			await process_frame
			inert(scene)
			check(scene.callout.visible and scene.bars.size()==2,"HUD")
		scene.free()
	var opening := preload("res://scenes/ui/MainMenu.tscn").instantiate() as PanelScreen
	root.add_child(opening)
	opening.label("11–0    /    BAGELED",true)
	opening.label("Version")
	opening.label("Preparing players and court…")
	opening.action("Play",func() -> void: pass)
	await process_frame
	await process_frame
	check(opening.items[0].has_focus() and opening.scroll.size.y>0,"Opening")
	opening.free()
	print("Stage 4.5 UI failures ",failures)
	quit(int(failures>0))

class_name CPURosterRegistry
extends RefCounted

const PATH := "res://resources/ml/cpu_roster.json"
static var _warned := {}
var _by_id: Dictionary[String, CPUProfile] = {}
var _seeded: Array[CPUProfile] = []
var _pinned: Dictionary[String, MLPolicyController] = {}

func _init(path: String = PATH) -> void:
	var json := JSON.new()
	if not FileAccess.file_exists(path) or json.parse(FileAccess.get_file_as_string(path))!=OK or not load_entries(json.data):
		push_error("Invalid CPU roster at "+path)

func load_entries(data: Variant) -> bool:
	if not data is Array or data.size()!=15:
		return false
	var indexed: Dictionary[String, CPUProfile] = {}
	var ordered: Array[CPUProfile] = []
	ordered.resize(15)
	var colors := {}
	var names := {}
	for row: Variant in data:
		var profile := CPUProfile.new()
		if not profile.read(row) or indexed.has(profile.id) or ordered[profile.seed-1] \
				or colors.has(profile.kit_color) or names.has(profile.name):
			return false
		indexed[profile.id] = profile
		ordered[profile.seed-1] = profile
		colors[profile.kit_color] = true
		names[profile.name] = true
	_by_id = indexed
	_seeded = ordered
	_pinned.clear()
	return true

# A tournament must use one complete roster, even across scene changes.
func pin_tournament() -> bool:
	if _seeded.size()!=15:
		return false
	var policies: Dictionary[String, MLPolicyController] = {}
	for profile: CPUProfile in _seeded:
		var bot := MLPolicyController.new()
		if not bot.load_policy(profile.weights_path) or bot.version!=2:
			push_error("Tournament policy unavailable for "+profile.name)
			return false
		policies[profile.id] = bot
	_pinned = policies
	return true

func get_all_cpus() -> Array[CPUProfile]:
	return _by_id.values()

func get_cpu_by_id(id: String) -> CPUProfile:
	return _by_id.get(id)

func get_cpus_by_seed() -> Array[CPUProfile]:
	return _seeded.duplicate()

func spawn(profile: CPUProfile, player: SquashPlayer, rng_seed: int) -> SquashAIController:
	profile.prepare(player)
	var bot := MLPolicyController.new()
	bot.rng.seed = rng_seed
	bot.level = 2 # Match the planner used during evaluation, independent of earned seed.
	if _pinned.has(profile.id):
		bot.copy_policy(_pinned[profile.id])
	elif not bot.load_policy(profile.weights_path) or bot.version!=2:
		if not _warned.has(profile.id):
			_warned[profile.id] = true
			push_warning("No valid trained weights for %s. Using scripted CPU." % profile.name)
		var fallback := SquashAIController.new()
		fallback.level = 0 if profile.seed>=12 else 1 if profile.seed>=8 else 2
		fallback.rng.seed = rng_seed
		return fallback
	bot.configure_inference(profile.training_config.inference_config)
	bot.tactics = MLPolicyController.Tactics.new()
	bot.tactics.prepare(player,profile.seed)
	return bot

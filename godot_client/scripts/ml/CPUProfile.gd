class_name CPUProfile
extends RefCounted

const STATS := ["stat_accuracy_strength", "stat_endurance_speed"]
const TEXT := ["id","name","nickname","tier","archetype","tagline","rig","kit_color","weights_path"]
const REWARDS := ["win_point","lose_point","win_game","legal_return","perfect_timing","t_occupancy","stamina_efficiency","fault_penalty","displacement","rail_tightness","drop_winner","lob_depth","boast_use","volley_rate","ball_heat_bonus","dive_save","nick_attempt","steady_drive","effort_use","hard_drive","cross_court","tempo_change","exploit_fatigue"]
const TIERS := ["Club Contender","Regional Threat","Tour Veteran","Title Challenger","FINAL BOSS"]

var id: String
var seed: int
var name: String
var nickname: String
var tier: String
var archetype: String
var tagline: String
var rig: String
var kit_color: Color
var stat_accuracy_strength: float
var stat_endurance_speed: float
var reward_profile: Dictionary
var training_config: Dictionary
var weights_path: String

static func number(x: Variant, lo: float, hi: float) -> bool:
	return (x is int or x is float) and is_finite(x) and x >= lo and x <= hi

static func exact(d: Variant, keys: Array) -> bool:
	return d is Dictionary and d.size() == keys.size() and d.has_all(keys)

static func valid_rewards(d: Variant) -> bool:
	if not d is Dictionary:
		return false
	for key: Variant in d:
		if not REWARDS.has(key) or not number(d[key],0,20):
			return false
	return true

static func valid_build(d: Variant) -> bool:
	return exact(d,STATS) and number(d[STATS[0]],-1,1) and number(d[STATS[1]],-1,1)

static func valid_inference(d: Variant, soft: bool = true) -> bool:
	return exact(d,["temperature","reaction_ticks"]) and number(d.temperature,0,.5 if soft else 0) \
		and number(d.reaction_ticks,8,24 if soft else 8) and int(d.reaction_ticks)==d.reaction_ticks

static func valid_training(d: Variant, league: bool) -> bool:
	if not exact(d,["init_from","target_timesteps","opponent_mix","inference_config"]):
		return false
	if not d.init_from in ["scratch","base_pro"] or not number(d.target_timesteps,1,1e10) \
			or d.target_timesteps!=int(d.target_timesteps) or not valid_inference(d.inference_config):
		return false
	var mix: Variant = d.opponent_mix
	if not mix is Dictionary:
		return false
	var allowed := ["roster","history"] if league else ["easy","medium","hard","base","peer"]
	var total := 0.0
	for key: Variant in mix:
		if not allowed.has(key) or not number(mix[key],.0001,1):
			return false
		total += float(mix[key])
	return is_equal_approx(total,1) and mix.has_all(allowed if league else ["base","peer"])

func read(d: Variant) -> bool:
	if not exact(d,TEXT+STATS+["seed","reward_profile","training_config"]):
		return false
	for field: String in TEXT:
		if not d[field] is String or d[field].strip_edges().is_empty():
			return false
	if not number(d.seed,1,15) or int(d.seed)!=d.seed:
		return false
	var rank := int(d.seed)
	var index := 0 if rank>=12 else 1 if rank>=8 else 2 if rank>=4 else 3 if rank>=2 else 4
	if d.tier!=TIERS[index] or not d.rig in ["boy","girl"] or not d.id.is_valid_ascii_identifier() \
			or d.id!=d.id.to_lower() or d.weights_path!="res://resources/ml/policies/"+d.id+".json" \
			or not d.kit_color.begins_with("#") or d.kit_color.length()!=7 or not Color.html_is_valid(d.kit_color):
		return false
	if not valid_build({STATS[0]:d[STATS[0]], STATS[1]:d[STATS[1]]}) \
			or not exact(d.reward_profile,REWARDS) or not valid_rewards(d.reward_profile) \
			or minf(d.reward_profile.win_point,d.reward_profile.lose_point)<=0 or not valid_training(d.training_config,d.id=="tariq_el_masry"):
		return false
	if d.id=="tariq_el_masry" and (d.stat_accuracy_strength!=0 or d.stat_endurance_speed!=0):
		return false
	seed = rank
	for key: String in TEXT+STATS+["training_config","reward_profile"]:
		if key!="kit_color":
			set(key,d[key])
	kit_color = Color.html(d.kit_color)
	return true

# MatchLobby.balance exposes 101 positions. Exact ties go toward the centre.
static func slider(signed_value: float) -> float:
	return .5 + signf(signed_value)*floorf(absf(signed_value)*50.0+.49999999)*.01

static func apply_build(p: SquashPlayer, strength: float, speed: float) -> void:
	var power := slider(strength)
	var legs := slider(speed)
	p.speed = 4+2.4*legs
	p.bars = 7-4*legs
	p.sigma = .036*pow(power,1.3)
	p.drive_speed = 23+15*power

func prepare(p: SquashPlayer) -> void:
	apply_build(p,stat_accuracy_strength,stat_endurance_speed)
	p.set_meta("cpu_id",id)
	p.set_meta("display_name",name)
	p.set_meta("kit_color",kit_color)
	var model := p.get_node_or_null("CharacterRig") as CharacterRig
	if model:
		prepare_rig(model)

func prepare_rig(model: CharacterRig) -> void:
	model.girl = rig=="girl"
	model.ready.connect(_color_kit.bind(model),CONNECT_ONE_SHOT)

# Work on a private copy of the blue fabric pixels in the existing body atlas.
# Neutral trim, skin, racket, the original resource and all shaders stay intact.
func _color_kit(model: CharacterRig) -> void:
	for mesh: MeshInstance3D in model.flash_meshes:
		if not mesh.skin or mesh.name!=&"Mesh_0":
			continue
		var mat := mesh.get_surface_override_material(0) as ShaderMaterial
		var atlas := mat.get_shader_parameter("albedo_texture") as Texture2D
		if not atlas:
			continue
		var img := atlas.get_image()
		if not img or (img.is_compressed() and img.decompress()!=OK):
			continue
		img.convert(Image.FORMAT_RGBA8)
		var bytes := img.get_data()
		for i: int in range(0,img.get_width()*img.get_height()*4,4):
			var blue := bytes[i+2]
			if blue<=maxi(bytes[i],bytes[i+1])*1.14:
				continue
			bytes[i] = roundi(kit_color.r*blue)
			bytes[i+1] = roundi(kit_color.g*blue)
			bytes[i+2] = roundi(kit_color.b*blue)
		img.set_data(img.get_width(),img.get_height(),img.has_mipmaps(),Image.FORMAT_RGBA8,bytes)
		img.generate_mipmaps()
		mat.set_shader_parameter("kit_swap",false)
		mat.set_shader_parameter("albedo_texture",ImageTexture.create_from_image(img))

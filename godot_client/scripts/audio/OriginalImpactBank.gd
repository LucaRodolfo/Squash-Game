extends RefCounted

const Manifest = preload("res://scripts/audio/OriginalImpactManifest.gd")
const ATLASES := {
	"wall": preload("res://assets/audio/sfx/original-wall.wav"),
	"floor": preload("res://assets/audio/sfx/original-floor.wav"),
	"tin": preload("res://assets/audio/sfx/original-tin.wav"),
	"nick": preload("res://assets/audio/sfx/original-nick.wav"),
	"strike": preload("res://assets/audio/sfx/original-strike.wav")
}
const VARIANTS := 3
const SPEED_STEPS := 10

var strikes: Array[AudioStreamWAV] = []

func _init() -> void:
	for i: int in 6:
		strikes.append(clip("strike",i))

func clip(key: String,index: int) -> AudioStreamWAV:
	var atlas: AudioStreamWAV = ATLASES[key]
	var record: Array = Manifest.CLIPS[key][index]
	var start := int(record[0])*2
	var length := int(record[1])*2
	var stream := AudioStreamWAV.new()
	stream.format = AudioStreamWAV.FORMAT_16_BITS
	stream.mix_rate = atlas.mix_rate
	stream.data = atlas.data.slice(start,start+length)
	stream.set_meta(&"impact_peak",float(record[2]))
	stream.set_meta(&"impact_source",key)
	stream.set_meta(&"impact_variant",index)
	return stream

func velocity_clip(key: String,speed: float,max_speed: float,take: int) -> AudioStreamWAV:
	var step := roundi(clampf(speed,0,max_speed)*SPEED_STEPS)
	return clip(key,step*VARIANTS+take)

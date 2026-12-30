extends RefCounted

const RATE := 32000
var rng := RandomNumberGenerator.new()
var shoes: Array[AudioStreamWAV] = []
var cues: Dictionary[StringName,AudioStreamWAV] = {}
var claps: Array[AudioStreamWAV] = []
var variants: Dictionary[StringName,Array] = {}
var noise := PackedFloat32Array()

func _init() -> void:
	noise.resize(RATE)
	for i: int in RATE:
		noise[i] = rng.randf_range(-1,1)
	for i: int in 6:
		shoes.append(rubber([2260,2550,3130,2850,2540,3320][i],[.033,.048,.027,.084,.062,.043][i],.13 if i%2 else -.095))
	for i: int in 32:
		claps.append(burst(.02,.09,rng.randf_range(1400,3200),1.5))
	cues = {
		&"click":tone(660,.04,.08,660,1), &"swish":takes(&"swish",.11,.035,1750,.75,.04),
		&"body":tone(110,.12,.5,60),
		&"body_air":takes(&"body_air",.06,.2,300,.6,0,true),
		&"exhausted":tone(620,.065,.055,410,1), &"effort":takes(&"effort",.23,.38,1350,.55,.024),
		&"launch":tone(165,.16,.26,55), &"launch_air":takes(&"launch_air",.12,.22,640,.8),
		&"slide":tone(104,.14,.21,48), &"slide_air":takes(&"slide_air",.29,.43,2350,.65,.018),
		&"save":tone(850,.085,.18,260,1), &"save_air":takes(&"save_air",.14,.38,4200,1.2)
	}

# Cache randomized noise offsets. No filter construction during rallies.
func takes(key: StringName,duration: float,gain: float,hz: float,q: float,attack: float = 0,low: bool = false) -> AudioStreamWAV:
	var samples: Array[AudioStreamWAV] = []
	for i: int in 6:
		samples.append(burst(duration,gain,hz,q,attack,low))
	variants[key] = samples
	return samples[0]

func buffer(seconds: float) -> PackedFloat32Array:
	var data := PackedFloat32Array()
	data.resize(roundi(seconds*RATE))
	return data

func wav(data: PackedFloat32Array) -> AudioStreamWAV:
	var bytes := PackedByteArray()
	bytes.resize(data.size()*2)
	for i: int in data.size():
		bytes.encode_s16(i*2,roundi(clampf(data[i],-1,1)*32767))
	var stream := AudioStreamWAV.new()
	stream.format = AudioStreamWAV.FORMAT_16_BITS
	stream.mix_rate = RATE
	stream.data = bytes
	return stream

func band(data: PackedFloat32Array,hz: float,width: float,level: float,decay: float) -> void:
	var r := exp(-PI*width/RATE)
	var w := TAU*hz/RATE
	var a := 2*r*cos(w)
	var b := r*r
	var gain := level*sqrt(6*(1-b))*sin(w)
	var fall := exp(-1/(decay*RATE))
	var y := 0.0
	var prev := 0.0
	for i: int in data.size():
		var value := rng.randf_range(-1,1)+a*y-b*prev
		prev = y
		y = value
		data[i] += gain*y
		gain *= fall

func finish(data: PackedFloat32Array) -> AudioStreamWAV:
	for echo: Vector2 in [Vector2(7,.27),Vector2(17,-.46),Vector2(26,.32),Vector2(43,.18),Vector2(65,-.12)]:
		var lag := roundi(echo.x*RATE/1000)
		for i: int in range(data.size()-1,lag-1,-1):
			data[i] += echo.y*data[i-lag]
	var peak := 0.0
	for i: int in data.size():
		data[i] *= minf(1,minf(i/5.0,(data.size()-1-i)/(.04*RATE)))
		peak = maxf(peak,absf(data[i]))
	for i: int in data.size():
		data[i] /= peak
	return wav(data)

func rubber(hz: float,duration: float,bend: float) -> AudioStreamWAV:
	var data := buffer(duration+.24)
	band(data,165,125,.13,.041)
	band(data,1650,1800,.09,.029)
	var phase := 0.0
	var jitter := 0.0
	for i: int in roundi(duration*RATE):
		var t := float(i)/RATE
		jitter = jitter*.91+rng.randf_range(-1,1)*.013
		phase += TAU*hz*(1+jitter+bend*(t/duration-.5)+.036*sin(TAU*24*t))/RATE
		var env := minf(1,minf(t/.004,(duration-t)/.013))*(.78+.22*sin(TAU*67*t))
		data[i] += env*(sin(phase)+.26*sin(1.31*phase)+.14*sin(2*phase))
	band(data,hz,100,.25,.073)
	return finish(data)

func tone(hz: float,duration: float,gain: float,end: float,shape: int = 0) -> AudioStreamWAV:
	var data := buffer(duration+.02)
	var phase := 0.0
	for i: int in data.size():
		var u := minf(1,i/(RATE*duration))
		var sample := sin(phase)
		if shape==1:
			sample = 2*asin(sample)/PI
		elif shape==2:
			sample = signf(sample)
		data[i] = sample*gain*pow(.0001/gain,u)
		phase += TAU*hz*pow(end/hz,u)/RATE
	return wav(data)

# Web Audio biquad. Lowpass Q is in dB, bandpass Q is linear.
func burst(duration: float,gain: float,hz: float,q: float,attack: float = 0,low: bool = false) -> AudioStreamWAV:
	var data := buffer(duration+.05)
	var w := TAU*hz/RATE
	var alpha := sin(w)/(2*(db_to_linear(q) if low else q))
	var a := (1-cos(w))*.5 if low else alpha
	var start := rng.randi_range(0,16000)
	var y := 0.0
	var prev := 0.0
	for i: int in data.size():
		var t := float(i)/RATE
		var x := noise[start+i]
		if i>0 and low:
			x += 2*noise[start+i-1]
		if i>1:
			x += noise[start+i-2]*(1 if low else -1)
		var value := (a*x+2*cos(w)*y-(1-alpha)*prev)/(1+alpha)
		prev = y
		y = value
		var env := t/attack if t<attack else pow(.0001/gain,minf(1,(t-attack)/(duration-attack)))
		data[i] = y*gain*env
	return wav(data)

class_name FlightTrace
extends RefCounted

var samples := PackedVector3Array()
var flags := PackedInt32Array()
var first := Vector3.INF
var front := Vector3.INF
var walls: int
var back: bool
var outcome: String
var obstacle: bool
var dt: float

func simulate(b: SquashBall,s: BallPhysics,block: SquashPlayer = null,clearance: float = 0.0,step: float = 1.0/120) -> void:
	dt = step
	samples.clear()
	flags.clear()
	first = Vector3.INF
	front = s.p if s.front else Vector3.INF
	walls = 0
	back = false
	obstacle = false
	outcome = "timeout"
	var remaining := ceili(4/dt)
	while remaining > 0:
		if SquashBall.native_forecasts and remaining > 4 and not s.resting and not s.ended and s.bounces < 2 and (not block or s.front):
			var span := b.forecast_span(s,dt,remaining)
			if not span.is_empty():
				s.v = span[-1]
				span.resize(span.size()-1)
				s.p = span[-1]
				s.first_contact = Vector3.INF
				s.first_wall = ""
				samples.append_array(span)
				var valid := PackedInt32Array()
				valid.resize(span.size())
				valid.fill(int(s.front))
				flags.append_array(valid)
				remaining -= span.size()
				if remaining == 0:
					return
		remaining -= 1
		var reached := s.front
		var start := s.p
		s.first_contact = Vector3.INF
		s.first_wall = ""
		b._step(s,dt,false)
		if not reached and s.front:
			front = s.first_contact
		elif not reached and s.first_wall!="":
			walls += 1
		if s.first_wall=="back" and s.bounces==0:
			back = true
		if s.bounces and first==Vector3.INF:
			first = s.first_contact
		if not reached and block and block.hits_chest(start, s.first_contact if s.front else s.p, clearance):
			obstacle = true
			outcome = "obstacle"
			return
		samples.append(s.p)
		flags.append(int(s.front and s.bounces<2 and not s.ended))
		if s.ended or s.bounces>=2:
			outcome = "two" if s.bounces>=2 and s.front else "out" if CourtBounds.is_out_of_bounds(s.first_contact,s.first_wall) else "down"
			return

func intercept(p: SquashPlayer,reaction: float = 0) -> Vector2:
	var here := p.flat(p.position)
	for i: int in samples.size():
		var x := samples[i]
		if flags[i]==0 or x.y<.03 or x.y>2.2:
			continue
		var delta := p.flat(x)-here
		var need := maxf(0,delta.length()-1.05)
		if need<=p.speed*maxf(0,(i+1)*dt-reaction):
			return here+delta.normalized()*need
	return Vector2.INF

func trial(b: SquashBall,origin: Vector3,v: Vector3,block: SquashPlayer = null,clearance: float = 0.0) -> void:
	var s := BallPhysics.new()
	s.p = origin
	s.v = v
	s.heat = b.heat
	simulate(b,s,block,clearance)

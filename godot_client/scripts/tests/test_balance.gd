extends SceneTree

const Shot = PlayerInputChannel.Shot
var p := SquashPlayer.new()
var b := SquashBall.new()
var failures := 0
var checks := 0
var quality := 0.0

func check(ok: bool,what: String) -> void:
	checks += 1
	if not ok:
		failures += 1
		printerr("FAIL ",what)

func hit(air: bool,plant: bool,x: float = .75) -> float:
	p.position = Vector3(x-.75,0,5.10)
	p.swing = .075
	p.struck = false
	p.dive = -1
	p.kind = Shot.DRIVE
	p.sigma = 0
	p.shuffled = true
	p.plant_time = .21 if plant else 0
	b.heat = .5
	b.launch(Vector3(x,1,5),Vector3(0,0,12))
	b._flight.front = true
	b._flight.bounces = 0 if air else 1
	p.contact()
	check(p.struck,"contact")
	return b.velocity.length()

func _initialize() -> void:
	seed(32461)
	p.ball = b
	p.managed = true
	p.stamina = p.bars
	p.contact_display.connect(func(q: float,_a: Vector3,_v: Vector3) -> void: quality = q)
	b.launch(Vector3(0,1,5),Vector3.ZERO)
	p.controls.shuffle = true
	for index: int in SquashPlayer.PLANT_TIMES.size():
		SquashPlayer.plant_index = index
		p.plant_time = 0
		for tick: int in 55:
			p._physics_process(1.0/240)
			var expected := SquashPlayer.plant_ms()>0 and (tick+1)*1000>=SquashPlayer.plant_ms()*240
			check(p.planted==expected,"plant timing "+str(index)+" tick "+str(tick+1))
		p.controls.move_dir = Vector2.RIGHT
		p._physics_process(1.0/240)
		check(not p.planted,"movement cancels")
		p.controls.move_dir = Vector2.ZERO
		p.velocity = Vector2.ZERO
	SquashPlayer.plant_index = 0
	p.face = 0
	var base := hit(false,false)
	var plant := hit(false,true)
	var volley := hit(true,false)
	var both := hit(true,true)
	var wall := hit(false,false,3.16)
	print("Pace in m/s - baseline, plant, volley, stacked, rail ",[base,plant,volley,both,wall])
	check(absf(base-p.drive_speed)<.01,"baseline speed")
	check(absf(plant/base-1.10)<.001,"planted pace")
	check(absf(volley/base-1.15)<.001,"volley pace")
	check(absf(both/base-1.20)<.001,"stacking cap")
	check(wall<base*.8 and quality<.7 and p.wall_pressure>.3,"wall pressure")
	check(p.volley_reward(.69)==0 and p.volley_reward(.70)==.05 and p.volley_reward(.85)==.1,"volley thresholds")
	check(p.drop_error(.65,.5,4,1.2)>p.drop_error(1,0,0,.7)*1.6,"rushed drop spread")
	var s := p.solver
	var count := 0
	var deep := 0
	var reduced := 0
	var inaccurate := 0
	var wide := 0
	for heat: float in [0.0,.5,1.0]:
		b.heat = heat
		for speed: float in [23.0,30.5,38.0,45.6]:
			s.pace = speed
			for z: float in [1.5,5,8.8]:
				for y: float in [.2,.85,1.6]:
					for x: float in [-2.2,.75,2.7]:
						b.reset_ball(Vector3(x,y,z))
						var v := s.resolve(Shot.DRIVE,Shot.DRIVE,1,x,false)
						var landing := s.trace(v)
						check(landing.is_finite(),"legal drive "+str([heat,speed,b.position]))
						var flight := BallPhysics.new()
						flight.p = b.position
						flight.v = v
						flight.heat = heat
						for step: int in 720:
							b._step(flight,1.0/240,false)
							if flight.bounces or flight.ended:
								break
						check(flight.front and flight.bounces>0,"240 Hz legal drive "+str([heat,speed,b.position]))
						count += 1
						if landing.z>7.57:
							deep += 1
						if landing.z<7.05:
							inaccurate += 1
						if absf(landing.x-3.02)>.25:
							wide += 1
						if v.length()<speed-.05:
							reduced += 1
							check(y<.53 and z<2,"only guard steep low pickups")
	print("Drive samples, long, short, off lane, reduced pace ",[count,deep,inaccurate,wide,reduced])
	check(reduced<=count/9,"pace retention outside low front pickups")
	check(inaccurate<count*.05,"short rate")
	s.origin = Vector3(0,1,5)
	s.pace = 38
	var v := s.targeted(Vector3(0,1.3,.02),Shot.DRIVE)
	check(absf(v.length()-38)<.01 and s.trace(v).z>9.75,"manual back-wall rebound")
	p.position = Vector3(0,0,6.4)
	b.launch(Vector3(0,.68,2.1),Vector3(3,.3,1))
	b._flight.front = true
	p.struck = false
	p.swing = -1
	p.controls.shuffle = false
	p.controls.move_dir = Vector2.UP
	p.controls.dive_triggered = true
	var before := p.stamina
	for tick: int in 108:
		p._physics_process(1.0/240)
		p.controls.dive_triggered = false
		if p.struck:
			break
		b._physics_process(1.0/240)
	check(p.heading.x>.1 and p.struck and p.kind==Shot.LOB,"dive leads moving ball")
	check(p.stamina==before-p.dive_cost,"dive cost")
	p.free()
	b.free()
	print("Balance checks ",checks," failed ",failures)
	quit(1 if failures else 0)

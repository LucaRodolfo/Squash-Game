extends SceneTree

const Shot = PlayerInputChannel.Shot
var player := SquashPlayer.new()
var ball := SquashBall.new()
var failures := 0

func sample(label: String,kind: int,power: float,planted: bool,rushed: bool,volley: bool) -> Vector3:
	seed(8082)
	var legal := 0
	var speed := 0.0
	var horizontal := 0.0
	const N := 240
	for i: int in N:
		ball.heat = .5
		ball.launch(Vector3(.75,.85,5.4),Vector3(0,0,10))
		ball._flight.bounces = 0 if volley else 1
		ball._flight.front = true
		player.position = Vector3(-.42 if rushed else 0,0,5.5)
		player.velocity = Vector2(4.1,0) if rushed else Vector2.ZERO
		player.shuffled = not rushed
		player.plant_time = .21 if planted else 0
		player.kind = kind
		player.sigma = .036*pow(power,1.3)
		player.drive_speed = 23+15*power
		player.swing = .145 if rushed else .075
		player.struck = false
		player.lane = 1
		player.contact()
		if not player.struck:
			failures += 1
			break
		speed += ball.velocity.length()
		var trial := ball._flight.copy()
		for step: int in 600:
			ball._step(trial,1.0/240,false)
			if trial.bounces or trial.ended:
				break
		if trial.front and trial.bounces:
			legal += 1
			horizontal += absf(trial.first_bounce.x-(3.02 if kind==Shot.DRIVE else 2.85))
	var results := Vector3(legal,speed/N,horizontal/maxi(1,legal))
	print(label," - legal of 240, mean pace, lane error ",results)
	return results

func _initialize() -> void:
	player.ball = ball
	player.stamina = player.bars
	var base := sample("Balanced drive",Shot.DRIVE,.5,false,false,false)
	var plant := sample("Planted drive",Shot.DRIVE,.5,true,false,false)
	var volley := sample("Volley",Shot.DRIVE,.5,false,false,true)
	var strong := sample("Power drive",Shot.DRIVE,1,false,false,false)
	var clean := sample("Clean drop",Shot.DROP,.5,false,false,false)
	var hurried := sample("Running late drop",Shot.DROP,.5,false,true,false)
	var set_drop := sample("Planted drop",Shot.DROP,.5,true,false,false)
	if strong.y<=base.y or volley.y<=base.y or plant.y<=base.y or plant.z>=base.z:
		failures += 1
	if clean.x<=hurried.x or set_drop.z>=clean.z:
		failures += 1
	player.free()
	ball.free()
	print("Spread checks complete, failures ",failures)
	quit(1 if failures else 0)

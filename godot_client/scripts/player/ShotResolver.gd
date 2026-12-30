class_name ShotResolver
extends RefCounted

const Shot = PlayerInputChannel.Shot
var ball: SquashBall
# A dedicated serve solver plans against the temperature after contact.
var serve_heat: float = -1
var simulation_heat: float:
	get: return serve_heat if serve_heat>=0 else ball.heat
var pace: float = 29
var origin: Vector3

# Preserve the intended front-wall height on deep retrieves as flight time
# increases. Approximate drag over the horizontal run, keeping exact exit speed.
func scale_power(v: Vector3, mult: float) -> Vector3:
	var scaled := v*mult
	if v.z>=-.01 or origin.z<=.02 or mult<=0:
		return scaled
	var time := (origin.z-.02)/-v.z
	var run := Vector2(v.x,v.z).length()*time
	var drop := .5*ball.gravity*time*time*(1.0+2.0*ball.drag*run/3.0)
	var rise := drop*(1.0/(mult*mult)-1.0)
	return (v+Vector3.UP*(rise/time)).normalized()*scaled.length()

# Reuse the live ball's coefficients without changing its flight.
func trace(v: Vector3, front: bool = false) -> Vector3:
	var trial := BallPhysics.new()
	trial.p = origin
	trial.v = v
	trial.heat = simulation_heat
	var back := false
	for i: int in 360 if front else 480:
		trial.first_contact = Vector3.INF
		var vz := trial.v.z
		ball._integrate(trial,1.0/120,false)
		if front and trial.front:
			return trial.first_contact if trial.first_wall=="front" else trial.p
		if vz > 0 and trial.v.z < 0:
			back = true
		if trial.bounces and trial.front:
			var point := trial.first_contact if trial.first_wall=="floor" else trial.p
			return Vector3(point.x,0,19.5-point.z if back else point.z)
		if trial.ended:
			break
	return Vector3.INF

func bank_shot(side: float,style: int) -> Vector3:
	var high := style == Shot.LOB
	var attack := style == Shot.DROP
	var h := 2.15 if high else .67 if attack else 1.03
	var speed := clampf(pace*(.64 if high else .88 if attack else .76),17,31)
	var across := clampf(1.25+.7*(origin.y-1)-.1*(origin.z-5),.2,2.45)
	var x := -side*(.35 if high else across if attack else across*.65)
	var target := Vector3(side*6.4-x,h,.02)
	for i: int in 8:
		var v := ball._low_arc(target-origin,speed)
		var hit := trace(v,true)
		if hit == Vector3.INF:
			speed *= 1.12
			target.y += .12
		elif i == 7 or (absf(hit.x-x)<.02 and absf(hit.y-h)<.02):
			return v
		else:
			target += Vector3(hit.x-x,h-hit.y,0)
	return ball._low_arc(Vector3(side*6.4-x,h+.35,.02)-origin,clampf(pace*.76,17,31))

func lob(x: float) -> Vector3:
	var vy := sqrt(19.62*(4.35-origin.y))
	var flight := vy/9.81+sqrt(8.7/9.81)
	var v := Vector3((x-origin.x)/flight,vy,-(origin.z+8.4*1.95)/flight)
	for i: int in 5:
		var b := trace(v)
		if b == Vector3.INF:
			v.z *= .85
		elif b.distance_to(Vector3(x,0,8.4)) < .08:
			break
		else:
			v.x += (x-b.x)/flight
			v.z -= (8.4-b.z)*1.9/flight
	return v

func aim(x: float,h: float,s: float) -> Vector3:
	return ball.aim_at_point(origin,Vector3(x,h,.02),s)

# Choose the angle at the player's actual pace. Only guard against an
# illegal flight when the lowest safe aim still sends the ball out.
func drive(x: float, depth: float = 7.3125) -> Vector3:
	var low := .53
	var high := 4.25
	var best := aim(x,low,pace)
	var landing := trace(best)
	if landing.is_finite() and landing.z>=depth:
		return best
	var error := absf(landing.z-depth)
	for i: int in 9:
		var mid := (low+high)*.5
		var v := aim(x,mid,pace)
		landing = trace(v)
		var miss := absf(landing.z-depth)
		if miss<error:
			error = miss
			best = v
		if error<.055:
			break
		if landing.z>depth:
			high = mid
		else:
			low = mid
	if is_inf(error):
		# A low pickup by the front wall may have to climb so steeply
		# that even the minimum height clears the back out line. Find
		# the fastest legal rebound with some margin for scatter.
		var safe := minf(7,pace)
		var unsafe := pace
		best = aim(x,.53,safe)
		for i: int in 9:
			var mid := (safe+unsafe)*.5
			var v := aim(x,.53,mid)
			if trace(v).z>11.5:
				unsafe = mid
			else:
				safe = mid
				best = v
	return best

func wall_x(x: float,depth: float) -> float:
	var run := maxf(.04,origin.z-.02)
	return origin.x+(x-origin.x)*run/(run+.92/(.5+.12*simulation_heat)*depth)

func resolve(kind: int,style: int,lane: float,px: float,rail: bool) -> Vector3:
	origin = ball.position
	var x := lane*(3.02 if kind==Shot.DRIVE else 2.85) if lane else px
	if kind == Shot.BOAST:
		return bank_shot(-1 if (lane if lane else origin.x)<0 else 1,style)
	if kind == Shot.LOB:
		return lob(x)
	if kind == Shot.DROP:
		var tx := wall_x(x,1.35)
		var v := Vector3.ZERO
		for i: int in 5:
			v = aim(tx,.73,pace*1.3) if origin.y>1.9 else aim(tx,.68,clampf(7+Vector2(tx-origin.x,origin.z).length(),7.5,16))
			var b := trace(v)
			if b == Vector3.INF or absf(b.x-x)<.1:
				break
			tx = wall_x(x,b.z)
		return v
	if rail:
		return drive(px)
	var first := drive(wall_x(x,7.3125))
	var bounce := trace(first)
	if bounce == Vector3.INF or absf(bounce.x-x)<.14:
		return first
	var retry := drive(wall_x(x,bounce.z))
	return retry if absf(trace(retry).x-x)<absf(bounce.x-x) else first

func perturb(v: Vector3,sigma: float,elevation: float = 1.0) -> Vector3:
	var yaw := atan2(v.x,-v.z)+randfn(0,sigma)
	var pitch := asin(clampf(v.y/v.length(),-1,1))+randfn(0,sigma*.7*elevation)
	return Vector3(sin(yaw)*cos(pitch),sin(pitch),-cos(yaw)*cos(pitch))*v.length()*(1+randfn(0,sigma*1.2))

static func in_window(t: float,offset: Vector2,height: float) -> bool:
	return t>=.06 and t<=.30 and offset.length()<=1.3 and height>=.02 and height<=2.35

static func forehand(local_x: float,height: float) -> bool:
	return local_x>=-.08 or smoothstep(1.67,1.98,height)>=.6


func solve_landing(h: float,x: float,z: float,s: float) -> Vector3:
	var best := Vector3.ZERO
	for outer: int in 6:
		var lo := -3.05
		var hi := 3.05
		var v := Vector3.ZERO
		var land := Vector3.INF
		for k: int in 9:
			var mid := (lo+hi)*.5
			v = aim(mid,h,s)
			land = trace(v)
			if land==Vector3.INF:
				break
			if land.x<x:
				lo = mid
			else:
				hi = mid
		if land==Vector3.INF:
			s *= 1.15
			continue
		best = v
		if absf(land.z-z)<.2:
			break
		s *= clampf(sqrt(z/maxf(.5,land.z)),.8,1.25)
	return best

func serve(box: int,lift: bool,power: bool,ax: float) -> Vector3:
	var want := clampf(2.2-ax*box*.8,.7,2.8)
	var height := 3.7 if lift else 2.15 if power else 2.3
	var depth := 8.4 if lift else 7.9 if power else 7.3
	# From a waist-high contact a wide trial can hit the side twice, so
	# landing X is not monotonic. Solve the direct wall lane first.
	var v := Vector3.ZERO
	for k: int in 5:
		var lane := wall_x(-box*maxf(.6,want-k*.35),depth)
		v = pace_for_depth(Vector3(lane,height,.02),13 if lift else 18,depth,38)
		if good_service(v,box):
			break
	return v

func pace_for_depth(target: Vector3,s: float,z: float,cap: float = INF) -> Vector3:
	var v := ball.aim_at_point(origin,target,s)
	if target.z>.1:
		return v
	var good := Vector3.ZERO
	for i: int in 10:
		var land := trace(v)
		if land==Vector3.INF:
			if good!=Vector3.ZERO:
				return good
			s *= .9
		else:
			good = v
			if land.z>=z-.3 or s>=cap:
				break
			s = minf(cap,s*clampf(sqrt(z/maxf(.5,land.z)),1.04,1.18))
		v = ball.aim_at_point(origin,target,s)
	return good if good!=Vector3.ZERO else v

func targeted(target: Vector3,kind: int) -> Vector3:
	if kind==Shot.DROP:
		return ball.aim_at_point(origin,target,clampf(7+Vector2(target.x-origin.x,target.z-origin.z).length(),7.5,16))
	if kind==Shot.LOB:
		return pace_for_depth(target,12.5,8.4)
	# A manually placed drive may intentionally rebound off the back wall.
	return ball.aim_at_point(origin,target,pace)

func good_service(v: Vector3,box: int) -> bool:
	var trial := BallPhysics.new()
	trial.p = origin
	trial.v = v
	trial.heat = simulation_heat
	for i: int in 960:
		ball._step(trial,1.0/240,false)
		if trial.ended or (trial.first_wall!="" and trial.first_wall!="front"):
			return false
		if trial.front and (trial.first_contact.y<=1.83 or absf(trial.first_contact.x)>=3.176):
			return false
		if trial.bounces>0:
			return trial.p.z>5.49 and trial.p.x*box<-.025
	return false

func serve_target(target: Vector3,kind: int,power: bool,box: int) -> Vector3:
	var base := pace_for_depth(target,15,9) if kind==Shot.LOB else pace_for_depth(target,18,6.3 if kind==Shot.DROP else 7.3,38)
	if not power:
		return base
	var s := base.length()
	if not good_service(base,box):
		return ball.aim_at_point(origin,target,s*1.25)
	for i: int in 8:
		var mult := 1.4-i*.05
		var v := ball.aim_at_point(origin,target,s*mult)
		if good_service(v,box) and good_service(ball.aim_at_point(origin,target,s*(mult+.06)),box):
			return v
	return base

func make_shot(kind: int,x: float,y: float) -> Vector3:
	var ax := clampf(x,-1,1)
	var ay := clampf(y,0,1)
	var tx := 2.9*ax
	var v := Vector3.ZERO
	match kind:
		Shot.DROP:
			v = aim(tx,.6+.3*ay,clampf(7.5+Vector2(tx-origin.x,origin.z).length(),8,17))
		Shot.LOB:
			v = solve_landing(3.3+.6*ay,2.7*ax,8.5,13)
		Shot.BOAST:
			var side := signf(ax) if absf(ax)>.15 else 1.0 if origin.x>=0 else -1.0
			var h := .85+.5*ay
			var target := Vector3(8*side,h,.02)
			for k: int in 8:
				v = ball._low_arc(target-origin,25)
				var hit := trace(v,true)
				if hit==Vector3.INF:
					v = Vector3.ZERO
					break
				var adjust := Vector3(hit.x+side*1.6,h-hit.y,0)
				if adjust.length()<.02:
					break
				target += adjust
	if v!=Vector3.ZERO:
		return v
	for s: int in [31,27,23,19,16] if kind==Shot.DRIVE else [24,19,15]:
		v = aim(tx,.8+1.3*ay,s)
		if trace(v)!=Vector3.INF:
			break
	return v

# Plan components are the wall height, landing x, landing z and initial pace.
func planned(plan: Vector4,kind: int) -> Vector3:
	if kind==Shot.BOAST:
		return make_shot(kind,plan.y,.2)
	if kind==Shot.DROP:
		return aim(plan.y,plan.x,clampf(7.5+Vector2(plan.y-origin.x,origin.z).length(),8,17))
	if kind==Shot.DRIVE:
		if plan.z==0:
			return aim(plan.y,plan.x,pace)
		return drive(wall_x(plan.y,plan.z),plan.z)
	if plan.z==0:
		return aim(plan.y,plan.x,plan.w)
	return solve_landing(plan.x,plan.y,plan.z,plan.w)

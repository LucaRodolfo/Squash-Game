extends RefCounted


static func S(v: float) -> float:
	if not is_finite(v):
		return 0.0
	return clampf(v, -1.0, 1.0)


static func U(v: float) -> float:
	if not is_finite(v):
		return 0.0
	return clampf(v, 0.0, 1.0)


static func B(v: bool) -> float:
	return 1.0 if v else 0.0


func build(m: MatchManager, seat: int) -> PackedFloat32Array:
	var values := PackedFloat32Array()
	values.resize(40)
	fill(m,seat,values)
	return values


func fill(m: MatchManager, seat: int, arr: PackedFloat32Array) -> void:
	var p := m.players[seat]
	var o := m.players[1 - seat]
	var b := m.ball


	arr[0] = S(p.position.x / 3.2)
	arr[1] = U(p.position.z / 9.75)
	arr[2] = S(p.velocity.x / 8.5)
	arr[3] = S(p.velocity.y / 8.5)
	arr[4] = U(p.stamina / p.bars) if p.bars > 0 else 0.0
	arr[5] = B(p.on_t())

	arr[6] = S(o.position.x / 3.2)
	arr[7] = U(o.position.z / 9.75)
	arr[8] = S(o.velocity.x / 8.5)
	arr[9] = S(o.velocity.y / 8.5)
	arr[10] = U(o.stamina / o.bars) if o.bars > 0 else 0.0
	arr[11] = B(o.on_t())

	arr[12] = S(b.position.x / 3.2)
	arr[13] = U(b.position.y / 5.64)
	arr[14] = U(b.position.z / 9.75)
	arr[15] = S(b.velocity.x / 60.0)
	arr[16] = S(b.velocity.y / 60.0)
	arr[17] = S(b.velocity.z / 60.0)
	arr[18] = U(b.heat)
	arr[19] = U(float(b.bounce_count) / 2.0)
	arr[20] = B(b.reached_front)
	arr[21] = B(m.front)
	arr[22] = B(b.active)

	arr[23] = B(m.last == seat)
	arr[24] = B(m.rules.server == seat)
	arr[25] = S(float(m.rules.box))
	arr[26] = U(float(m.state) / 7.0)
	arr[27] = U(float(m.serve_phase) / 5.0)
	arr[28] = U(m.server.serve_progress)
	arr[29] = B(m.release_queued)
	arr[30] = -1.0 if m.marker < 0 else U(pingpong(m.marker, 1.0))
	arr[31] = -1.0 if m.marker < 0 else U(m.zone)

	arr[32] = S(CourtBounds.LOW.x / 10.0)
	arr[33] = U(CourtBounds.LOW.y / 10.0)
	arr[34] = U(CourtBounds.LOW.z / 10.0)
	arr[35] = U(CourtBounds.HIGH.x / 10.0)
	arr[36] = U(CourtBounds.HIGH.y / 10.0)
	arr[37] = U(CourtBounds.HIGH.z / 10.0)

	arr[38] = -1.0 if p.swing < 0 else U(p.swing / 0.42)
	arr[39] = -1.0 if p.dive < 0 else U(p.dive / p.finish)



# v2 appends applied slider values (not the unrounded design targets).
func extended(m: MatchManager, seat: int, a: PackedFloat32Array) -> void:
	fill(m,seat,a)
	for i: int in 2:
		var actor := m.players[seat if i==0 else 1-seat]
		a[40+2*i] = S((actor.drive_speed-30.5)/7.5)
		# A bonus tank no longer implies a slower runner. Stamina fractions
		# still come from the real tank in channels 4 and 10.
		a[41+2*i] = S((actor.speed-5.2)/1.2) if actor.has_meta("cpu_id") else S((5-actor.bars)/2)
		var k := 44+10*i
		a[k] = U(actor.cooldown/(actor.effort_duration+actor.effort_cooldown))
		a[k+1] = U(actor.effort/actor.effort_duration)
		a[k+2] = U(actor.lunge_cd/1.2)
		a[k+3] = B(actor.lunging)
		a[k+4] = U(actor.bonus/1.1)
		a[k+5] = U(actor.cut_cd/.65)
		a[k+6] = B(actor.regenerating)
		# Preserve the 80-input layout, including all four build values.
		# Shuffle takes the top quarter of this channel, fully planted = 1.
		var charge := U(actor.plant_time*1000/maxi(1,SquashPlayer.plant_ms()))
		a[k+7] = .75+.25*charge if actor.shuffled else 0.0
		a[k+8] = S(actor.dive/actor.finish) if actor.dive>=0 else -1.0
		a[k+9] = U(actor.swing/.42) if actor.swing>=0 else -1.0
	var p := m.players[seat]
	a[64] = S(p.face/PI)
	a[65] = U(p.cut/.2)
	a[66] = B(p.lock)
	a[67] = B(m.stopped)
	a[68] = B(m.power)
	a[69] = B(m.rules.choice)
	a[70] = B(m.referee.touching)
	a[71] = U(m.ball._flight.nick_left/.55)
	a[72] = U(m.rules.points[seat]/15.0)
	a[73] = U(m.rules.points[1-seat]/15.0)
	a[74] = U(m.elapsed/5.0)
	a[75] = B(m.serve)
	# 76..79 are the input history and forecast written by the motor.

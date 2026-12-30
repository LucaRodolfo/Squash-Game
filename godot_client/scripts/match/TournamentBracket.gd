class_name TournamentBracket
extends RefCounted

const HUMAN := "human"
const ORDER := [1,16,8,9,5,12,4,13,6,11,3,14,7,10,2,15]
const ROUNDS := ["Round of 16","Quarterfinals","Semifinals","Championship Final"]
var entrants: Dictionary[int,String] = {}
var ratings: Dictionary[String,float] = {}
var rounds: Array[Array] = []
var champion := ""
var rng := RandomNumberGenerator.new()

func initialize(profiles: Array[CPUProfile], human_seed: int = 16, draw_seed: int = 42) -> bool:
	if profiles.size()!=15 or human_seed<1 or human_seed>16:
		return false
	var slots: Dictionary[int,String] = {}
	var elo: Dictionary[String,float] = {}
	slots[human_seed] = HUMAN
	for cpu: CPUProfile in profiles:
		if not cpu or cpu.id.is_empty() or cpu.id==HUMAN or elo.has(cpu.id) or cpu.seed not in range(1,16):
			return false
		var slot := cpu.seed + int(cpu.seed>=human_seed)
		if slots.has(slot):
			return false
		slots[slot] = cpu.id
		elo[cpu.id] = 1800.0-45.0*cpu.seed
	entrants = slots
	ratings = elo
	rng.seed = draw_seed
	champion = ""
	rounds.clear()
	for r: int in 4:
		var games: Array[Dictionary] = []
		for i: int in (8 >> r):
			games.append({"a":slots[ORDER[2*i]] if r==0 else "",
				"b":slots[ORDER[2*i+1]] if r==0 else "", "winner":""})
		rounds.append(games)
	return true

func _pending(r: int, i: int) -> Dictionary:
	if r<0 or r>=rounds.size() or i<0 or i>=rounds[r].size():
		return {}
	var game: Dictionary = rounds[r][i]
	return game if game.winner=="" and game.a!="" and game.b!="" else {}

func record_result(r: int, i: int, winner: String) -> bool:
	var game := _pending(r,i)
	if game.is_empty() or (winner!=game.a and winner!=game.b):
		return false
	game.winner = winner
	if r==3:
		champion = winner
	else:
		rounds[r+1][i >> 1]["b" if i%2 else "a"] = winner
	return true

func simulate(r: int, i: int) -> bool:
	var game := _pending(r,i)
	if game.is_empty() or game.a==HUMAN or game.b==HUMAN:
		return false
	var chance := 1.0/(1.0+pow(10.0,(ratings[game.b]-ratings[game.a])/400.0))
	return record_result(r,i,game.a if rng.randf()<chance else game.b)

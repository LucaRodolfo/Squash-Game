class_name ScoringRules
extends RefCounted

var target: int = 11
var best_of: int = 5
var points: Array[int] = [0,0]
var games: Array[int] = [0,0]
var history: Array[Vector2i] = []
var server: int
var box: int = 1
var choice: bool = true
var finished: bool
var interval: bool

func reset(first: int = 0, format: int = 5, goal: int = 11) -> void:
	server = first
	best_of = format
	target = goal
	games.fill(0)
	history.clear()
	finished = false
	next_game()

func next_game() -> void:
	interval = false
	points.fill(0)
	box = 1
	choice = true

func game_ball(i: int) -> bool:
	return points[i]+1 >= target and points[i]>points[1-i]

func match_ball(i: int) -> bool:
	return game_ball(i) and (games[i]+1)*2>best_of

func award(i: int) -> bool:
	if finished or interval:
		return false
	var won := game_ball(i)
	choice = i!=server
	box = 1 if choice else -box
	server = i
	points[i] += 1
	if won:
		interval = true
		history.append(Vector2i(points[0],points[1]))
		games[i] += 1
		finished = games[i]*2>best_of
	return won

func number(n: int) -> String:
	return "love" if n==0 else str(n)

func score_call() -> String:
	return number(points[server])+("-all" if points[0]==points[1] else "–"+number(points[1-server]))

func games_call(names: Array[String]) -> String:
	var lead := int(games[1]>games[0])
	var count := "%d %s"%[games[lead],"game" if games[lead]==1 else "games"]
	if games[0]==games[1]:
		return count+" all"
	return names[lead]+(" lead " if names[lead]=="You" else " leads ")+count+" to "+number(games[1-lead])

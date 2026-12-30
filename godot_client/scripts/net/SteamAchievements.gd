class_name SteamAchievements
extends Node

# Replace these API names with the actual Steamworks definitions for Stage 6C.
const FIRST_WIN: String = "FIRST_WIN"
const BAGELED: String = "BAGELED"
const ROLLING_NICK_WINNER: String = "ROLLING_NICK_WINNER"
const DIVE_WINNER: String = "DIVE_WINNER"

var service: SteamBootstrap
var game: MatchManager
var local_player: int
var previous_points: Array[int] = [0, 0]
var previous_winners: int
var nick_shot: bool
var last_striker: int = -1
var dive_shot: bool

func attach(bootstrap: SteamBootstrap, match_manager: MatchManager, player_index: int) -> void:
	service = bootstrap
	game = match_manager
	local_player = player_index
	if not service.production_app_id_active or game.solo:
		return
	game.match_ended.connect(_match_ended)
	game.game_ended.connect(_game_ended)
	game.score_changed.connect(_score_changed)
	game.ball.rolling_nick_triggered.connect(_nick)
	for player: SquashPlayer in game.players:
		player.ball_struck.connect(_struck)

func _struck(player_index: int, _shot: int, _speed: float, _forehand: bool) -> void:
	last_striker = player_index
	nick_shot = false
	dive_shot = player_index == local_player and game.players[player_index].dive >= 0

func _nick(_position: Vector3) -> void:
	nick_shot = last_striker == local_player

func _game_ended(winner: int) -> void:
	if winner == local_player and game.rules.points[winner] == 11 and game.rules.points[1-winner] == 0:
		unlock(BAGELED)
	previous_points.fill(0)

func _match_ended(winner: int) -> void:
	if winner == local_player:
		unlock(FIRST_WIN)

func _score_changed(points: Array[int], _games: Array[int]) -> void:
	var winners: int = int(game.tally[local_player].winners)
	if points[local_player] > previous_points[local_player] and winners > previous_winners:
		if nick_shot:
			unlock(ROLLING_NICK_WINNER)
		if dive_shot:
			unlock(DIVE_WINNER)
	previous_points.assign(points)
	previous_winners = winners
	nick_shot = false
	dive_shot = false

func unlock(api_name: String) -> void:
	if service and service.available and service.production_app_id_active:
		if bool(service.api.setAchievement(api_name)):
			service.api.storeStats()

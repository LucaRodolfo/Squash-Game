class_name ShotPresets
extends RefCounted

const T := Vector3(0, 1, CourtBounds.SHORT_Z)
const RAIL := Vector3(2.95, 1, CourtBounds.SHORT_Z)
# Sampled directly from shots.ts at the inputs documented in GODOT_RULES.
const DRIVE := Vector3(0, -0.677957117, -45.995003796)
const CROSS := Vector3(-12.078140970, 2.039500081, -28.477340995)
const BOAST := Vector3(22.354847321, 3.359839730, -10.675779983)
const LOB := Vector3(1.692427663, 8.018820478, -10.091293611)
const DROP := Vector3(-6.380340915, 1.546546809, -12.034643037)
# Stage 2 seam demonstration for the tighter 5 cm nick zone.
const NICK := Vector3(5.768586877, 1.27, -13.779113633)

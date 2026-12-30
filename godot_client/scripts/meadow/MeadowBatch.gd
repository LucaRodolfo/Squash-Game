@tool
extends MultiMeshInstance3D

# The headless renderer cannot read back a MultiMesh buffer at import time.
# Store the rows in the scene and upload the whole batch once upon entering it.
@export_storage var placements: PackedFloat32Array
const STRIDE: int = 16  # 3 rows of a transform followed by RGBA


func _ready() -> void:
	if multimesh.instance_count == 0:
		multimesh.instance_count = placements.size() / STRIDE
		multimesh.buffer = placements

from app.detection.models import Detection
from app.scene.metadata import SceneMetadataEngine
from app.scene.relationships import SpatialRelationshipEngine
from app.tracking.tracker import ByteTrackAdapter
from app.vqa.engine import VQAEngine
from app.vqa.router import QuestionRouter


def fixture_scene():
    detections = [Detection(0, "person", .9, [10, 10, 60, 150], [35, 80], 50, 140, 1), Detection(63, "laptop", .8, [180, 80, 280, 160], [230, 120], 100, 80, 2)]
    tracker = ByteTrackAdapter(); tracker.update(detections, 1)
    metadata = SceneMetadataEngine().build(detections, (300, 300, 3), 1, tracker)
    return metadata, SpatialRelationshipEngine().analyze(metadata)


def test_scene_has_count_and_left_relation():
    metadata, relations = fixture_scene()
    assert metadata["counts"] == {"person": 1, "laptop": 1}
    assert any(r["relation"] == "left_of" for r in relations)


def test_count_question_uses_metadata():
    metadata, relations = fixture_scene()
    answer = VQAEngine(QuestionRouter()).answer("How many people are there?", metadata, relations)
    assert answer["source"] == "scene_metadata"
    assert "1 person" in answer["answer"]

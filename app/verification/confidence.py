from app.detection.models import Detection


class ConfidenceAwareVerifier:
    """Routes only uncertain detections to a provided verifier; never fabricates verification."""
    def __init__(self, enabled: bool, threshold: float): self.enabled, self.threshold = enabled, threshold

    def candidates(self, detections: list[Detection]) -> list[Detection]:
        return [d for d in detections if self.enabled and d.confidence < self.threshold]

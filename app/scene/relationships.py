from math import hypot


class SpatialRelationshipEngine:
    def __init__(self, near_ratio: float = 0.27): self.near_ratio = near_ratio

    def analyze(self, metadata: dict) -> list[dict]:
        objects, size = metadata["objects"], metadata["image_size"]
        diagonal = hypot(size["width"], size["height"])
        relations = []
        for i, a in enumerate(objects):
            for b in objects[i + 1:]:
                ax, ay = a["center"]; bx, by = b["center"]
                aid, bid = a["id"], b["id"]
                # avoid arbitrary left/right when vertically aligned
                if abs(ax-bx) > size["width"] * .08:
                    relations += [{"subject": aid, "relation": "left_of" if ax < bx else "right_of", "object": bid}]
                if abs(ay-by) > size["height"] * .08:
                    relations += [{"subject": aid, "relation": "above" if ay < by else "below", "object": bid}]
                relations += [{"subject": aid, "relation": "near" if hypot(ax-bx, ay-by) / diagonal < self.near_ratio else "far", "object": bid}]
                x1, y1, x2, y2 = b["bbox"]
                if x1 <= ax <= x2 and y1 <= ay <= y2:
                    relations += [{"subject": aid, "relation": "inside", "object": bid}]
        return relations

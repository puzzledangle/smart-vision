import re
import numpy as np
from .router import QuestionRoute, QuestionRouter
from .vlm import VisionLanguageModel
from app.scene.scene_graph import SceneGraph


class VQAEngine:
    def __init__(self, router: QuestionRouter, vlm: VisionLanguageModel | None = None): self.router, self.vlm = router, vlm

    @staticmethod
    def _target(question: str, known: list[str]) -> str | None:
        q = question.lower()
        synonyms = {
            "person": ["people", "person", "persons", "human", "humans", "man", "men", "woman", "women"],
            "car": ["car", "cars", "automobile", "automobiles", "vehicle", "vehicles"],
        }
        for name in known:
            patterns = [rf"\b{re.escape(name.lower())}s?\b"]
            if name.lower() in synonyms:
                patterns.extend(rf"\b{re.escape(syn)}\b" for syn in synonyms[name.lower()])
            if any(re.search(pat, q) for pat in patterns):
                return name
        return None

    @staticmethod
    def _plural(n: int, word: str) -> str: return word if n == 1 else word + "s"

    def answer(self, question: str, metadata: dict, relationships: list[dict], image: np.ndarray | None = None) -> dict:
        route, counts = self.router.route(question), metadata.get("counts", {})
        target = self._target(question, list(counts))
        if route == QuestionRoute.COUNTING:
            if target: return {"answer": f"There {'is' if counts[target] == 1 else 'are'} {counts[target]} {self._plural(counts[target], target)}.", "source": "scene_metadata", "route": route}
            return {"answer": f"I can count {sum(counts.values())} detected objects.", "source": "scene_metadata", "route": route}
        if route == QuestionRoute.OBJECT_LIST:
            text = ", ".join(f"{n} {self._plural(n, name)}" for name, n in counts.items()) or "no objects"
            return {"answer": f"Visible detected objects: {text}.", "source": "scene_metadata", "route": route}
        if route == QuestionRoute.OBJECT_EXISTENCE and target:
            return {"answer": f"{'Yes' if counts[target] else 'No'}, {'there is' if counts[target] == 1 else 'there are'} {counts[target]} detected {self._plural(counts[target], target)}.", "source": "scene_metadata", "route": route}
        if route in (QuestionRoute.SPATIAL_RELATIONSHIP, QuestionRoute.TRACKING):
            matches = [r for r in relationships if not target or target in (r["subject"], r["object"])]
            if matches:
                text = "; ".join(f"{r['subject']} is {r['relation'].replace('_', ' ')} {r['object']}" for r in matches[:6])
                return {"answer": text + ".", "source": "scene_graph", "route": route}
            return {"answer": "I do not have a reliable detected spatial relationship for that question.", "source": "scene_graph", "route": route}
        if route == QuestionRoute.SCENE_DESCRIPTION:
            return self.describe(metadata, relationships, image)
        if self.vlm and image is not None:
            graph = SceneGraph.build(metadata, relationships)
            return {"answer": self.vlm.answer(image, question, SceneGraph.context(graph)), "source": "vision_language_model", "route": route}
        return {"answer": "I can answer counts, visible-object, existence, and spatial questions from the current detections. Enable the optional local VLM for this visual reasoning question.", "source": "unavailable_vlm", "route": route}

    def describe(self, metadata: dict, relationships: list[dict], image: np.ndarray | None = None) -> dict:
        if self.vlm and image is not None:
            graph = SceneGraph.build(metadata, relationships)
            return {"answer": self.vlm.answer(image, "Describe this scene concisely.", SceneGraph.context(graph)), "source": "vision_language_model", "route": QuestionRoute.SCENE_DESCRIPTION}
        counts = metadata.get("counts", {})
        items = ", ".join(f"{n} {self._plural(n, name)}" for name, n in counts.items()) or "no confidently detected objects"
        near = next((r for r in relationships if r["relation"] == "near"), None)
        suffix = f" {near['subject']} is near {near['object']}." if near else ""
        return {"answer": f"The scene contains {items}." + suffix, "source": "scene_metadata", "route": QuestionRoute.SCENE_DESCRIPTION}

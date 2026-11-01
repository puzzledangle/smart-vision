class SceneGraph:
    @staticmethod
    def build(metadata: dict, relationships: list[dict]) -> dict:
        return {"nodes": metadata["objects"], "edges": relationships}

    @staticmethod
    def context(graph: dict) -> str:
        objects = ", ".join(node["id"] for node in graph["nodes"]) or "none"
        rels = "; ".join(f"{r['subject']} {r['relation'].replace('_', ' ')} {r['object']}" for r in graph["edges"])
        return f"Detected objects: {objects}. Relationships: {rels or 'none'}."

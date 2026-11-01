from enum import Enum
import re


class QuestionRoute(str, Enum):
    COUNTING = "counting"; OBJECT_LIST = "object_list"; OBJECT_EXISTENCE = "object_existence"
    SPATIAL_RELATIONSHIP = "spatial_relationship"; TRACKING = "tracking"; SCENE_DESCRIPTION = "scene_description"
    VISUAL_REASONING = "visual_reasoning"; UNKNOWN = "unknown"


class QuestionRouter:
    def route(self, question: str) -> QuestionRoute:
        q = question.lower().strip()
        if not q: return QuestionRoute.UNKNOWN
        if re.search(r"\bhow many\b|\bnumber of\b|\bcount\b", q): return QuestionRoute.COUNTING
        if re.search(r"what objects|objects (are )?visible|what (can|do) you see", q): return QuestionRoute.OBJECT_LIST
        if re.search(r"is there|are there|do you see|is .* visible", q): return QuestionRoute.OBJECT_EXISTENCE
        if re.search(r"left|right|above|below|near|far|closest|inside|on the", q): return QuestionRoute.SPATIAL_RELATIONSHIP
        if re.search(r"track|tracking|id|been visible", q): return QuestionRoute.TRACKING
        if re.search(r"describe|what is happening|scene", q): return QuestionRoute.SCENE_DESCRIPTION
        if re.search(r"holding|doing|wearing|color|colour|read|why|type of", q): return QuestionRoute.VISUAL_REASONING
        return QuestionRoute.UNKNOWN

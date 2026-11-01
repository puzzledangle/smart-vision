from abc import ABC, abstractmethod
import numpy as np


class VisionLanguageModel(ABC):
    @abstractmethod
    def answer(self, image: np.ndarray, question: str, context: str | None = None) -> str: ...


class TransformersVLM(VisionLanguageModel):
    """Actual local BLIP VQA backend, loaded lazily only when invoked."""
    def __init__(self, model_name: str, device: str = "cpu"):
        self.model_name, self.device, self._processor, self._model = model_name, device, None, None

    def _load(self):
        if self._model is not None: return
        try:
            from transformers import BlipProcessor, BlipForQuestionAnswering
            self._processor = BlipProcessor.from_pretrained(self.model_name)
            self._model = BlipForQuestionAnswering.from_pretrained(self.model_name).to(self.device)
        except ImportError as exc:
            raise RuntimeError("Local VLM needs 'transformers' and 'pillow'. Install optional VLM dependencies.") from exc

    def answer(self, image: np.ndarray, question: str, context: str | None = None) -> str:
        self._load()
        from PIL import Image
        rgb = Image.fromarray(image[:, :, ::-1])
        inputs = self._processor(images=rgb, text=question, return_tensors="pt").to(self.device)
        output = self._model.generate(**inputs, max_new_tokens=30)
        return self._processor.decode(output[0], skip_special_tokens=True)

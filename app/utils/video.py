import time

class RuntimeMeter:
    def __init__(self): self.previous = time.perf_counter()
    def tick(self) -> dict:
        now = time.perf_counter(); latency = (now-self.previous)*1000; self.previous = now
        return {"latency_ms": round(latency, 1), "fps": round(1000/latency, 1) if latency else 0}

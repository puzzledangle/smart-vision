import sqlite3
import json
import time
from pathlib import Path
from typing import List, Dict, Any, Optional

DB_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "analytics_sessions.db"

def init_db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(str(DB_PATH)) as conn:
        cursor = conn.cursor()
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                created_at REAL,
                source_type TEXT,
                source_name TEXT,
                total_frames INTEGER DEFAULT 0,
                avg_fps REAL DEFAULT 0,
                avg_latency_ms REAL DEFAULT 0,
                enhanced_frames INTEGER DEFAULT 0,
                unique_classes TEXT,
                unique_track_ids INTEGER DEFAULT 0,
                notes TEXT
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS frame_telemetry (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT,
                frame_index INTEGER,
                timestamp REAL,
                brightness REAL,
                sharpness REAL,
                was_enhanced INTEGER,
                enhancers_triggered TEXT,
                fps REAL,
                latency_ms REAL,
                object_count INTEGER,
                tracked_count INTEGER,
                detected_classes TEXT,
                FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
            )
        """)
        conn.commit()

init_db()

class AnalyticsManager:
    @staticmethod
    def create_session(session_id: str, source_type: str = "video", source_name: str = "") -> dict:
        now = time.time()
        with sqlite3.connect(str(DB_PATH)) as conn:
            cursor = conn.cursor()
            cursor.execute("""
                INSERT OR REPLACE INTO sessions 
                (id, created_at, source_type, source_name, total_frames, avg_fps, avg_latency_ms, enhanced_frames, unique_classes, unique_track_ids)
                VALUES (?, ?, ?, ?, 0, 0.0, 0.0, 0, '[]', 0)
            """, (session_id, now, source_type, source_name))
            conn.commit()
        return {"id": session_id, "created_at": now, "source_type": source_type, "source_name": source_name}

    @staticmethod
    def log_frame(session_id: str, frame_data: dict):
        if not session_id:
            return
        metrics = frame_data.get("metrics", {})
        adaptive = frame_data.get("adaptive", {})
        detections = frame_data.get("detections", [])
        classes = list({d.get("class_name") for d in detections if d.get("class_name")})

        with sqlite3.connect(str(DB_PATH)) as conn:
            cursor = conn.cursor()
            cursor.execute("""
                INSERT INTO frame_telemetry (
                    session_id, frame_index, timestamp, brightness, sharpness,
                    was_enhanced, enhancers_triggered, fps, latency_ms,
                    object_count, tracked_count, detected_classes
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (
                session_id,
                metrics.get("frame_index", 0),
                time.time(),
                adaptive.get("brightness", 0.0),
                adaptive.get("sharpness", 0.0),
                1 if adaptive.get("was_enhanced") else 0,
                json.dumps(adaptive.get("triggered", [])),
                metrics.get("fps", 0.0),
                metrics.get("latency_ms", 0.0),
                metrics.get("object_count", 0),
                metrics.get("tracked_count", 0),
                json.dumps(classes),
            ))
            conn.commit()

    @staticmethod
    def finalize_session(session_id: str) -> Optional[dict]:
        with sqlite3.connect(str(DB_PATH)) as conn:
            conn.row_factory = sqlite3.Row
            cursor = conn.cursor()
            cursor.execute("""
                SELECT 
                    COUNT(*) as total_frames,
                    AVG(fps) as avg_fps,
                    AVG(latency_ms) as avg_latency_ms,
                    SUM(was_enhanced) as enhanced_frames
                FROM frame_telemetry WHERE session_id = ?
            """, (session_id,))
            row = cursor.fetchone()
            if not row or row["total_frames"] == 0:
                return None

            cursor.execute("SELECT detected_classes FROM frame_telemetry WHERE session_id = ?", (session_id,))
            class_set = set()
            for r in cursor.fetchall():
                try:
                    for c in json.loads(r["detected_classes"]):
                        class_set.add(c)
                except Exception:
                    pass

            cursor.execute("SELECT MAX(tracked_count) as max_tracks FROM frame_telemetry WHERE session_id = ?", (session_id,))
            track_row = cursor.fetchone()
            max_tracks = track_row["max_tracks"] if track_row else 0

            cursor.execute("""
                UPDATE sessions 
                SET total_frames = ?, avg_fps = ?, avg_latency_ms = ?, enhanced_frames = ?,
                    unique_classes = ?, unique_track_ids = ?
                WHERE id = ?
            """, (
                row["total_frames"],
                round(row["avg_fps"] or 0, 1),
                round(row["avg_latency_ms"] or 0, 1),
                row["enhanced_frames"] or 0,
                json.dumps(sorted(list(class_set))),
                max_tracks or 0,
                session_id
            ))
            conn.commit()
            return AnalyticsManager.get_session(session_id)

    @staticmethod
    def get_session(session_id: str) -> Optional[dict]:
        with sqlite3.connect(str(DB_PATH)) as conn:
            conn.row_factory = sqlite3.Row
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM sessions WHERE id = ?", (session_id,))
            row = cursor.fetchone()
            if not row:
                return None
            res = dict(row)
            try:
                res["unique_classes"] = json.loads(res.get("unique_classes") or "[]")
            except Exception:
                res["unique_classes"] = []
            return res

    @staticmethod
    def list_sessions(limit: int = 50) -> List[dict]:
        with sqlite3.connect(str(DB_PATH)) as conn:
            conn.row_factory = sqlite3.Row
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM sessions ORDER BY created_at DESC LIMIT ?", (limit,))
            rows = cursor.fetchall()
            result = []
            for r in rows:
                item = dict(r)
                try:
                    item["unique_classes"] = json.loads(item.get("unique_classes") or "[]")
                except Exception:
                    item["unique_classes"] = []
                result.append(item)
            return result

    @staticmethod
    def get_session_frames(session_id: str, limit: int = 500) -> List[dict]:
        with sqlite3.connect(str(DB_PATH)) as conn:
            conn.row_factory = sqlite3.Row
            cursor = conn.cursor()
            cursor.execute("""
                SELECT frame_index, timestamp, brightness, sharpness, was_enhanced, 
                       fps, latency_ms, object_count, tracked_count, detected_classes
                FROM frame_telemetry WHERE session_id = ? ORDER BY frame_index ASC LIMIT ?
            """, (session_id, limit))
            rows = cursor.fetchall()
            frames = []
            for r in rows:
                d = dict(r)
                try:
                    d["detected_classes"] = json.loads(d.get("detected_classes") or "[]")
                except Exception:
                    d["detected_classes"] = []
                frames.append(d)
            return frames

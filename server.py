from __future__ import annotations

import base64
import importlib
import json
import math
import os
import random
import re
import sqlite3
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from flask import Flask, jsonify, request, send_file
from flask_cors import CORS
from flask_socketio import SocketIO, emit, join_room, leave_room
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from werkzeug.security import check_password_hash, generate_password_hash

try:
    import jwt  # type: ignore
except Exception:
    jwt = None

try:
    import pymysql  # type: ignore
except Exception:
    pymysql = None

try:
    import cv2  # type: ignore
except Exception:
    cv2 = None

try:
    import numpy as np  # type: ignore
except Exception:
    np = None

try:
    import google.generativeai as genai  # type: ignore
except Exception:
    genai = None

try:
    import whisper  # type: ignore
except Exception:
    whisper = None

try:
    import imageio_ffmpeg  # type: ignore
except Exception:
    imageio_ffmpeg = None

load_dotenv(override=True)

APP_ROOT = Path(__file__).resolve().parent
DB_TYPE = os.getenv('DB_TYPE', 'mysql').lower()
SQLITE_PATH = APP_ROOT / os.getenv('SQLITE_DB_PATH', 'crack_gd.db')
MYSQL_HOST = os.getenv('MYSQL_HOST', '127.0.0.1')
MYSQL_PORT = int(os.getenv('MYSQL_PORT', '3306'))
MYSQL_USER = os.getenv('MYSQL_USER', 'root')
MYSQL_PASSWORD = os.getenv('MYSQL_PASSWORD', 'Subash@1234')
MYSQL_DATABASE = os.getenv('MYSQL_DATABASE', 'crack_gd')
GEMINI_API_KEY = os.getenv('GEMINI_API_KEY', '')
GEMINI_MODEL = os.getenv('GEMINI_MODEL', 'gemini-1.5-flash')
TRANSCRIBE_PROVIDER = os.getenv('TRANSCRIBE_PROVIDER', 'whisper').strip().lower()
WHISPER_MODEL = os.getenv('WHISPER_MODEL', 'tiny').strip()
GEMINI_TIMEOUT_SECONDS = float(os.getenv('GEMINI_TIMEOUT_SECONDS', '12'))
ROBOFLOW_MODEL_ID = os.getenv('ROBOFLOW_MODEL_ID', '')
YOLO_POSE_WEIGHTS = os.getenv('YOLO_POSE_WEIGHTS', 'yolov8n-pose.pt')
JWT_SECRET = os.getenv('JWT_SECRET', 'crack-gd-jwt-secret')
JWT_ALGORITHM = os.getenv('JWT_ALGORITHM', 'HS256')
JWT_EXPIRES_HOURS = int(os.getenv('JWT_EXPIRES_HOURS', '24'))
EXPORT_DIR = APP_ROOT / 'exports'
EXPORT_DIR.mkdir(exist_ok=True)

app = Flask(__name__)
app.config['SECRET_KEY'] = os.getenv('SECRET_KEY', 'crack-gd-secret')
CORS(app, supports_credentials=True)
socketio = SocketIO(app, cors_allowed_origins='*', async_mode='threading')

ROOM_CONNECTIONS: Dict[str, Dict[str, Dict[str, Any]]] = defaultdict(dict)
SOCKET_TO_ROOM: Dict[str, str] = {}
EMAIL_RE = re.compile(r'^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$')
WHISPER_MODEL_INSTANCE = None
WHISPER_MODEL_LOCK = threading.Lock()
GEMINI_EXECUTOR = ThreadPoolExecutor(max_workers=4)
GEMINI_RUNTIME_DISABLED_REASON: Optional[str] = None

POSE = None
POSE_LOAD_ATTEMPTED = False

YOLO_MODEL = None
YOLO_LOAD_ATTEMPTED = False

if GEMINI_API_KEY and genai is not None:
    try:
        genai.configure(api_key=GEMINI_API_KEY)
    except Exception:
        pass

if imageio_ffmpeg is not None:
    try:
        ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
        if ffmpeg_exe:
            os.environ.setdefault('IMAGEIO_FFMPEG_EXE', ffmpeg_exe)
            ffmpeg_dir = str(Path(ffmpeg_exe).resolve().parent)
            current_path = os.environ.get('PATH', '')
            if ffmpeg_dir not in current_path.split(os.pathsep):
                os.environ['PATH'] = f"{ffmpeg_dir}{os.pathsep}{current_path}" if current_path else ffmpeg_dir
    except Exception:
        pass


def db_connect():
    if DB_TYPE == 'mysql':
        if pymysql is None:
            raise RuntimeError('pymysql is not installed. Run pip install -r requirements.txt')
        return pymysql.connect(
            host=MYSQL_HOST,
            port=MYSQL_PORT,
            user=MYSQL_USER,
            password=MYSQL_PASSWORD,
            database=MYSQL_DATABASE,
            autocommit=False,
            cursorclass=pymysql.cursors.DictCursor,
        )
    conn = sqlite3.connect(SQLITE_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def run_script(connection, script: str) -> None:
    if DB_TYPE == 'mysql':
        cursor = connection.cursor()
        for statement in [s.strip() for s in script.split(';') if s.strip()]:
            cursor.execute(statement)
        cursor.close()
    else:
        connection.executescript(script)


def query_all(sql: str, params: tuple = ()) -> List[Dict[str, Any]]:
    connection = db_connect()
    try:
        cursor = connection.cursor()
        if DB_TYPE == 'sqlite':
            cursor.execute(sql.replace('%s', '?'), params)
            rows = [dict(row) for row in cursor.fetchall()]
        else:
            cursor.execute(sql, params)
            rows = list(cursor.fetchall())
        return rows
    finally:
        connection.close()


def query_one(sql: str, params: tuple = ()) -> Optional[Dict[str, Any]]:
    rows = query_all(sql, params)
    return rows[0] if rows else None


def execute(sql: str, params: tuple = ()) -> int:
    connection = db_connect()
    try:
        cursor = connection.cursor()
        if DB_TYPE == 'sqlite':
            cursor.execute(sql.replace('%s', '?'), params)
            lastrowid = cursor.lastrowid
        else:
            cursor.execute(sql, params)
            lastrowid = cursor.lastrowid
        connection.commit()
        return lastrowid or 0
    finally:
        connection.close()


def get_table_columns(connection, table_name: str) -> set[str]:
    cursor = connection.cursor()
    try:
        if DB_TYPE == 'mysql':
            cursor.execute(
                """
                SELECT COLUMN_NAME
                FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = %s AND TABLE_NAME = %s
                """,
                (MYSQL_DATABASE, table_name),
            )
            return {row['COLUMN_NAME'] for row in cursor.fetchall()}
        cursor.execute(f"PRAGMA table_info({table_name})")
        return {row[1] for row in cursor.fetchall()}
    finally:
        cursor.close()


def ensure_column(connection, table_name: str, column_name: str, mysql_sql: str, sqlite_sql: str) -> None:
    columns = get_table_columns(connection, table_name)
    if column_name in columns:
        return
    cursor = connection.cursor()
    try:
        cursor.execute(mysql_sql if DB_TYPE == 'mysql' else sqlite_sql)
    finally:
        cursor.close()


def init_db() -> None:
    connection = db_connect()
    try:
        schema_file = APP_ROOT / ('sql/mysql_schema.sql' if DB_TYPE == 'mysql' else 'database.sql')
        run_script(connection, schema_file.read_text(encoding='utf-8'))
        ensure_column(
            connection,
            'users',
            'password',
            'ALTER TABLE users ADD COLUMN password VARCHAR(255) NOT NULL DEFAULT ""',
            'ALTER TABLE users ADD COLUMN password TEXT NOT NULL DEFAULT ""',
        )
        ensure_column(
            connection,
            'users',
            'password_hash',
            'ALTER TABLE users ADD COLUMN password_hash VARCHAR(255) NOT NULL DEFAULT ""',
            'ALTER TABLE users ADD COLUMN password_hash TEXT NOT NULL DEFAULT ""',
        )
        ensure_column(
            connection,
            'users',
            'avatar',
            'ALTER TABLE users ADD COLUMN avatar VARCHAR(10) NULL DEFAULT "?"',
            'ALTER TABLE users ADD COLUMN avatar TEXT DEFAULT "?"',
        )
        ensure_column(
            connection,
            'room_participants',
            'socket_id',
            'ALTER TABLE room_participants ADD COLUMN socket_id VARCHAR(120) NULL',
            'ALTER TABLE room_participants ADD COLUMN socket_id TEXT',
        )
        ensure_column(
            connection,
            'room_participants',
            'camera_on',
            'ALTER TABLE room_participants ADD COLUMN camera_on TINYINT NOT NULL DEFAULT 1',
            'ALTER TABLE room_participants ADD COLUMN camera_on INTEGER NOT NULL DEFAULT 1',
        )
        ensure_column(
            connection,
            'room_participants',
            'mic_on',
            'ALTER TABLE room_participants ADD COLUMN mic_on TINYINT NOT NULL DEFAULT 1',
            'ALTER TABLE room_participants ADD COLUMN mic_on INTEGER NOT NULL DEFAULT 1',
        )
        ensure_column(
            connection,
            'room_participants',
            'latest_transcript',
            'ALTER TABLE room_participants ADD COLUMN latest_transcript LONGTEXT NULL',
            'ALTER TABLE room_participants ADD COLUMN latest_transcript TEXT',
        )
        ensure_column(
            connection,
            'performance_logs',
            'speech_model',
            'ALTER TABLE performance_logs ADD COLUMN speech_model VARCHAR(120) NULL',
            'ALTER TABLE performance_logs ADD COLUMN speech_model TEXT',
        )
        ensure_column(
            connection,
            'performance_logs',
            'pose_model',
            'ALTER TABLE performance_logs ADD COLUMN pose_model VARCHAR(120) NULL',
            'ALTER TABLE performance_logs ADD COLUMN pose_model TEXT',
        )
        ensure_column(
            connection,
            'performance_logs',
            'raw_feedback_json',
            'ALTER TABLE performance_logs ADD COLUMN raw_feedback_json LONGTEXT NULL',
            'ALTER TABLE performance_logs ADD COLUMN raw_feedback_json TEXT',
        )
        connection.commit()
    finally:
        connection.close()


def get_user_password_columns() -> set[str]:
    connection = db_connect()
    try:
        return get_table_columns(connection, 'users')
    finally:
        connection.close()


def get_user_lookup_sql() -> str:
    columns = get_user_password_columns()
    if 'password_hash' in columns:
        return 'SELECT id, name, email, password, password_hash FROM users WHERE email = %s'
    return 'SELECT id, name, email, password FROM users WHERE email = %s'


def get_stored_password(user: Dict[str, Any]) -> str:
    return (user.get('password') or user.get('password_hash') or '').strip()


def create_user(name: str, email: str, password_hash: str) -> None:
    columns = get_user_password_columns()
    if 'password_hash' in columns:
        execute(
            'INSERT INTO users (name, email, password, password_hash) VALUES (%s, %s, %s, %s)',
            (name, email, password_hash, password_hash),
        )
        return
    execute('INSERT INTO users (name, email, password) VALUES (%s, %s, %s)', (name, email, password_hash))


def update_user_password(user_id: Any, password_hash: str) -> None:
    columns = get_user_password_columns()
    if 'password_hash' in columns:
        execute('UPDATE users SET password = %s, password_hash = %s WHERE id = %s', (password_hash, password_hash, user_id))
        return
    execute('UPDATE users SET password = %s WHERE id = %s', (password_hash, user_id))


def is_valid_email(email: str) -> bool:
    return bool(EMAIL_RE.match((email or '').strip()))


def create_jwt_token(user: Dict[str, Any]) -> Optional[str]:
    if jwt is None:
        return None
    payload = {
        'sub': str(user['id']),
        'email': user['email'],
        'name': user['name'],
        'exp': datetime.utcnow() + timedelta(hours=JWT_EXPIRES_HOURS),
        'iat': datetime.utcnow(),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def verify_password(stored_password: str, candidate_password: str) -> bool:
    stored_password = stored_password or ''
    if stored_password.startswith('pbkdf2:') or stored_password.startswith('scrypt:'):
        return check_password_hash(stored_password, candidate_password)
    return stored_password == candidate_password


def generate_room_id(length: int = 6) -> str:
    alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    return ''.join(random.choice(alphabet) for _ in range(length))


def serialize_user(user: Dict[str, Any]) -> Dict[str, Any]:
    return {
        'id': user['id'],
        'name': user['name'],
        'email': user['email'],
    }


def serialize_room(room_id: str) -> Optional[Dict[str, Any]]:
    room = query_one('SELECT room_id, topic, duration, host_name, status, created_at FROM rooms WHERE room_id = %s', (room_id.upper(),))
    if not room:
        return None
    participants = query_all(
        'SELECT participant_name, is_host, joined_at, socket_id, camera_on, mic_on FROM room_participants WHERE room_id = %s ORDER BY joined_at ASC',
        (room_id.upper(),),
    )
    return {
        'roomId': room['room_id'],
        'topic': room['topic'],
        'duration': room['duration'],
        'hostName': room['host_name'],
        'status': room['status'],
        'createdAt': room.get('created_at'),
        'participants': [
            {
                'roomId': room['room_id'],
                'name': item['participant_name'],
                'isHost': bool(item.get('is_host')),
                'joinedAt': item.get('joined_at'),
                'socketId': item.get('socket_id'),
                'cameraOn': bool(item.get('camera_on', 1)),
                'micOn': bool(item.get('mic_on', 1)),
            }
            for item in participants
        ],
    }


def decode_base64_image(data_url: str):
    if not data_url or ',' not in data_url or cv2 is None or np is None:
        return None
    try:
        raw = base64.b64decode(data_url.split(',', 1)[1])
        arr = np.frombuffer(raw, dtype=np.uint8)
        image = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        return image
    except Exception:
        return None


def get_pose_model():
    global POSE, POSE_LOAD_ATTEMPTED
    if POSE is not None or POSE_LOAD_ATTEMPTED:
        return POSE
    POSE_LOAD_ATTEMPTED = True
    try:
        mp = importlib.import_module('mediapipe')  # type: ignore
        POSE = mp.solutions.pose.Pose(
            static_image_mode=True,
            model_complexity=1,
            enable_segmentation=False,
            min_detection_confidence=0.5,
        )
    except Exception:
        POSE = None
    return POSE


def get_yolo_model():
    global YOLO_MODEL, YOLO_LOAD_ATTEMPTED
    if YOLO_MODEL is not None or YOLO_LOAD_ATTEMPTED:
        return YOLO_MODEL
    YOLO_LOAD_ATTEMPTED = True
    try:
        yolo_cls = importlib.import_module('ultralytics').YOLO  # type: ignore
        YOLO_MODEL = yolo_cls(YOLO_POSE_WEIGHTS)
    except Exception:
        YOLO_MODEL = None
    return YOLO_MODEL


def clamp(value: float, min_value: float = 0.0, max_value: float = 100.0) -> int:
    return int(max(min_value, min(max_value, round(value))))


def average_metric(items: List[Dict[str, Any]], key: str) -> float:
    values = [float(item.get('signals', {}).get(key, 0.0)) for item in items if item.get('signals', {}).get(key) is not None]
    return sum(values) / len(values) if values else 0.0


def metric_spread(items: List[Dict[str, Any]], key: str) -> float:
    values = [float(item.get('signals', {}).get(key, 0.0)) for item in items if item.get('signals', {}).get(key) is not None]
    return max(values) - min(values) if len(values) >= 2 else 0.0


def longest_streak(flags: List[bool]) -> int:
    best = 0
    current = 0
    for flag in flags:
        if flag:
            current += 1
            best = max(best, current)
        else:
            current = 0
    return best


def analyze_snapshot(snapshot: str) -> Dict[str, Any]:
    image = decode_base64_image(snapshot)
    if image is None:
        return {
            'score': 50,
            'behaviors': ['Snapshot could not be analyzed'],
            'signals': {},
            'model': 'fallback',
            'alerts': ['analysis_unavailable'],
            'confidence': 0.2,
            'warning': True,
            'triggerReason': 'Snapshot could not be decoded clearly',
        }

    signals: Dict[str, float] = {}
    behaviors: List[str] = []
    alerts: List[str] = []
    score = 72.0
    model_used = 'fallback'
    confidence = 0.35
    yolo_model = get_yolo_model()
    pose_model = get_pose_model()

    if yolo_model is not None:
        try:
            yolo_result = yolo_model.predict(source=image, verbose=False, conf=0.25)
            if yolo_result:
                first_result = yolo_result[0]
                keypoints = getattr(first_result, 'keypoints', None)
                detected_people = 0
                if keypoints is not None and getattr(keypoints, 'xy', None) is not None:
                    kp = keypoints.xy
                    detected_people = int(len(kp))
                signals['detected_people'] = detected_people
                if detected_people > 1:
                    alerts.append('multiple_people')
                    behaviors.append('Multiple people appear in the frame')
                if keypoints is not None:
                    confidence = max(confidence, 0.78)
            if yolo_result and getattr(yolo_result[0], 'keypoints', None) is not None:
                model_used = 'yolov8-pose'
                kp = yolo_result[0].keypoints.xy
                if kp is not None and len(kp) > 0:
                    first = kp[0].tolist()
                    if len(first) >= 7:
                        nose = first[0]
                        left_shoulder = first[5]
                        right_shoulder = first[6]
                        shoulder_tilt = abs(left_shoulder[1] - right_shoulder[1]) / max(image.shape[0], 1)
                        head_center_offset = abs(nose[0] - ((left_shoulder[0] + right_shoulder[0]) / 2)) / max(image.shape[1], 1)
                        signals['shoulder_tilt'] = shoulder_tilt
                        signals['head_center_offset'] = head_center_offset
                        if shoulder_tilt > 0.08:
                            alerts.append('shoulder_tilt')
                        if head_center_offset > 0.13:
                            alerts.append('looking_away')
        except Exception:
            pass

    if model_used == 'fallback' and pose_model is not None and cv2 is not None:
        try:
            rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
            result = pose_model.process(rgb)
            if result.pose_landmarks:
                model_used = 'mediapipe-pose'
                confidence = max(confidence, 0.7)
                lm = result.pose_landmarks.landmark
                left_shoulder = lm[11]
                right_shoulder = lm[12]
                nose = lm[0]
                left_wrist = lm[15]
                right_wrist = lm[16]
                shoulder_tilt = abs(left_shoulder.y - right_shoulder.y)
                head_center_offset = abs(nose.x - ((left_shoulder.x + right_shoulder.x) / 2))
                hand_face_left = math.dist((left_wrist.x, left_wrist.y), (nose.x, nose.y))
                hand_face_right = math.dist((right_wrist.x, right_wrist.y), (nose.x, nose.y))
                signals = {
                    'shoulder_tilt': shoulder_tilt,
                    'head_center_offset': head_center_offset,
                    'hand_face_min': min(hand_face_left, hand_face_right),
                    'detected_people': signals.get('detected_people', 1),
                }
                if min(hand_face_left, hand_face_right) < 0.12:
                    alerts.append('hands_near_face')
                if shoulder_tilt > 0.06:
                    alerts.append('shoulder_tilt')
                if head_center_offset > 0.12:
                    alerts.append('looking_away')
            else:
                alerts.append('no_face')
                confidence = max(confidence, 0.65)
        except Exception:
            pass

    if model_used == 'fallback' and not alerts:
        alerts.append('low_visibility')
        confidence = min(confidence, 0.4)

    if 'no_face' in alerts:
        score -= 18
        behaviors.append('Face was not detected clearly in this frame')
    if 'multiple_people' in alerts:
        score -= 22
    if 'looking_away' in alerts:
        score -= 12
        behaviors.append('Face direction suggests the speaker may be looking away')
    if 'shoulder_tilt' in alerts:
        score -= 10
        behaviors.append('Posture looks tilted in this frame')
    if 'hands_near_face' in alerts:
        score -= 10
        behaviors.append('Hands are very close to the face in this frame')
    if 'low_visibility' in alerts:
        score -= 6
        behaviors.append('Lighting or framing is too weak for a reliable posture check')
    if not alerts:
        score += 8
        behaviors.append('Posture looks stable in this sampled frame')

    warning = any(alert in {'no_face', 'looking_away', 'hands_near_face', 'shoulder_tilt', 'multiple_people'} for alert in alerts)
    trigger_reason = behaviors[0] if behaviors else 'No issue detected'

    return {
        'score': clamp(score),
        'behaviors': list(dict.fromkeys(behaviors)),
        'signals': signals,
        'model': model_used,
        'alerts': list(dict.fromkeys(alerts)),
        'confidence': round(confidence, 2),
        'warning': warning,
        'triggerReason': trigger_reason,
    }


def aggregate_snapshot_analysis(snapshot_scores: List[Dict[str, Any]]) -> Dict[str, Any]:
    if not snapshot_scores:
        return {
            'score': 55,
            'findings': ['Not enough snapshots were captured for reliable body-language analysis.'],
            'unwantedBehaviors': [],
            'reviewItems': [],
            'confidence': 'low',
            'models': ['fallback'],
        }

    issue_labels = {
        'no_face': 'Face was missing repeatedly',
        'looking_away': 'Looking away from the camera happened frequently',
        'multiple_people': 'Multiple people appeared in frame repeatedly',
        'hands_near_face': 'Hands stayed near the face in several captures',
        'shoulder_tilt': 'Posture looked tilted across multiple captures',
        'low_visibility': 'Lighting or framing reduced analysis quality',
    }
    issue_weights = {
        'no_face': 18,
        'looking_away': 14,
        'multiple_people': 24,
        'hands_near_face': 8,
        'shoulder_tilt': 8,
        'low_visibility': 5,
    }

    flag_map: Dict[str, List[bool]] = {key: [] for key in issue_labels}
    review_items: List[Dict[str, Any]] = []
    models = list(dict.fromkeys(item.get('model', 'fallback') for item in snapshot_scores))

    for index, item in enumerate(snapshot_scores, start=1):
        alerts = set(item.get('alerts', []))
        for key in flag_map:
            flag_map[key].append(key in alerts)
        if item.get('warning'):
            review_items.append(
                {
                    'frame': index,
                    'reason': item.get('triggerReason', 'Potential issue detected'),
                    'confidence': item.get('confidence', 0),
                }
            )

    avg_confidence = sum(float(item.get('confidence', 0.0)) for item in snapshot_scores) / len(snapshot_scores)
    avg_frame_score = sum(float(item.get('score', 0.0)) for item in snapshot_scores) / len(snapshot_scores)
    avg_shoulder_tilt = average_metric(snapshot_scores, 'shoulder_tilt')
    avg_head_offset = average_metric(snapshot_scores, 'head_center_offset')
    avg_hand_face = average_metric(snapshot_scores, 'hand_face_min')
    shoulder_spread = metric_spread(snapshot_scores, 'shoulder_tilt')
    head_spread = metric_spread(snapshot_scores, 'head_center_offset')
    hand_spread = metric_spread(snapshot_scores, 'hand_face_min')

    score = 0.55 * avg_frame_score + 0.45 * 84.0
    score += max(0.0, 8.0 - avg_shoulder_tilt * 120.0)
    score += max(0.0, 8.0 - avg_head_offset * 90.0)
    if avg_hand_face and avg_hand_face > 0.16:
        score += 4.0

    findings: List[str] = []
    unwanted_behaviors: List[str] = []

    for key, flags in flag_map.items():
        true_count = sum(1 for flag in flags if flag)
        streak = longest_streak(flags)
        ratio = true_count / len(flags)
        repeated_issue = streak >= 2 or ratio >= 0.5
        light_issue = true_count > 0 and not repeated_issue
        if repeated_issue:
            score -= issue_weights[key]
            findings.append(issue_labels[key])
            if key in {'no_face', 'looking_away', 'multiple_people'}:
                unwanted_behaviors.append(issue_labels[key])
        elif light_issue:
            score -= issue_weights[key] * 0.35
            findings.append(f'Minor note: {issue_labels[key].lower()}')

    # Add bounded score variation driven by actual pose signals so repeated
    # sessions do not feel unnaturally fixed while still staying data-based.
    signal_seed_parts = []
    for item in snapshot_scores:
        rounded_signals = {
            name: round(float(value), 3)
            for name, value in (item.get('signals') or {}).items()
            if value is not None
        }
        signal_seed_parts.append(
            {
                'score': int(item.get('score', 0)),
                'alerts': sorted(item.get('alerts', [])),
                'signals': rounded_signals,
            }
        )
    seeded_rng = random.Random(json.dumps(signal_seed_parts, sort_keys=True))
    movement_variability = max(shoulder_spread * 120.0, head_spread * 100.0, hand_spread * 45.0)
    jitter_window = 1.5 + min(4.5, movement_variability)
    confidence_scale = 0.7 + (1.0 - min(avg_confidence, 1.0)) * 0.6
    jitter = seeded_rng.uniform(-jitter_window, jitter_window) * confidence_scale
    if avg_frame_score >= 78:
        jitter = max(jitter, -1.5)
    elif avg_frame_score <= 58:
        jitter = min(jitter, 1.5)
    score += jitter

    if not findings:
        findings.append('Body posture looked stable across the sampled frames.')

    if avg_confidence >= 0.72:
        confidence_label = 'high'
    elif avg_confidence >= 0.5:
        confidence_label = 'medium'
    else:
        confidence_label = 'low'

    return {
        'score': clamp(score),
        'findings': findings[:6],
        'unwantedBehaviors': unwanted_behaviors[:4],
        'reviewItems': review_items[:6],
        'confidence': confidence_label,
        'models': models,
        'debug': {
            'avgFrameScore': round(avg_frame_score, 2),
            'avgConfidence': round(avg_confidence, 2),
            'movementVariability': round(movement_variability, 3),
            'jitterApplied': round(jitter, 2),
        },
    }


def safe_div(a: float, b: float) -> float:
    return a / b if b else 0.0


def get_transcript_metrics(transcript: str, duration_minutes: float) -> Dict[str, Any]:
    text = (transcript or '').strip()
    lowered = text.lower()
    words = re.findall(r"\b[\w']+\b", lowered)
    sentences = [s.strip() for s in re.split(r'[.!?]+', text) if s.strip()]
    filler_words = ['um', 'uh', 'like', 'you know', 'actually', 'basically', 'so', 'hmm']
    filler_count = 0
    for filler in filler_words:
        if ' ' in filler:
            filler_count += lowered.count(filler)
        else:
            filler_count += len(re.findall(rf'\b{re.escape(filler)}\b', lowered))

    total_words = len(words)
    sentence_count = len(sentences)
    wpm = safe_div(total_words, max(duration_minutes, 0.1))
    unique_ratio = safe_div(len(set(words)), max(total_words, 1))

    return {
        'wordCount': total_words,
        'sentenceCount': sentence_count,
        'fillerCount': filler_count,
        'wpm': round(wpm, 1),
        'uniqueWordRatio': round(unique_ratio, 2),
    }


def get_room_participant_count(room_id: str) -> int:
    row = query_one('SELECT COUNT(*) AS count FROM room_participants WHERE room_id = %s', (room_id.upper(),))
    return int((row or {}).get('count') or 0)


def maybe_activate_room(room_id: str) -> Optional[Dict[str, Any]]:
    room = serialize_room(room_id)
    if not room:
        return None
    participant_count = len(room.get('participants') or [])
    if participant_count >= 2 and room.get('status') == 'waiting':
        execute('UPDATE rooms SET status = %s WHERE room_id = %s', ('live', room_id.upper()))
        room = serialize_room(room_id)
    return room


def build_filler_word_stats(transcript: str) -> List[Dict[str, Any]]:
    lowered = (transcript or '').lower()
    filler_words = ['um', 'uh', 'like', 'you know', 'actually', 'basically', 'so', 'hmm']
    stats: List[Dict[str, Any]] = []
    for filler in filler_words:
        if ' ' in filler:
            count = lowered.count(filler)
        else:
            count = len(re.findall(rf'\b{re.escape(filler)}\b', lowered))
        if count > 0:
            stats.append({'word': filler, 'count': count})
    stats.sort(key=lambda item: item['count'], reverse=True)
    return stats[:5]


def get_safe_response_text(response) -> str:
    try:
        return response.text
    except ValueError:
        return ""
    except Exception:
        return ""

def get_gemini_model():
    if GEMINI_RUNTIME_DISABLED_REASON or not GEMINI_API_KEY or genai is None:
        return None
    try:
        return genai.GenerativeModel(GEMINI_MODEL)
    except Exception:
        return None

def require_gemini_model():
    model = get_gemini_model()
    if model is None:
        raise RuntimeError('Gemini AI is not configured. Add GEMINI_API_KEY to your .env file and restart the backend.')
    return model


def generate_content_with_timeout(model, prompt_or_parts, timeout_seconds: Optional[float] = None):
    timeout = timeout_seconds if timeout_seconds is not None else GEMINI_TIMEOUT_SECONDS
    future = GEMINI_EXECUTOR.submit(model.generate_content, prompt_or_parts)
    try:
        return future.result(timeout=timeout)
    except FuturesTimeoutError as exc:
        future.cancel()
        raise RuntimeError(f'Gemini request timed out after {timeout:.0f} seconds.') from exc


def get_whisper_model():
    global WHISPER_MODEL_INSTANCE
    if whisper is None:
        return None
    if WHISPER_MODEL_INSTANCE is not None:
        return WHISPER_MODEL_INSTANCE
    with WHISPER_MODEL_LOCK:
        if WHISPER_MODEL_INSTANCE is None:
            WHISPER_MODEL_INSTANCE = whisper.load_model(WHISPER_MODEL)
    return WHISPER_MODEL_INSTANCE


def transcribe_with_whisper_bytes(audio_data: bytes, mime_type: str) -> str:
    model = get_whisper_model()
    if model is None:
        raise RuntimeError('Whisper is not installed. Install openai-whisper and FFmpeg.')

    if 'wav' in mime_type:
        suffix = '.wav'
    elif 'mp4' in mime_type or 'm4a' in mime_type:
        suffix = '.mp4'
    elif 'ogg' in mime_type:
        suffix = '.ogg'
    else:
        suffix = '.webm'

    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
            f.write(audio_data)
            tmp_path = f.name
        result = model.transcribe(tmp_path, task='transcribe', fp16=False)
        text = (result.get('text') or '').strip()
        return text
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except Exception:
                pass

def extract_json_object(text: str):
    import re, json
    cleaned = (text or '').strip()
    if not cleaned:
        raise RuntimeError('Gemini returned an empty response.')
    match = re.search(r'\{.*\}', cleaned, re.DOTALL)
    if not match:
        raise RuntimeError(f'Gemini response did not contain valid JSON. Received: {cleaned[:100]}')
    try:
        return json.loads(match.group(0))
    except json.JSONDecodeError as exc:
        raise RuntimeError(f'Gemini returned invalid JSON: {exc}') from exc


def classify_gemini_error(error: Exception) -> Dict[str, str]:
    message = str(error or '').strip()
    lowered = message.lower()
    if 'quota exceeded' in lowered or '429' in lowered or 'rate limit' in lowered:
        return {
            'code': 'quota_exceeded',
            'notice': 'Gemini free-tier quota was reached, so this report uses local fallback analysis for now.',
        }
    if 'api key' in lowered or 'not configured' in lowered:
        return {
            'code': 'not_configured',
            'notice': 'Gemini is not configured, so this report uses local fallback analysis.',
        }
    return {
        'code': 'unavailable',
        'notice': 'Gemini was temporarily unavailable, so this report uses local fallback analysis.',
    }


def is_invalid_gemini_key_error(error: Exception) -> bool:
    message = str(error or '').lower()
    return (
        'api key not valid' in message
        or 'api_key_invalid' in message
        or 'invalid api key' in message
        or 'invalid authentication credentials' in message
    )


def disable_gemini_runtime(reason: str) -> None:
    global GEMINI_RUNTIME_DISABLED_REASON
    if not GEMINI_RUNTIME_DISABLED_REASON:
        GEMINI_RUNTIME_DISABLED_REASON = reason


def build_local_mentor_reply(message: str, context: Optional[Dict[str, Any]] = None) -> str:
    user_message = (message or '').strip()
    if not user_message:
        return 'Ask me anything about group discussions and interviews.'

    lowered = user_message.lower()
    context = context or {}
    title = str(context.get('title') or '').strip()
    transcript = str(context.get('transcript') or '').strip()
    feedback = context.get('feedback') if isinstance(context.get('feedback'), dict) else {}

    if transcript:
        transcript_metrics = get_transcript_metrics(transcript, 2)
        filler_stats = build_filler_word_stats(transcript)
        quick_points: List[str] = []
        if transcript_metrics['wpm'] and transcript_metrics['wpm'] < 90:
            quick_points.append('Speak a little faster so your ideas land with more energy.')
        elif transcript_metrics['wpm'] > 160:
            quick_points.append('Slow down slightly so each point is easier to follow.')
        if filler_stats:
            quick_points.append(f"Reduce filler words like '{filler_stats[0]['word']}' by pausing briefly before the next sentence.")
        if transcript_metrics['sentenceCount'] < 4:
            quick_points.append('Add one example and one conclusion to make your answer feel complete.')
        if quick_points:
            prefix = f"For '{title}', " if title else ''
            return prefix + 'here are the top improvements: ' + ' '.join(quick_points[:3])

    if feedback:
        strengths = feedback.get('strengths') or []
        improvements = feedback.get('placesToImprove') or []
        if strengths or improvements:
            parts: List[str] = []
            if strengths:
                parts.append(f"One strength to keep: {strengths[0]}.")
            if improvements:
                parts.append(f"One fix to focus on next: {improvements[0]}.")
            return ' '.join(parts)

    normalized = re.sub(r'[^a-z0-9\s]', ' ', lowered)
    words = set(part for part in normalized.split() if part)

    if user_message.strip() in {'hi', 'hello', 'hey', 'hii', 'helo'} or normalized.strip() in {'hi', 'hello', 'hey', 'hii', 'helo'}:
        return 'Hi! I can help with GD openings, speaking confidence, grammar, body language, sample points, rebuttals, and conclusions. Ask me any one question.'
    if 'tell me about yourself' in lowered or 'self introduction' in lowered or 'introduce yourself' in lowered:
        return 'Use this format: name and background, one strength, one achievement, and why you fit the role or discussion. Keep it under 45 seconds and sound natural.'
    if any(word in lowered for word in ('introduce', 'introduction', 'start', 'opening')):
        return 'Start with a clear opinion, give one reason, add a simple example, and close with a short conclusion.'
    if 'conclusion' in lowered or 'end my gd' in lowered or 'how to end' in lowered or 'how to conclude' in lowered:
        return 'End by summarizing your position in one line, mention the key reason, and close with a balanced final thought. Do not introduce a new point in the conclusion.'
    if 'sample answer' in lowered or 'example answer' in lowered:
        return 'A simple GD answer should sound like this: state your view, support it with one strong reason, add one real example, and finish with a practical conclusion.'
    if 'agree' in lowered and 'disagree' in lowered:
        return 'First acknowledge the other point respectfully, then say why you partly agree or disagree, and support your view with one clear reason. This sounds mature in GD.'
    if 'disagree' in lowered or 'counter' in lowered or 'rebuttal' in lowered:
        return 'Use polite rebuttals such as: "I see your point, but I would like to add...", "I have a slightly different view...", or "Another way to look at this is...".'
    if any(word in lowered for word in ('confidence', 'nervous', 'fear', 'hesitate')):
        return 'Keep your first sentence memorized, speak in short chunks, and pause instead of filling silence with "um". Confidence improves when your opening is predictable.'
    if 'eye contact' in lowered or ('eye' in words and 'contact' in words):
        return 'Maintain eye contact for a few seconds with one person, then shift naturally to another. In GD, this makes you look calm, inclusive, and confident.'
    if 'body language' in lowered or 'posture' in lowered or 'gesture' in lowered:
        return 'Sit upright, keep your shoulders relaxed, use small hand gestures, and avoid fidgeting. Good body language should support your point, not distract from it.'
    if 'leader' in lowered or 'leadership' in lowered or 'lead the discussion' in lowered:
        return 'To show leadership, open the discussion clearly, invite quieter members in, keep the conversation on topic, and summarize common ground when the group gets stuck.'
    if 'group discussion' in lowered and ('rule' in lowered or 'etiquette' in lowered or 'tips' in lowered):
        return 'Good GD etiquette means listening fully, not interrupting, disagreeing politely, keeping points short, and helping the discussion move forward instead of dominating it.'
    if any(word in lowered for word in ('grammar', 'mistake', 'english', 'fluency')):
        return 'Use shorter sentences, avoid repeating the same point, and finish one idea before starting the next. Simple English spoken clearly is better than complex English spoken nervously.'
    if 'vocabulary' in lowered or 'words to use' in lowered:
        return 'Use connectors like "firstly", "however", "for example", "in addition", and "therefore". They make your GD answer sound organized without making it too complex.'
    if 'filler' in lowered or 'um' in words or 'uh' in words:
        return 'To reduce filler words, pause silently before your next idea, speak in shorter sentences, and practice the first 10 seconds of your answer until it feels automatic.'
    if any(word in lowered for word in ('topic', 'gd topic', 'group discussion topic')):
        return 'Try this structure: define the topic, share your position, support it with one example, mention a counterpoint, and end with a balanced conclusion.'
    if 'current affairs' in lowered or 'news' in lowered:
        return 'For current-affairs GDs, begin with the issue, explain why it matters, give one recent example, discuss both sides, and end with a practical takeaway.'
    if 'practice' in lowered or 'daily plan' in lowered or 'how to prepare' in lowered:
        return 'Practice 15 minutes daily: 5 minutes reading aloud, 5 minutes speaking on one GD topic, and 5 minutes reviewing fillers, grammar, and clarity.'
    if 'interview' in lowered and ('hr' in lowered or 'question' in lowered):
        return 'For HR-style interview answers, use this pattern: direct answer, short example, what you learned, and why it makes you a better candidate.'
    if 'why should we hire you' in lowered:
        return 'Answer by linking your skills, attitude, and fit. Mention one strength, one example that proves it, and how you can add value immediately.'
    if 'strength' in lowered and 'weakness' in lowered:
        return 'For strengths and weaknesses, pick one real strength backed by an example, and one weakness that you are actively improving with a specific action.'
    if 'motivate' in lowered or 'motivation' in lowered:
        return 'Motivation matters, but interviewers and GD evaluators trust discipline more. Build confidence by practicing short answers consistently instead of waiting to feel ready.'
    if 'resume' in lowered or 'cv' in lowered:
        return 'Know every line of your resume well. Be ready to explain your projects, your exact role, the tools you used, and one challenge you solved.'
    if 'thank you' in lowered:
        return 'You are welcome. If you want, ask me a more specific question like opening lines, rebuttal phrases, grammar mistakes, or a sample GD answer.'
    return 'Share one clear point, support it with an example, and end with a conclusion. If you want, ask me for help with openings, confidence, grammar, or GD structure.'


def split_transcript_sentences(transcript: str) -> List[str]:
    return [part.strip() for part in re.split(r'[.!?]+', transcript or '') if part.strip()]


def build_language_evidence(transcript: str, metrics: Dict[str, Any]) -> Dict[str, Any]:
    text = (transcript or '').strip()
    lowered = text.lower()
    sentences = split_transcript_sentences(text)
    words = re.findall(r"\b[a-zA-Z']+\b", lowered)
    word_counter = Counter(word for word in words if len(word) > 2)

    repeated_words = [
        word for word, count in word_counter.most_common(6)
        if count >= 4 and word not in {'that', 'this', 'with', 'have', 'because', 'should', 'would', 'their', 'there'}
    ]
    connectors = re.findall(r'\b(because|therefore|however|moreover|for example|for instance|firstly|secondly|finally)\b', lowered)
    hedges = re.findall(r'\b(i think|maybe|perhaps|kind of|sort of)\b', lowered)
    short_sentences = [sentence for sentence in sentences if len(re.findall(r"\b[\w']+\b", sentence)) <= 4]
    long_sentences = [sentence for sentence in sentences if len(re.findall(r"\b[\w']+\b", sentence)) >= 24]

    return {
        'sentences': sentences,
        'repeatedWords': repeated_words,
        'connectorCount': len(connectors),
        'hedgeCount': len(hedges),
        'shortSentenceCount': len(short_sentences),
        'longSentenceCount': len(long_sentences),
        'hasExampleLanguage': bool(re.search(r'\b(for example|for instance|such as)\b', lowered)),
        'hasOpinionLanguage': bool(re.search(r"\b(i think|i believe|in my opinion|i feel)\b", lowered)),
        'openingQuality': 'strong' if metrics['sentenceCount'] >= 3 and metrics['wordCount'] >= 60 else 'limited',
    }


def build_topic_keywords(topic: str) -> List[str]:
    topic_words = re.findall(r"\b[a-zA-Z]{4,}\b", (topic or '').lower())
    stop_words = {
        'should', 'would', 'there', 'their', 'which', 'while', 'where', 'about', 'discussion',
        'group', 'topic', 'being', 'because', 'could', 'these', 'those', 'than',
    }
    keywords: List[str] = []
    for word in topic_words:
        if word in stop_words or word in keywords:
            continue
        keywords.append(word)
    return keywords[:8]


def analyze_transcript_sentiment(transcript: str) -> Dict[str, Any]:
    lowered = (transcript or '').lower()
    positive_words = {
        'good', 'great', 'helpful', 'benefit', 'beneficial', 'positive', 'effective', 'efficient',
        'opportunity', 'growth', 'support', 'improve', 'strong', 'success', 'valuable',
    }
    negative_words = {
        'bad', 'harm', 'harmful', 'negative', 'problem', 'issue', 'risk', 'weak',
        'failure', 'loss', 'stress', 'concern', 'danger', 'difficult', 'worse',
    }
    positive_hits = sum(len(re.findall(rf"\b{re.escape(word)}\b", lowered)) for word in positive_words)
    negative_hits = sum(len(re.findall(rf"\b{re.escape(word)}\b", lowered)) for word in negative_words)
    total_hits = positive_hits + negative_hits

    if total_hits == 0:
        label = 'neutral'
        score = 72
    elif positive_hits >= negative_hits * 1.4:
        label = 'positive'
        score = clamp(74 + min(positive_hits * 4, 18))
    elif negative_hits >= positive_hits * 1.4:
        label = 'negative'
        score = clamp(56 - min((negative_hits - positive_hits) * 3, 15))
    else:
        label = 'neutral'
        score = clamp(68 + min(total_hits * 2, 10))

    return {
        'label': label,
        'score': score,
        'positiveHits': positive_hits,
        'negativeHits': negative_hits,
    }


def build_feedback_insights(
    topic: str,
    transcript: str,
    duration_minutes: float,
    transcript_result: Dict[str, Any],
    performance_scores: Dict[str, Any],
) -> Dict[str, Any]:
    if not (transcript or '').strip():
        return {
            'clarityScore': 0,
            'confidenceScore': 0,
            'grammarScore': 0,
            'contentScore': 0,
            'pauseEstimate': 0,
            'repetitionWords': [],
            'fillerWordStats': [],
            'quickSummary': 'No speaking data was captured, so the report cannot judge your speaking quality yet.',
            'actionItems': ['Start speaking and share at least one clear point to receive detailed feedback.'],
            'parameterScores': [
                {'label': 'Clarity', 'score': 0, 'note': 'No transcript found.'},
                {'label': 'Confidence', 'score': 0, 'note': 'No speaking signal found.'},
                {'label': 'Grammar', 'score': 0, 'note': 'No transcript found.'},
                {'label': 'Content', 'score': 0, 'note': 'No topic response found.'},
            ],
        }

    metrics = transcript_result.get('metrics') or get_transcript_metrics(transcript, duration_minutes)
    language = build_language_evidence(transcript, metrics)
    grammar_matches = transcript_result.get('grammar_matches') or []
    topic_keywords = build_topic_keywords(topic)
    lowered = (transcript or '').lower()
    keyword_hits = sum(1 for word in topic_keywords if re.search(rf"\b{re.escape(word)}\b", lowered))
    topic_relevance = clamp(safe_div(keyword_hits, max(len(topic_keywords), 1)) * 100)

    clarity_score = 62
    if 95 <= metrics['wpm'] <= 155:
        clarity_score += 12
    elif metrics['wpm'] > 170:
        clarity_score -= 8
    elif metrics['wpm'] and metrics['wpm'] < 70:
        clarity_score -= 6
    clarity_score -= min(metrics['fillerCount'] * 2, 16)
    clarity_score -= min(language['shortSentenceCount'] * 2, 8)
    clarity_score -= min(language['longSentenceCount'] * 2, 8)
    clarity_score -= min(len(grammar_matches) * 3, 12)
    clarity_score = clamp(clarity_score)

    confidence_score = clamp(performance_scores.get('breakdown', {}).get('confidence', 0))
    grammar_score = clamp(performance_scores.get('voiceGrammarScore', transcript_result.get('speechScore', 0)))

    content_score = 55
    content_score += round(topic_relevance * 0.22)
    content_score += 8 if language['connectorCount'] >= 2 else 0
    content_score += 6 if language['hasExampleLanguage'] else 0
    content_score += 5 if metrics['wordCount'] >= 80 else -8
    content_score += 4 if metrics['uniqueWordRatio'] >= 0.55 else -4
    content_score -= min(len(language['repeatedWords']) * 3, 9)
    content_score = clamp(content_score)

    pause_estimate = max(
        metrics['sentenceCount'] - 1,
        round(metrics['fillerCount'] * 0.8) + language['shortSentenceCount']
    )
    filler_stats = build_filler_word_stats(transcript)

    strengths = transcript_result.get('strengths') or []
    improvements = transcript_result.get('improvements') or []
    quick_summary_parts = [
        f'Clarity is {clarity_score}%, confidence is {confidence_score}%, and content quality is {content_score}%.',
        strengths[0] if strengths else 'You completed the session and produced enough data for analysis.',
    ]
    if improvements:
        quick_summary_parts.append(f'Main focus: {improvements[0]}')

    parameter_scores = [
        {'label': 'Clarity', 'score': clarity_score, 'note': 'Measures pace, filler control, and sentence smoothness.'},
        {'label': 'Confidence', 'score': confidence_score, 'note': 'Estimates steadiness from pace, fillers, and language certainty.'},
        {'label': 'Grammar', 'score': grammar_score, 'note': 'Reflects grammar quality, structure, and spoken fluency.'},
        {'label': 'Content', 'score': content_score, 'note': 'Checks relevance, examples, vocabulary variety, and structure.'},
    ]

    action_items = []
    if metrics['fillerCount'] >= 3:
        action_items.append('Reduce filler words by pausing briefly before each new point.')
    if metrics['wpm'] > 165:
        action_items.append('Slow down a little so your words sound clearer and more controlled.')
    elif metrics['wpm'] and metrics['wpm'] < 80:
        action_items.append('Speak with a steadier pace and complete each sentence fully.')
    if language['repeatedWords']:
        action_items.append(f'Avoid repeating words like "{language["repeatedWords"][0]}" too often.')
    if topic_relevance < 35:
        action_items.append('Stay closer to the topic and add one direct reason or example.')
    if not action_items:
        action_items = improvements[:3] or ['Keep practicing with opinion, reason, and example structure.']

    return {
        'clarityScore': clarity_score,
        'confidenceScore': confidence_score,
        'grammarScore': grammar_score,
        'contentScore': content_score,
        'pauseEstimate': int(pause_estimate),
        'repetitionWords': language['repeatedWords'][:4],
        'fillerWordStats': filler_stats,
        'quickSummary': ' '.join(part for part in quick_summary_parts if part),
        'actionItems': action_items[:4],
        'parameterScores': parameter_scores,
    }


def build_group_feedback_summary(participant_reports: List[Dict[str, Any]]) -> Dict[str, Any]:
    if not participant_reports:
        return {
            'participantCount': 0,
            'averagePerformanceScore': 0,
            'averageParticipationPercent': 0,
            'topPerformer': None,
            'leastActiveParticipant': None,
            'ranking': [],
            'comparisonSummary': 'No participant data was available for this meeting.',
        }

    total_words = sum(int((item.get('metrics') or {}).get('wordCount', 0)) for item in participant_reports)
    enriched_reports: List[Dict[str, Any]] = []
    for item in participant_reports:
        metrics = item.get('metrics') or {}
        word_count = int(metrics.get('wordCount', 0))
        participation_percent = round((word_count / max(total_words, 1)) * 100, 1) if total_words else 0.0
        speaking_time_seconds = int(round((word_count / 130.0) * 60)) if word_count else 0
        engagement_score = clamp(
            (float(item.get('overallScore', 0)) * 0.55) +
            (participation_percent * 0.25) +
            (min(int(metrics.get('sentenceCount', 0)), 8) * 2.5) +
            (min((item.get('scoreBreakdown') or {}).get('topicRelevance', 0), 100) * 0.05)
        )
        item['participationPercent'] = participation_percent
        item['speakingTimeSeconds'] = speaking_time_seconds
        item['engagementScore'] = engagement_score
        enriched_reports.append(item)

    ranking = sorted(
        [
            {
                'name': item['name'],
                'overallScore': int(item.get('overallScore', 0)),
                'participationPercent': float(item.get('participationPercent', 0)),
                'speakingTimeSeconds': int(item.get('speakingTimeSeconds', 0)),
                'engagementScore': int(item.get('engagementScore', 0)),
            }
            for item in enriched_reports
        ],
        key=lambda row: (row['overallScore'], row['participationPercent'], row['engagementScore']),
        reverse=True,
    )

    least_active = min(
        ranking,
        key=lambda row: (row['participationPercent'], row['speakingTimeSeconds'], row['overallScore']),
    )
    top_performer = ranking[0]
    average_performance = clamp(sum(item['overallScore'] for item in ranking) / len(ranking))
    average_participation = round(sum(item['participationPercent'] for item in ranking) / len(ranking), 1)

    comparison_summary = (
        f'{top_performer["name"]} led the discussion with {top_performer["overallScore"]}% overall performance, '
        f'while {least_active["name"]} was the least active at {least_active["participationPercent"]}% participation.'
    )

    return {
        'participantCount': len(ranking),
        'averagePerformanceScore': average_performance,
        'averageParticipationPercent': average_participation,
        'topPerformer': top_performer,
        'leastActiveParticipant': least_active,
        'ranking': ranking,
        'comparisonSummary': comparison_summary,
    }


def build_history_analytics(sessions: List[Dict[str, Any]]) -> Dict[str, Any]:
    if not sessions:
        return {
            'sessionCount': 0,
            'averageOverall': 0,
            'bestOverall': 0,
            'scoreTrend': 'stable',
            'trendSummary': 'Complete a few sessions to unlock progress trends.',
            'recommendedFocus': ['Finish at least one session to see personalized trend guidance.'],
        }

    ordered = list(reversed(sessions))
    average_overall = round(sum(float(item.get('overallScore', 0)) for item in sessions) / len(sessions), 1)
    best_overall = max(int(item.get('overallScore', 0)) for item in sessions)
    recent_window = ordered[-3:]
    older_window = ordered[-6:-3] if len(ordered) >= 6 else ordered[:-3]
    recent_avg = round(sum(float(item.get('overallScore', 0)) for item in recent_window) / max(len(recent_window), 1), 1)
    older_avg = round(sum(float(item.get('overallScore', 0)) for item in older_window) / max(len(older_window), 1), 1) if older_window else recent_avg
    delta = round(recent_avg - older_avg, 1)

    if delta >= 4:
        score_trend = 'improving'
        trend_summary = f'Your recent sessions improved by about {delta} points compared with earlier practice.'
    elif delta <= -4:
        score_trend = 'needs-work'
        trend_summary = f'Your recent sessions dropped by about {abs(delta)} points, so a focused reset would help.'
    else:
        score_trend = 'stable'
        trend_summary = 'Your scores are steady. Small improvements in clarity and structure can push them higher.'

    averages = {
        'clarity': round(sum(float(item.get('clarityScore', 0)) for item in sessions) / len(sessions), 1),
        'confidence': round(sum(float(item.get('confidenceScore', 0)) for item in sessions) / len(sessions), 1),
        'content': round(sum(float(item.get('contentScore', 0)) for item in sessions) / len(sessions), 1),
        'grammar': round(sum(float(item.get('voiceGrammarScore', 0)) for item in sessions) / len(sessions), 1),
    }
    weakest_area = min(averages.items(), key=lambda item: item[1])[0]
    focus_map = {
        'clarity': 'Work on smoother delivery by reducing fillers and breaking long sentences.',
        'confidence': 'Practice with a steadier pace and fewer hesitant phrases.',
        'content': 'Add one clear reason and one example for each point.',
        'grammar': 'Shorten awkward sentences and review common grammar slips.',
    }

    return {
        'sessionCount': len(sessions),
        'averageOverall': average_overall,
        'bestOverall': best_overall,
        'scoreTrend': score_trend,
        'trendSummary': trend_summary,
        'recommendedFocus': [
            focus_map.get(weakest_area, 'Keep practicing consistently.'),
            'Use the transcript highlights to fix the same mistake before your next session.',
        ],
    }


def build_local_performance_scores(
    topic: str,
    transcript: str,
    duration_minutes: float,
    transcript_result: Dict[str, Any],
    body_summary: Dict[str, Any],
) -> Dict[str, Any]:
    if not (transcript or '').strip():
        return {
            'bodyLanguageScore': 0,
            'voiceGrammarScore': 0,
            'overallScore': 0,
            'breakdown': {
                'topicRelevance': 0,
                'confidence': 0,
                'sentiment': 0,
            },
            'scoreModel': 'local-analytical',
        }

    metrics = transcript_result.get('metrics') or get_transcript_metrics(transcript, duration_minutes)
    language = build_language_evidence(transcript, metrics)
    grammar_matches = transcript_result.get('grammar_matches') or []
    topic_keywords = build_topic_keywords(topic)
    lowered = (transcript or '').lower()
    keyword_hits = sum(1 for word in topic_keywords if re.search(rf"\b{re.escape(word)}\b", lowered))
    topic_relevance = safe_div(keyword_hits, max(len(topic_keywords), 1))
    sentiment = analyze_transcript_sentiment(transcript)

    body_score = clamp(body_summary.get('score', 0))
    if body_summary.get('confidence') == 'high':
        adjusted_body_score = clamp(body_score + 2)
    elif body_summary.get('confidence') == 'low':
        adjusted_body_score = clamp(body_score - 4)
    else:
        adjusted_body_score = body_score
    adjusted_body_score = clamp(adjusted_body_score - min(len(body_summary.get('unwantedBehaviors') or []) * 4, 12))

    grammar_tone_score = float(transcript_result.get('speechScore', 0))
    grammar_tone_score += round(topic_relevance * 8)
    grammar_tone_score += 4 if sentiment['label'] == 'positive' else 0
    grammar_tone_score += 3 if language['connectorCount'] >= 2 else 0
    grammar_tone_score -= min(len(grammar_matches) * 3, 12)
    grammar_tone_score -= min(language['hedgeCount'] * 2, 8)
    grammar_tone_score = clamp(grammar_tone_score)

    confidence_proxy = 55
    if metrics['fillerCount'] <= 2:
        confidence_proxy += 10
    elif metrics['fillerCount'] >= 6:
        confidence_proxy -= 10
    if 95 <= metrics['wpm'] <= 155:
        confidence_proxy += 8
    elif metrics['wpm'] > 175 or (metrics['wpm'] and metrics['wpm'] < 70):
        confidence_proxy -= 6
    confidence_proxy -= min(language['hedgeCount'] * 3, 12)
    confidence_proxy = clamp(confidence_proxy)

    overall_score = clamp(
        (adjusted_body_score * 0.35) +
        (grammar_tone_score * 0.35) +
        (confidence_proxy * 0.15) +
        (sentiment['score'] * 0.05) +
        (clamp(topic_relevance * 100) * 0.10)
    )

    return {
        'bodyLanguageScore': adjusted_body_score,
        'voiceGrammarScore': grammar_tone_score,
        'overallScore': overall_score,
        'breakdown': {
            'topicRelevance': clamp(topic_relevance * 100),
            'confidence': confidence_proxy,
            'sentiment': sentiment['score'],
        },
        'scoreModel': 'local-analytical',
    }


def build_transcript_only_performance_scores(
    topic: str,
    transcript: str,
    duration_minutes: float,
    transcript_result: Dict[str, Any],
) -> Dict[str, Any]:
    if not (transcript or '').strip():
        return {
            'voiceGrammarScore': 0,
            'overallScore': 0,
            'breakdown': {
                'topicRelevance': 0,
                'confidence': 0,
                'sentiment': 0,
            },
            'scoreModel': 'transcript-only-analytical',
        }

    metrics = transcript_result.get('metrics') or get_transcript_metrics(transcript, duration_minutes)
    language = build_language_evidence(transcript, metrics)
    grammar_matches = transcript_result.get('grammar_matches') or []
    topic_keywords = build_topic_keywords(topic)
    lowered = (transcript or '').lower()
    keyword_hits = sum(1 for word in topic_keywords if re.search(rf"\b{re.escape(word)}\b", lowered))
    topic_relevance = safe_div(keyword_hits, max(len(topic_keywords), 1))
    sentiment = analyze_transcript_sentiment(transcript)

    voice_grammar_score = float(transcript_result.get('speechScore', 0))
    voice_grammar_score += round(topic_relevance * 8)
    voice_grammar_score += 4 if sentiment['label'] == 'positive' else 0
    voice_grammar_score += 3 if language['connectorCount'] >= 2 else 0
    voice_grammar_score -= min(len(grammar_matches) * 3, 12)
    voice_grammar_score -= min(language['hedgeCount'] * 2, 8)
    voice_grammar_score = clamp(voice_grammar_score)

    confidence_proxy = 55
    if metrics['fillerCount'] <= 2:
        confidence_proxy += 10
    elif metrics['fillerCount'] >= 6:
        confidence_proxy -= 10
    if 95 <= metrics['wpm'] <= 155:
        confidence_proxy += 8
    elif metrics['wpm'] > 175 or (metrics['wpm'] and metrics['wpm'] < 70):
        confidence_proxy -= 6
    confidence_proxy -= min(language['hedgeCount'] * 3, 12)
    confidence_proxy = clamp(confidence_proxy)

    overall_score = clamp(
        (voice_grammar_score * 0.7) +
        (confidence_proxy * 0.15) +
        (clamp(topic_relevance * 100) * 0.1) +
        (sentiment['score'] * 0.05)
    )

    return {
        'voiceGrammarScore': voice_grammar_score,
        'overallScore': overall_score,
        'breakdown': {
            'topicRelevance': clamp(topic_relevance * 100),
            'confidence': confidence_proxy,
            'sentiment': sentiment['score'],
        },
        'scoreModel': 'transcript-only-analytical',
    }


def generate_ai_performance_scores(
    topic: str,
    transcript: str,
    duration_minutes: float,
    transcript_result: Dict[str, Any],
    body_summary: Dict[str, Any],
) -> Dict[str, Any]:
    import json

    metrics = transcript_result.get('metrics') or get_transcript_metrics(transcript, duration_minutes)
    language = build_language_evidence(transcript, metrics)
    local_scores = build_local_performance_scores(topic, transcript, duration_minutes, transcript_result, body_summary)

    try:
        model = require_gemini_model()
        prompt = f'''
You are an expert AI evaluator for group discussion performance.
Score this participant using only the supplied evidence from the actual session.
Return only valid JSON.

Topic: {topic}
Transcript:
{transcript.strip() or 'No transcript available.'}

Transcript metrics: {json.dumps(metrics)}
Language evidence: {json.dumps({
    'connectorCount': language['connectorCount'],
    'hedgeCount': language['hedgeCount'],
    'shortSentenceCount': language['shortSentenceCount'],
    'longSentenceCount': language['longSentenceCount'],    'repeatedWords': language['repeatedWords'][:4],
    'hasExampleLanguage': language['hasExampleLanguage'],
})}
Body language analysis: {json.dumps({
    'score': body_summary.get('score', 0),
    'confidence': body_summary.get('confidence', 'low'),
    'findings': body_summary.get('findings', [])[:6],
    'unwantedBehaviors': body_summary.get('unwantedBehaviors', [])[:4],
})}
Existing transcript evaluation: {json.dumps({
    'speechScore': transcript_result.get('speechScore', 0),
    'strengths': transcript_result.get('strengths', [])[:4],
    'improvements': transcript_result.get('improvements', [])[:4],
    'grammarMatches': transcript_result.get('grammar_matches', [])[:6],
})}

Scoring rules:
- Body Language must reflect posture, stability, eye-line/body findings, and unwanted behaviours from snapshots only.
- Grammar & Tone must reflect clarity, fluency, grammar quality, filler usage, structure, and tone from the actual transcript.
- Overall Performance must combine body language, grammar & tone, topic relevance, and confidence.
- Do not invent facts or give generic scores.

Return JSON with exactly these keys:
{{
  "bodyLanguageScore": 0-100 integer,
  "voiceGrammarScore": 0-100 integer,
  "overallScore": 0-100 integer
}}
'''
        response = generate_content_with_timeout(model, prompt)
        parsed = extract_json_object(get_safe_response_text(response))
        ai_scores = {
            'bodyLanguageScore': clamp(parsed.get('bodyLanguageScore', local_scores['bodyLanguageScore'])),
            'voiceGrammarScore': clamp(parsed.get('voiceGrammarScore', local_scores['voiceGrammarScore'])),
            'overallScore': clamp(parsed.get('overallScore', local_scores['overallScore'])),
            'breakdown': local_scores['breakdown'],
            'scoreModel': GEMINI_MODEL,
        }
        return ai_scores
    except Exception as e:
        print(f'AI Performance Score Error: {e}')
        return local_scores


def build_local_grammar_matches(transcript: str) -> List[Dict[str, str]]:
    sentences = split_transcript_sentences(transcript)
    matches: List[Dict[str, str]] = []

    patterns = [
        (
            r'\bi am agree\b',
            'Use "I agree" instead of "I am agree".',
            'Say "I agree with this point" instead.',
        ),
        (
            r'\bmore better\b',
            'Avoid double comparatives like "more better".',
            'Use "better" on its own.',
        ),
        (
            r'\bdiscuss about\b',
            'Use "discuss" directly without "about".',
            'Say "discuss this topic" instead.',
        ),
        (
            r'\bone of the .*? are\b',
            'The phrase after "one of the" is usually singular in agreement.',
            'Use "one of the ... is" if the subject is singular.',
        ),
    ]

    for sentence in sentences:
        lowered = sentence.lower()
        for pattern, message, suggestion in patterns:
            if re.search(pattern, lowered):
                matches.append(
                    {
                        'excerpt': sentence[:120],
                        'message': message,
                        'suggestion': suggestion,
                    }
                )
                break

        if len(matches) >= 6:
            return matches[:6]

        if len(re.findall(r'\b(um|uh|like|you know|actually|basically)\b', lowered)) >= 2:
            matches.append(
                {
                    'excerpt': sentence[:120],
                    'message': 'This line contains multiple filler words, which weakens fluency.',
                    'suggestion': 'Pause briefly and say the point in one direct sentence.',
                }
            )

        if len(matches) >= 6:
            return matches[:6]

        if len(re.findall(r"\b[\w']+\b", sentence)) >= 28 and ',' not in sentence:
            matches.append(
                {
                    'excerpt': sentence[:120],
                    'message': 'This sentence is long and may sound rushed or unclear when spoken.',
                    'suggestion': 'Break it into two shorter sentences with one idea each.',
                }
            )

        if len(matches) >= 6:
            return matches[:6]

    return matches[:6]


def summarize_body_language(body_findings: Optional[List[str]]) -> Dict[str, List[str]]:
    body_findings = body_findings or []
    positives: List[str] = []
    cautions: List[str] = []

    for finding in body_findings:
        lowered = finding.lower()
        if 'stable' in lowered or 'no major' in lowered:
            positives.append(finding)
        else:
            cautions.append(finding)

    return {
        'positives': positives[:2],
        'cautions': cautions[:3],
    }


def build_local_transcript_feedback(metrics: Dict[str, Any], body_findings=None, ai_notice: Optional[str] = None):
    body_findings = body_findings or []
    transcript = metrics.get('transcriptText', '')
    public_metrics = {key: value for key, value in metrics.items() if key != 'transcriptText'}
    language = build_language_evidence(transcript, metrics)
    body_summary = summarize_body_language(body_findings)
    strengths: List[str] = []
    improvements: List[str] = []

    if metrics['wordCount'] >= 80:
        strengths.append('You gave enough spoken content to judge your discussion style with reasonable accuracy.')
    else:
        improvements.append('Speak a little longer so your ideas are easier to judge in detail.')

    if metrics['wpm'] and 95 <= metrics['wpm'] <= 155:
        strengths.append('Your speaking pace looks close to a comfortable discussion speed.')
    elif metrics['wpm'] > 155:
        improvements.append('Slow down slightly so each point sounds clearer and more controlled.')
    else:
        improvements.append('Try to maintain a steadier speaking pace with fuller sentences.')

    if metrics['fillerCount'] <= 3:
        strengths.append('You kept filler words fairly controlled.')
    else:
        improvements.append('Reduce filler words like "um" or "uh" to sound more confident.')

    if language['connectorCount'] >= 2 or language['hasExampleLanguage']:
        strengths.append('Your language shows some structure because you used connectors or examples to support points.')
    elif metrics['uniqueWordRatio'] >= 0.55:
        strengths.append('Your vocabulary variety is a good sign for discussion quality.')
    else:
        improvements.append('Use a wider range of words and examples to avoid repetition.')

    if language['repeatedWords']:
        improvements.append(f'Avoid overusing words like "{language["repeatedWords"][0]}" so your answer sounds more precise.')

    if body_summary['cautions']:
        improvements.extend(body_summary['cautions'][:2])
    elif body_summary['positives']:
        strengths.extend(body_summary['positives'][:1])
    else:
        strengths.append('No major body-language warning was detected from the available snapshots.')

    strengths = strengths[:4] or ['You completed the practice session and produced analyzable speaking data.']
    improvements = improvements[:4] or ['Keep practicing to improve clarity, structure, and confidence.']

    speech_score = 58
    if metrics['wordCount'] >= 80:
        speech_score += 8
    if metrics['fillerCount'] <= 3:
        speech_score += 8
    if 95 <= metrics['wpm'] <= 155:
        speech_score += 10
    if metrics['uniqueWordRatio'] >= 0.55:
        speech_score += 8
    if language['connectorCount'] >= 2:
        speech_score += 4
    if language['hedgeCount'] >= 3 or language['shortSentenceCount'] >= 3:
        speech_score -= 4
    speech_score = clamp(speech_score)

    content_parts = [
        f"You spoke {metrics['wordCount']} words across about {metrics['sentenceCount']} sentences.",
        f"Your estimated pace was {metrics['wpm']} words per minute.",
    ]
    if metrics['fillerCount'] > 0:
        content_parts.append(f"The system detected around {metrics['fillerCount']} filler words, so smoother phrasing would help.")
    else:
        content_parts.append('The system did not detect many filler words, which supports a cleaner speaking style.')
    if language['connectorCount'] >= 2:
        content_parts.append('Your transcript includes linking language, which helps the listener follow your reasoning.')
    elif language['shortSentenceCount'] >= 3:
        content_parts.append('Several very short sentences suggest your ideas may have sounded fragmented.')
    if body_summary['cautions']:
        content_parts.append(f'Body-language review also noted: {body_summary["cautions"][0]}.')
    elif body_summary['positives']:
        content_parts.append(f'Body-language review also noted: {body_summary["positives"][0]}.')
    if ai_notice:
        content_parts.append(ai_notice)

    improve_parts = [
        'Focus on short, structured points: opinion, reason, and one example.',
        improvements[0],
    ]
    if len(improvements) > 1:
        improve_parts.append(improvements[1])

    return {
        'speechScore': speech_score,
        'strengths': strengths,
        'improvements': improvements,
        'grammar_matches': build_local_grammar_matches(transcript),
        'contentAnalysis': ' '.join(content_parts),
        'placesToImprove': ' '.join(improve_parts),
        'metrics': public_metrics,
        'model': 'fallback-local',
        'aiStatus': 'fallback',
        'aiNotice': ai_notice,
    }

def generate_ai_transcript_feedback(transcript: str, duration_minutes: float, body_findings = None):
    import json
    if not (transcript or '').strip():
        return {
            'speechScore': 0,
            'strengths': ['No transcript.'],
            'improvements': ['Participant did not present anything in this session.'],
            'grammar_matches': [],
            'contentAnalysis': 'No participant transcript was captured for this session.',
            'placesToImprove': 'Start speaking and present at least one clear point to receive a score.',
            'metrics': {
                'wordCount': 0,
                'sentenceCount': 0,
                'fillerCount': 0,
                'wpm': 0,
                'uniqueWordRatio': 0,
            },
            'model': 'fallback-local',
            'aiStatus': 'fallback',
            'aiNotice': 'No transcript available.',
        }

    metrics = get_transcript_metrics(transcript, duration_minutes)
    metrics_with_context = dict(metrics)
    metrics_with_context['transcriptText'] = transcript or ''
    try:
        model = require_gemini_model()
        prompt = f'''
You are an expert AI evaluator for online group discussion performance.
Analyze the candidate's transcript and body-language findings and return only valid JSON.
Make every field accurate and evidence-based:
- Use the participant's exact language quality, fluency, structure, repetition, fillers, and clarity.
- Use the body-language findings when writing strengths, improvements, contentAnalysis, and placesToImprove.
- Do not give generic praise or advice that is not supported by the transcript or body-language input.
- If grammarMatches are returned, use exact short excerpts copied from the transcript whenever possible.
Candidate transcript:
{transcript.strip() or 'No transcript available.'}

Session duration in minutes: {duration_minutes}
Transcript metrics: {json.dumps(metrics)}
Body language findings: {json.dumps(body_findings or [])}

Return JSON only with exactly these keys:
{{
  "speechScore": 0-100 integer,
  "strengths": ["short point"],
  "improvements": ["short point"],
  "grammarMatches": [
    {{
      "excerpt": "exact short phrase from the transcript if available",
      "message": "brief grammar or speaking issue",
      "suggestion": "better version or action"
    }}
  ],
  "contentAnalysis": "short paragraph",
  "placesToImprove": "one concise paragraph"
}}
'''
        response = generate_content_with_timeout(model, prompt)
        text = get_safe_response_text(response)
        parsed = extract_json_object(text)
        normalized_improvements = [str(item) for item in (parsed.get('improvements') or [])][:4]
        body_summary = summarize_body_language(body_findings)
        if body_summary['cautions'] and not any(
            caution.lower() in ' '.join(normalized_improvements).lower() for caution in body_summary['cautions']
        ):
            normalized_improvements = (normalized_improvements + body_summary['cautions'])[:4]
        return {
            'speechScore': clamp(parsed.get('speechScore', 0)),
            'strengths': [str(item) for item in (parsed.get('strengths') or [])][:4] or ['Continue practicing'],
            'improvements': normalized_improvements or ['Work on clarity'],
            'grammar_matches': [
                {
                    'excerpt': str(item.get('excerpt', '')).strip(),
                    'message': str(item.get('message', 'Language issue')),
                    'suggestion': str(item.get('suggestion', 'Revise the sentence for clarity')),
                }
                for item in (parsed.get('grammarMatches') or [])[:6]
                if isinstance(item, dict)
            ],
            'contentAnalysis': str(parsed.get('contentAnalysis', 'AI analysis could not generate a detailed summary.')).strip(),
            'placesToImprove': str(parsed.get('placesToImprove', 'Practice more.')).strip(),
            'metrics': metrics,
            'model': GEMINI_MODEL,
            'aiStatus': 'ok',
            'aiNotice': None,
        }
    except Exception as e:
        print(f'AI Feedback Error: {e}')
        error_meta = classify_gemini_error(e)
        return build_local_transcript_feedback(metrics_with_context, body_findings, error_meta['notice'])

def summarize_room_participants(room_id: str):
    room = query_one('SELECT topic, duration FROM rooms WHERE room_id = %s', (room_id.upper(),)) or {}
    topic = room.get('topic') or 'Group Discussion'
    duration = float(room.get('duration') or 2)
    participants = query_all(
        'SELECT participant_name, latest_transcript FROM room_participants WHERE room_id = %s ORDER BY joined_at ASC',
        (room_id.upper(),),
    )
    summary = []
    for participant in participants:
        transcript = (participant.get('latest_transcript') or '').strip()
        result = generate_ai_transcript_feedback(transcript, duration) if transcript else None
        if result:
            analytical_scores = build_transcript_only_performance_scores(topic, transcript, duration, result)
            participant_score = analytical_scores['overallScore']
        else:
            analytical_scores = build_transcript_only_performance_scores(topic, transcript, duration, {})
            participant_score = 0
        summary.append({
            'name': participant['participant_name'],
            'hasTranscript': bool(transcript),
            'speechScore': participant_score,
            'overallScore': analytical_scores['overallScore'],
            'voiceGrammarScore': analytical_scores['voiceGrammarScore'],
            'scoreBreakdown': analytical_scores['breakdown'],
            'scoreModel': analytical_scores['scoreModel'],
            'strengths': result['strengths'] if result else ['No transcript.'],
            'improvements': result['improvements'] if result else ['Participant did not present anything in this session.'],
            'contentAnalysis': result['contentAnalysis'] if result else 'No participant transcript was captured for this session.',
            'metrics': result['metrics'] if result else {
                'wordCount': 0, 'sentenceCount': 0, 'fillerCount': 0, 'wpm': 0, 'uniqueWordRatio': 0,
            },
        })
    build_group_feedback_summary(summary)
    return summary

def generate_topic_with_gemini() -> str:
    import random, re
    fallback_topics = [
        'Should AI replace human screening?',
        'Remote vs Office Work',
        'Should social media be regulated?'
    ]
    try:
        model = require_gemini_model()
        prompt = 'Generate one fresh, concise group discussion topic for college students. Return only one topic sentence.'
        response = generate_content_with_timeout(model, prompt)
        text = get_safe_response_text(response).strip()
        cleaned = re.sub(r'^\s*[-*\d.)]+\s*', '', text).strip().strip('"')
        return cleaned or random.choice(fallback_topics)
    except Exception as e:
        if is_invalid_gemini_key_error(e):
            disable_gemini_runtime('invalid_api_key')
        print(f'AI Topic Error: {e}')
        return random.choice(fallback_topics)

def mentor_chat_reply(message: str) -> str:
    return mentor_chat_with_context(message, None)['reply']


def mentor_chat_with_context(message: str, context: Optional[Dict[str, Any]] = None) -> Dict[str, str]:
    user_message = (message or '').strip()
    if not user_message:
        return {'reply': 'Ask me anything about group discussions and interviews.', 'provider': 'fallback'}
    try:
        model = require_gemini_model()
        context = context or {}
        system_prompt = (
            'You are Crack GD Mentor, an AI assistant for group discussion and interview prep. '
            'Be concise, practical, and encouraging. '
            'If meeting transcript or feedback is provided, answer using that context and point out speaking mistakes clearly.'
        )
        context_chunks = []
        if context.get('title'):
            context_chunks.append(f"Session title/topic: {context['title']}")
        if context.get('transcript'):
            context_chunks.append(f"Transcript:\n{str(context['transcript'])[:6000]}")
        if context.get('feedback'):
            context_chunks.append(f"Feedback summary JSON:\n{json.dumps(context['feedback'])[:6000]}")
        prompt_parts = [system_prompt]
        if context_chunks:
            prompt_parts.append('\n\n'.join(context_chunks))
        prompt_parts.append(f'User question: {user_message}')
        response = generate_content_with_timeout(model, prompt_parts)
        text = get_safe_response_text(response).strip()
        if text:
            return {'reply': text, 'provider': 'gemini'}
        return {'reply': build_local_mentor_reply(user_message, context), 'provider': 'fallback'}
    except Exception as e:
        if is_invalid_gemini_key_error(e):
            disable_gemini_runtime('invalid_api_key')
        print(f'AI Mentor Error: {e}')
        return {'reply': build_local_mentor_reply(user_message, context), 'provider': 'fallback'}


def build_feedback(payload) -> dict:
    try:
        transcript = payload.get('transcript', '')
        title = payload.get('title') or 'GD Feedback'
        duration = float(payload.get('duration', 2))
        snapshot_scores = [analyze_snapshot(item) for item in payload.get('snapshots', [])[:6]]
        body_summary = aggregate_snapshot_analysis(snapshot_scores)
        body_findings = body_summary['findings']
        transcript_result = generate_ai_transcript_feedback(transcript, duration, body_findings)
        analytical_scores = generate_ai_performance_scores(title, transcript, duration, transcript_result, body_summary)
        feedback_insights = build_feedback_insights(title, transcript, duration, transcript_result, analytical_scores)
        return {
            'title': title,
            'bodyLanguageScore': analytical_scores['bodyLanguageScore'],
            'voiceGrammarScore': analytical_scores['voiceGrammarScore'],
            'overallScore': analytical_scores['overallScore'],
            'analyticalBreakdown': analytical_scores.get('breakdown'),
            'feedbackInsights': feedback_insights,
            'contentAnalysis': transcript_result['contentAnalysis'],
            'placesToImprove': transcript_result['placesToImprove'],
            'unwantedBehaviors': body_summary['unwantedBehaviors'],
            'strengths': transcript_result['strengths'],
            'bodyLanguageFindings': body_findings[:6],
            'grammarMatches': transcript_result['grammar_matches'],
            'metrics': transcript_result['metrics'],
            'bodyLanguageConfidence': body_summary['confidence'],
            'reviewItems': body_summary['reviewItems'],
            'aiStatus': transcript_result.get('aiStatus', 'ok'),
            'aiNotice': transcript_result.get('aiNotice'),
            'modelsUsed': {
                'speech': 'Browser SpeechRecognition fallback',
                'nlp': transcript_result.get('model', GEMINI_MODEL),
                'pose': ', '.join(body_summary['models']),
                'scoring': analytical_scores.get('scoreModel', 'local-analytical'),
            },
        }
    except Exception as e:
        print(f"Build Feedback Error: {e}")
        raise RuntimeError(str(e))


def create_export_workbook() -> Path:
    workbook = Workbook()
    sheets = {
        'login_details': query_all('SELECT id, name, email, created_at FROM users ORDER BY created_at DESC'),
        'room_sessions': query_all('SELECT room_id, topic, duration, host_name, status, created_at FROM rooms ORDER BY created_at DESC'),
        'room_members': query_all('SELECT room_id, participant_name, is_host, camera_on, mic_on, joined_at FROM room_participants ORDER BY joined_at DESC'),
        'performance_logs': query_all('SELECT email, topic_title, room_id, overall_score, speech_model, pose_model, created_at FROM performance_logs ORDER BY created_at DESC'),
    }

    header_fill = PatternFill('solid', fgColor='1F4E78')
    header_font = Font(color='FFFFFF', bold=True)

    first = True
    for name, rows in sheets.items():
        ws = workbook.active if first else workbook.create_sheet(title=name)
        ws.title = name
        first = False
        headers = list(rows[0].keys()) if rows else ['info']
        ws.append(headers)
        for cell in ws[1]:
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal='center')
        if rows:
            for row in rows:
                ws.append(list(row.values()))
        else:
            ws.append(['No data available'])
        for col in ws.columns:
            max_len = max(len(str(cell.value or '')) for cell in col)
            ws.column_dimensions[col[0].column_letter].width = min(max(max_len + 2, 14), 32)
    output = EXPORT_DIR / f'crack_gd_export_{datetime.now().strftime("%Y%m%d_%H%M%S")}.xlsx'
    workbook.save(output)
    return output


@app.route('/')
def index():
    return jsonify({
        'success': True,
        'message': 'Backend is running. Open the frontend with npm run dev or use /api/health for a backend status check.',
        'api': '/api/health',
    })


@app.route('/api/health')
def health_check():
    return jsonify({'success': True, 'dbType': DB_TYPE, 'mysqlConfigured': bool(MYSQL_PASSWORD), 'jwtReady': jwt is not None})


@app.route('/api/signup', methods=['POST'])
def signup():
    payload = request.get_json(force=True)
    name = payload.get('name', '').strip()
    email = payload.get('email', '').strip().lower()
    password = payload.get('password', '').strip()
    if not name or not email or not password:
        return jsonify({'success': False, 'message': 'All fields are required'}), 400
    if not is_valid_email(email):
        return jsonify({'success': False, 'message': 'Please enter a valid email address'}), 400
    if len(password) < 6:
        return jsonify({'success': False, 'message': 'Password must be at least 6 characters'}), 400
    existing = query_one('SELECT id FROM users WHERE email = %s', (email,))
    if existing:
        return jsonify({'success': False, 'message': 'Email already exists'}), 409
    create_user(name, email, generate_password_hash(password))
    return jsonify({'success': True, 'message': 'Account created successfully'})


@app.route('/api/login', methods=['POST'])
def login():
    payload = request.get_json(force=True)
    email = payload.get('email', '').strip().lower()
    password = payload.get('password', '').strip()
    if not is_valid_email(email):
        return jsonify({'success': False, 'message': 'Please enter a valid email address'}), 400
    user = query_one(get_user_lookup_sql(), (email,))
    if not user:
        return jsonify({'success': False, 'message': 'Invalid credentials'}), 401
    stored_password = get_stored_password(user)
    if not verify_password(stored_password, password):
        return jsonify({'success': False, 'message': 'Invalid credentials'}), 401
    if stored_password == password:
        update_user_password(user['id'], generate_password_hash(password))
    token = create_jwt_token(user)
    return jsonify({'success': True, 'message': 'Login successful', 'user': serialize_user(user), 'token': token})


@app.route('/api/forgot-password', methods=['POST'])
def forgot_password():
    payload = request.get_json(force=True)
    email = payload.get('email', '').strip().lower()
    if not is_valid_email(email):
        return jsonify({'success': False, 'message': 'Please enter a valid email address'}), 400
    user = query_one('SELECT id, name FROM users WHERE email = %s', (email,))
    if not user:
        return jsonify({'success': False, 'message': 'No account found with that email'}), 404

    try:
        model = require_gemini_model()
        prompt = 'Generate a highly secure, random 12-character alphanumeric password without any explanation or extra text. Output ONLY the password string.'
        response = model.generate_content(prompt)
        new_password = get_safe_response_text(response).strip()
        if not new_password:
            raise RuntimeError("Gemini failed to generate password")
    except Exception as e:
        import string, random
        # Fallback random password generator if AI fails
        chars = string.ascii_letters + string.digits + "@#*!"
        new_password = ''.join(random.choice(chars) for _ in range(12))

    update_user_password(user['id'], generate_password_hash(new_password))

    smtp_user = os.getenv('SMTP_USER')
    smtp_pass = os.getenv('SMTP_PASSWORD')
    smtp_host = os.getenv('SMTP_HOST', 'smtp.gmail.com')
    smtp_port = int(os.getenv('SMTP_PORT', 587))

    message = f"Hello {user['name']},\n\nYour new AI-generated password is: {new_password}\n\nPlease login and change it if needed."
    
    if smtp_user and smtp_pass:
        try:
            import smtplib
            from email.mime.text import MIMEText
            msg = MIMEText(message)
            msg['Subject'] = 'Crack GD - Password Reset'
            msg['From'] = smtp_user
            msg['To'] = email

            with smtplib.SMTP(smtp_host, smtp_port) as server:
                server.starttls()
                server.login(smtp_user, smtp_pass)
                server.send_message(msg)
            return jsonify({'success': True, 'message': 'New password has been emailed to you.'})
        except Exception as e:
            print(f"SMTP Error: {e}")
            print(f"-- FALLBACK EMAILED PASSWORD FOR {email} --\n{new_password}\n-----------------------------------------")
            return jsonify({'success': True, 'message': 'Failed to send email... but password was reset. Check backend console.'})
    else:
        print(f"-- FALLBACK EMAILED PASSWORD FOR {email} --\n{new_password}\n-----------------------------------------")
        return jsonify({'success': True, 'message': 'SMTP not configured. Password printed to backend terminal console for local testing.'})


@app.route('/api/mentor-chat', methods=['POST'])
def mentor_chat():
    payload = request.get_json(force=True)
    message = payload.get('message', '')
    context = payload.get('context')
    try:
        result = mentor_chat_with_context(message, context)
        return jsonify({'success': True, 'reply': result['reply'], 'provider': result['provider']})
    except RuntimeError as exc:
        return jsonify({'success': False, 'message': str(exc)}), 503


@app.route('/api/topics/random')
def random_topic():
    try:
        topic = generate_topic_with_gemini()
        return jsonify({'success': True, 'topic': topic, 'provider': 'gemini'})
    except RuntimeError as exc:
        return jsonify({'success': False, 'message': str(exc)}), 503


@app.route('/api/rooms', methods=['GET'])
def list_rooms():
    rooms = query_all('SELECT room_id FROM rooms WHERE status IN (%s, %s) ORDER BY created_at DESC', ('waiting', 'live'))
    serialized = [serialize_room(item['room_id']) for item in rooms]
    return jsonify({'success': True, 'rooms': [item for item in serialized if item]})


@app.route('/api/rooms', methods=['POST'])
def create_room():
    payload = request.get_json(force=True)
    topic = payload.get('topic', '').strip()
    host_name = payload.get('hostName', '').strip()
    duration = int(payload.get('duration', 2))
    if not topic or not host_name:
        return jsonify({'success': False, 'message': 'Topic and host name are required'}), 400
    room_id = generate_room_id()
    while query_one('SELECT room_id FROM rooms WHERE room_id = %s', (room_id,)):
        room_id = generate_room_id()
    execute(
        'INSERT INTO rooms (room_id, topic, duration, host_name, status) VALUES (%s, %s, %s, %s, %s)',
        (room_id, topic, duration, host_name, 'waiting'),
    )
    execute(
        'INSERT INTO room_participants (room_id, participant_name, is_host, camera_on, mic_on) VALUES (%s, %s, %s, %s, %s)',
        (room_id, host_name, 1, 1, 1),
    )
    return jsonify({'success': True, 'room': serialize_room(room_id)})


@app.route('/api/rooms/<room_id>', methods=['GET'])
def get_room(room_id: str):
    room = serialize_room(room_id)
    if not room:
        return jsonify({'success': False, 'message': 'Room not found'}), 404
    return jsonify({'success': True, 'room': room})


@app.route('/api/rooms/<room_id>/join', methods=['POST'])
def join_existing_room(room_id: str):
    payload = request.get_json(force=True)
    participant_name = payload.get('participantName', '').strip()
    if not participant_name:
        return jsonify({'success': False, 'message': 'Participant name is required'}), 400
    room = query_one('SELECT room_id, status FROM rooms WHERE room_id = %s', (room_id.upper(),))
    if not room:
        return jsonify({'success': False, 'message': 'Room not found'}), 404
    participant_count = get_room_participant_count(room_id)
    if participant_count >= 15:
        return jsonify({'success': False, 'message': 'This meeting is full. Only 15 participants are allowed.'}), 400
    existing = query_one(
        'SELECT id FROM room_participants WHERE room_id = %s AND participant_name = %s',
        (room_id.upper(), participant_name),
    )
    if not existing:
        execute(
            'INSERT INTO room_participants (room_id, participant_name, is_host, camera_on, mic_on) VALUES (%s, %s, %s, %s, %s)',
            (room_id.upper(), participant_name, 0, 1, 1),
        )
    return jsonify({'success': True, 'room': maybe_activate_room(room_id)})


@app.route('/api/rooms/<room_id>/status', methods=['POST'])
def update_room_status(room_id: str):
    payload = request.get_json(force=True)
    status = payload.get('status', 'waiting')
    if status not in {'waiting', 'live', 'completed'}:
        return jsonify({'success': False, 'message': 'Invalid status'}), 400
    execute('UPDATE rooms SET status = %s WHERE room_id = %s', (status, room_id.upper()))
    return jsonify({'success': True, 'room': serialize_room(room_id)})


@app.route('/api/rooms/<room_id>/presence', methods=['POST'])
def update_presence(room_id: str):
    payload = request.get_json(force=True)
    participant_name = payload.get('participantName', '').strip()
    camera_on = 1 if payload.get('cameraOn', True) else 0
    mic_on = 1 if payload.get('micOn', True) else 0
    execute(
        'UPDATE room_participants SET camera_on = %s, mic_on = %s WHERE room_id = %s AND participant_name = %s',
        (camera_on, mic_on, room_id.upper(), participant_name),
    )
    return jsonify({'success': True, 'room': serialize_room(room_id)})


@app.route('/api/rooms/<room_id>/transcript', methods=['POST'])
def update_room_transcript(room_id: str):
    payload = request.get_json(force=True)
    participant_name = payload.get('participantName', '').strip()
    transcript = payload.get('transcript', '').strip()
    if not participant_name:
        return jsonify({'success': False, 'message': 'Participant name is required'}), 400
    execute(
        'UPDATE room_participants SET latest_transcript = %s WHERE room_id = %s AND participant_name = %s',
        (transcript, room_id.upper(), participant_name),
    )
    return jsonify({'success': True})


@app.route('/api/rooms/<room_id>/feedback')
def room_feedback(room_id: str):
    room = serialize_room(room_id)
    if not room:
        return jsonify({'success': False, 'message': 'Room not found'}), 404
    try:
        participant_reports = summarize_room_participants(room_id)
    except RuntimeError as exc:
        return jsonify({'success': False, 'message': str(exc)}), 503
    group_insights = build_group_feedback_summary(participant_reports)
    scored_reports = [item['overallScore'] for item in participant_reports]
    average_score = clamp(sum(scored_reports) / max(len(participant_reports), 1)) if participant_reports else 0
    return jsonify({
        'success': True,
        'roomId': room_id.upper(),
        'topic': room['topic'],
        'participantReports': participant_reports,
        'averageSpeechScore': average_score,
        'averagePerformanceScore': average_score,
        'groupInsights': group_insights,
    })


@app.route('/api/analyze', methods=['POST'])
def analyze():
    payload = request.get_json(force=True)
    try:
        feedback = build_feedback(payload)
        return jsonify({'success': True, 'feedback': feedback})
    except RuntimeError as exc:
        return jsonify({'success': False, 'message': str(exc)}), 503


@app.route('/api/save-session', methods=['POST'])
def save_session():
    payload = request.get_json(force=True)
    email = (payload.get('email') or '').strip().lower()
    user = query_one('SELECT id FROM users WHERE email = %s', (email,)) if email else None
    user_id = user['id'] if user else None
    feedback = payload.get('feedback') or {}
    room_id = payload.get('roomId') or None
    room_mode = payload.get('roomMode') or None
    execute(
        'INSERT INTO gd_sessions (user_id, topic_title, transcript, overall_score, feedback_json, room_id) VALUES (%s, %s, %s, %s, %s, %s)',
        (
            user_id,
            payload.get('title', 'Untitled Session'),
            payload.get('transcript', ''),
            int(payload.get('overallScore', 0)),
            json.dumps({**feedback, 'roomMode': room_mode}),
            room_id,
        ),
    )
    execute(
        'INSERT INTO performance_logs (email, topic_title, room_id, overall_score, speech_model, pose_model, raw_feedback_json) VALUES (%s, %s, %s, %s, %s, %s, %s)',
        (
            email,
            payload.get('title', 'Untitled Session'),
            room_id,
            int(payload.get('overallScore', 0)),
            (feedback.get('modelsUsed') or {}).get('speech', ''),
            (feedback.get('modelsUsed') or {}).get('pose', ''),
            json.dumps({**feedback, 'roomMode': room_mode}),
        ),
    )
    return jsonify({'success': True, 'message': 'Session saved successfully'})


@app.route('/api/users/<path:email>/sessions')
def user_session_history(email: str):
    normalized_email = (email or '').strip().lower()
    if not normalized_email:
        return jsonify({'success': False, 'message': 'Email is required'}), 400

    user = query_one('SELECT id FROM users WHERE email = %s', (normalized_email,))
    if not user:
        return jsonify({'success': True, 'sessions': [], 'analytics': build_history_analytics([])})

    rows = query_all(
        'SELECT topic_title, overall_score, feedback_json, room_id, created_at FROM gd_sessions WHERE user_id = %s ORDER BY created_at DESC LIMIT 12',
        (user['id'],),
    )

    sessions = []
    for row in rows:
        try:
            feedback = json.loads(row.get('feedback_json') or '{}')
        except Exception:
            feedback = {}

        insights = feedback.get('feedbackInsights') or {}
        sessions.append({
            'title': row.get('topic_title') or 'Untitled Session',
            'createdAt': row.get('created_at'),
            'overallScore': int(row.get('overall_score') or 0),
            'bodyLanguageScore': int(feedback.get('bodyLanguageScore') or 0),
            'voiceGrammarScore': int(feedback.get('voiceGrammarScore') or 0),
            'clarityScore': int(insights.get('clarityScore') or 0),
            'confidenceScore': int(insights.get('confidenceScore') or 0),
            'contentScore': int(insights.get('contentScore') or 0),
            'roomMode': (feedback.get('roomMode') or ('people' if row.get('room_id') else 'ai')),
        })

    return jsonify({
        'success': True,
        'sessions': sessions,
        'analytics': build_history_analytics(sessions),
    })


@app.route('/api/export/excel')
def export_excel():
    path = create_export_workbook()
    return send_file(path, as_attachment=True)


@app.route('/api/models/info')
def model_info():
    return jsonify({
        'success': True,
        'geminiRuntimeDisabledReason': GEMINI_RUNTIME_DISABLED_REASON,
        'models': [
            {'name': 'JWT Auth', 'version': 'PyJWT', 'usedFor': 'secure login session token', 'status': 'ready' if jwt is not None else 'install PyJWT'},
            {'name': 'Gemini', 'version': GEMINI_MODEL, 'usedFor': 'AI mentor chatbot and topic generation', 'status': 'configured' if GEMINI_API_KEY else 'needs API key'},
            {'name': 'Whisper (Offline)', 'version': WHISPER_MODEL, 'usedFor': 'local audio chunk to transcript conversion', 'status': 'ready' if whisper is not None else 'install openai-whisper + ffmpeg'},
            {'name': 'Gemini Audio Transcription', 'version': GEMINI_MODEL, 'usedFor': 'audio chunk to transcript fallback conversion', 'status': 'configured' if GEMINI_API_KEY else 'needs API key'},
            {'name': 'Browser SpeechRecognition', 'version': 'Web Speech API', 'usedFor': 'local browser speech transcript fallback', 'status': 'ready'},
            {'name': 'Gemini Feedback Evaluator', 'version': GEMINI_MODEL, 'usedFor': 'grammar, improvement suggestions, and room feedback generation', 'status': 'configured' if GEMINI_API_KEY else 'needs API key'},
            {'name': 'YOLOv8 Pose', 'version': 'ultralytics 8.3+', 'usedFor': 'pose estimation from snapshots', 'status': 'ready' if YOLO_MODEL else 'optional'},
            {'name': 'MediaPipe Pose', 'version': 'mediapipe 0.10+', 'usedFor': 'pose fallback', 'status': 'ready' if POSE else 'optional'},
            {'name': 'WebRTC', 'version': 'browser RTCPeerConnection', 'usedFor': 'multi-user audio/video', 'status': 'ready'},
        ]
    })


@app.route('/api/transcribe_chunk', methods=['POST'])
def transcribe_chunk():
    payload = request.get_json(force=True)
    audio_b64 = payload.get('audio', '')
    if not audio_b64:
        return jsonify({'success': False, 'text': '', 'source': 'none', 'error': 'missing-audio'})

    try:
        mime_type = 'audio/webm'
        if ',' in audio_b64:
            header, audio_b64 = audio_b64.split(',', 1)
            header_match = re.match(r'^data:([^;]+);base64$', header.strip())
            if header_match:
                mime_type = header_match.group(1)

        audio_data = base64.b64decode(audio_b64)
        mime_type = mime_type.split(';', 1)[0].strip() or 'audio/webm'

        provider = (payload.get('provider') or TRANSCRIBE_PROVIDER or 'whisper').strip().lower()

        if provider in ('whisper', 'auto'):
            try:
                text = transcribe_with_whisper_bytes(audio_data, mime_type)
                if text:
                    return jsonify({'success': True, 'text': text, 'source': 'whisper'})
                if provider == 'whisper':
                    return jsonify({'success': False, 'text': '', 'source': 'whisper', 'error': 'empty-result'})
            except Exception as whisper_error:
                print('Whisper chunk transcribe error:', whisper_error)
                if provider == 'whisper':
                    return jsonify({'success': False, 'text': '', 'source': 'whisper', 'error': str(whisper_error)})

        if provider in ('gemini', 'auto'):
            if not GEMINI_API_KEY or genai is None:
                return jsonify({'success': False, 'text': '', 'source': 'gemini', 'error': 'gemini-not-configured'})
            model = require_gemini_model()
            prompt = (
                "Transcribe this audio to plain text. "
                "Return only the transcript text with no labels. "
                "If speech is not clear or silence, return an empty string."
            )
            response = model.generate_content([
                prompt,
                {
                    "inline_data": {
                        "mime_type": mime_type,
                        "data": audio_data,
                    }
                },
            ])
            text = (get_safe_response_text(response) or '').strip()
            text = re.sub(r'```(?:text)?|```', '', text).strip()
            if text.startswith('"') and text.endswith('"') and len(text) >= 2:
                text = text[1:-1].strip()
            return jsonify({'success': bool(text), 'text': text, 'source': 'gemini'})

        return jsonify({'success': False, 'text': '', 'source': provider, 'error': 'invalid-provider'})
    except Exception as e:
        print("Chunk Transcribe Error:", e)
        return jsonify({'success': False, 'text': '', 'source': 'none', 'error': str(e)})


@socketio.on('connect')
def socket_connect():
    emit('connected', {'socketId': request.sid})


def emit_room_event(room_id: str, message: str, event_type: str = 'info', participant_name: str = ''):
    emit(
        'room_event',
        {
            'roomId': room_id,
            'message': message,
            'type': event_type,
            'participantName': participant_name,
            'timestamp': datetime.utcnow().isoformat(),
        },
        to=room_id,
    )


@socketio.on('join_room')
def socket_join_room(data: Dict[str, Any]):
    room_id = (data.get('roomId') or '').upper()
    participant_name = (data.get('participantName') or 'Guest').strip()
    is_host = bool(data.get('isHost', False))
    camera_on = bool(data.get('cameraOn', True))
    mic_on = bool(data.get('micOn', True))
    if not room_id:
        emit('error_message', {'message': 'Room ID is required'})
        return
    room = serialize_room(room_id)
    if not room:
        emit('error_message', {'message': 'Room not found'})
        return
    if get_room_participant_count(room_id) > 15:
        emit('error_message', {'message': 'This meeting is full. Only 15 participants are allowed.'})
        return

    join_room(room_id)
    SOCKET_TO_ROOM[request.sid] = room_id
    ROOM_CONNECTIONS[room_id][request.sid] = {
        'socketId': request.sid,
        'name': participant_name,
        'isHost': is_host,
        'cameraOn': camera_on,
        'micOn': mic_on,
        'screenSharing': bool(data.get('screenSharing', False)),
        'connectionStatus': 'joined',
    }

    execute(
        'UPDATE room_participants SET socket_id = %s, camera_on = %s, mic_on = %s WHERE room_id = %s AND participant_name = %s',
        (request.sid, 1 if camera_on else 0, 1 if mic_on else 0, room_id, participant_name),
    )

    participants = list(ROOM_CONNECTIONS[room_id].values())
    updated_room = maybe_activate_room(room_id)
    emit('existing_participants', {'participants': [p for p in participants if p['socketId'] != request.sid]})
    emit('participant_joined', {'participant': ROOM_CONNECTIONS[room_id][request.sid]}, to=room_id, include_self=False)
    emit('participant_list', {'participants': participants}, to=room_id)
    emit('room_status', {'room': updated_room}, to=room_id)
    emit_room_event(room_id, f'{participant_name} joined the meeting.', 'joined', participant_name)


@socketio.on('webrtc_offer')
def relay_offer(data: Dict[str, Any]):
    emit('webrtc_offer', data, to=data.get('target'))


@socketio.on('webrtc_answer')
def relay_answer(data: Dict[str, Any]):
    emit('webrtc_answer', data, to=data.get('target'))


@socketio.on('webrtc_ice_candidate')
def relay_ice(data: Dict[str, Any]):
    emit('webrtc_ice_candidate', data, to=data.get('target'))


@socketio.on('reaction')
def relay_reaction(data: Dict[str, Any]):
    room_id = (data.get('roomId') or '').upper()
    emit('reaction', data, to=room_id)


@socketio.on('chat_message')
def relay_chat_message(data: Dict[str, Any]):
    room_id = (data.get('roomId') or '').upper()
    message = (data.get('message') or '').strip()
    sender = (data.get('name') or 'Guest').strip() or 'Guest'
    if not room_id or not message:
        return
    emit(
        'chat_message',
        {
            'roomId': room_id,
            'name': sender,
            'message': message,
            'timestamp': datetime.utcnow().isoformat(),
        },
        to=room_id,
    )


@socketio.on('presence_update')
def relay_presence(data: Dict[str, Any]):
    room_id = (data.get('roomId') or '').upper()
    participant = ROOM_CONNECTIONS.get(room_id, {}).get(request.sid)
    if participant:
        participant['cameraOn'] = bool(data.get('cameraOn', participant['cameraOn']))
        participant['micOn'] = bool(data.get('micOn', participant['micOn']))
        participant['screenSharing'] = bool(data.get('screenSharing', participant.get('screenSharing', False)))
        participant['connectionStatus'] = 'joined'
        execute(
            'UPDATE room_participants SET camera_on = %s, mic_on = %s WHERE room_id = %s AND participant_name = %s',
            (1 if participant['cameraOn'] else 0, 1 if participant['micOn'] else 0, room_id, participant['name']),
        )
        emit('participant_list', {'participants': list(ROOM_CONNECTIONS[room_id].values())}, to=room_id)
        if 'screenSharing' in data:
            state = 'started' if participant['screenSharing'] else 'stopped'
            emit_room_event(room_id, f"{participant['name']} {state} screen sharing.", 'screen-share', participant['name'])


@socketio.on('leave_room')
def handle_leave(data: Dict[str, Any]):
    room_id = (data.get('roomId') or SOCKET_TO_ROOM.get(request.sid, '')).upper()
    if room_id:
        leave_room(room_id)
        participant = ROOM_CONNECTIONS.get(room_id, {}).pop(request.sid, None)
        SOCKET_TO_ROOM.pop(request.sid, None)
        if participant:
            execute('UPDATE room_participants SET socket_id = NULL WHERE room_id = %s AND participant_name = %s', (room_id, participant['name']))
            emit('participant_left', {'socketId': request.sid, 'name': participant['name']}, to=room_id)
            emit('participant_list', {'participants': list(ROOM_CONNECTIONS[room_id].values())}, to=room_id)
            emit_room_event(room_id, f"{participant['name']} left the meeting.", 'left', participant['name'])


@socketio.on('disconnect')
def socket_disconnect():
    room_id = SOCKET_TO_ROOM.get(request.sid)
    if not room_id:
        return
    participant = ROOM_CONNECTIONS.get(room_id, {}).pop(request.sid, None)
    SOCKET_TO_ROOM.pop(request.sid, None)
    if participant:
        execute('UPDATE room_participants SET socket_id = NULL WHERE room_id = %s AND participant_name = %s', (room_id, participant['name']))
        emit('participant_left', {'socketId': request.sid, 'name': participant['name']}, to=room_id)
        emit('participant_list', {'participants': list(ROOM_CONNECTIONS[room_id].values())}, to=room_id)
        emit_room_event(room_id, f"{participant['name']} disconnected.", 'disconnected', participant['name'])


if __name__ == '__main__':
    init_db()
    socketio.run(app, host='0.0.0.0', port=int(os.getenv('PORT', '5000')), debug=True, use_reloader=False, allow_unsafe_werkzeug=True)

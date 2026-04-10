CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    avatar TEXT DEFAULT '?',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS gd_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    topic_title TEXT NOT NULL,
    transcript TEXT,
    overall_score INTEGER,
    feedback_json TEXT,
    room_id TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT UNIQUE NOT NULL,
    topic TEXT NOT NULL,
    duration INTEGER NOT NULL,
    host_name TEXT NOT NULL,
    status TEXT DEFAULT 'waiting',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS room_participants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id TEXT NOT NULL,
    participant_name TEXT NOT NULL,
    is_host INTEGER DEFAULT 0,
    socket_id TEXT,
    camera_on INTEGER DEFAULT 1,
    mic_on INTEGER DEFAULT 1,
    latest_transcript TEXT,
    joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (room_id) REFERENCES rooms(room_id)
);

CREATE TABLE IF NOT EXISTS performance_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT,
    topic_title TEXT NOT NULL,
    room_id TEXT,
    overall_score INTEGER,
    speech_model TEXT,
    pose_model TEXT,
    raw_feedback_json TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

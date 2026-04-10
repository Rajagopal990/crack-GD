CREATE DATABASE IF NOT EXISTS crack_gd;
USE crack_gd;

CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(150) UNIQUE NOT NULL,
    password VARCHAR(255) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    avatar VARCHAR(10) DEFAULT '?',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS gd_sessions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NULL,
    topic_title VARCHAR(255) NOT NULL,
    transcript LONGTEXT,
    overall_score INT,
    feedback_json LONGTEXT,
    room_id VARCHAR(20),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS rooms (
    id INT AUTO_INCREMENT PRIMARY KEY,
    room_id VARCHAR(20) UNIQUE NOT NULL,
    topic VARCHAR(255) NOT NULL,
    duration INT NOT NULL,
    host_name VARCHAR(120) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'waiting',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS room_participants (
    id INT AUTO_INCREMENT PRIMARY KEY,
    room_id VARCHAR(20) NOT NULL,
    participant_name VARCHAR(120) NOT NULL,
    is_host TINYINT NOT NULL DEFAULT 0,
    socket_id VARCHAR(120),
    camera_on TINYINT NOT NULL DEFAULT 1,
    mic_on TINYINT NOT NULL DEFAULT 1,
    latest_transcript LONGTEXT,
    joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (room_id) REFERENCES rooms(room_id)
);

CREATE TABLE IF NOT EXISTS performance_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(120),
    topic_title VARCHAR(255) NOT NULL,
    room_id VARCHAR(20),
    overall_score INT,
    speech_model VARCHAR(120),
    pose_model VARCHAR(120),
    raw_feedback_json LONGTEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

# Crack GD 2.0 - AI Group Discussion Practice Platform

This version adds a Zoom-like room screen, online room presence with Socket.IO, browser/WebRTC multi-user connection, MySQL support, Excel export for login details, room topics, performance logs, and room members, plus Gemini-powered AI mentor chat and AI topic generation.

## What is included
- Practice with AI flow
- Connect with People flow
- Create Room / Join Room flow
- Zoom-style meeting UI with participant tiles
- Real-time room presence using Flask-SocketIO
- WebRTC mesh signaling for browser-to-browser media
- AI feedback page
- Gemini AI mentor chatbot on the Home page
- Gemini AI topic generation on Create Room
- MySQL or SQLite storage
- Excel export of important project data
- Whisper offline chunk transcription for speech-to-text
- YOLOv8 pose hook for snapshot body-language analysis
- MediaPipe pose fallback

## Important honesty note
This project includes the wiring and code structure for Whisper/Gemini transcription, Gemini feedback, YOLOv8 pose, WebRTC signaling, MySQL storage, and Excel export.

To make everything run end-to-end, you still need:
1. Python dependencies installed
2. Node dependencies installed
3. MySQL server running locally if you choose MySQL
4. FFmpeg installed locally (required by Whisper transcription)
5. Gemini API key if you want AI chatbot replies and AI-generated GD topics
6. Stable internet and deployment for true online multi-user access
7. TURN server if you want reliable connections across strict NAT/firewalls

## Folder overview
- `pages/` - frontend pages
- `services/` - frontend API services
- `server.py` - Flask + Socket.IO backend
- `database.sql` - SQLite schema
- `sql/mysql_schema.sql` - MySQL schema
- `exports/` - generated Excel files
- `training/` - notes and sample training assets

## Frontend setup
```bash
npm install
npm run dev
```
Frontend runs on Vite default port.

## Backend setup
Create a server env file from `.env.server.example`.

### Install Python packages
```bash
pip install -r requirements.txt
```

`requirements.txt` keeps NumPy on the 1.x line because the current `mediapipe`, `tensorflow`, and `matplotlib` wheels used by this backend are not compatible with NumPy 2.x in this setup.

### Run backend
```bash
python server.py
```


## Gemini AI setup
1. Copy `.env.server.example` to `.env`
2. Add your Gemini API key:
```env
GEMINI_API_KEY=your_google_ai_studio_key
GEMINI_MODEL=gemini-1.5-flash
```
3. Restart the Flask backend

Where Gemini is used:
- Home page mentor chatbot
- Create Room page topic generation

If no Gemini key is provided, the project automatically falls back to built-in mentor tips and a local topic list.

## MySQL setup
Use the values below in your env file if you want to use your local MySQL setup:
- host: `127.0.0.1`
- port: `3306`
- user: `root`
- password: `dharanai@2007`
- database: `crack_gd`

The backend initializes tables automatically from `sql/mysql_schema.sql`.

## SQLite setup
If you want a simpler local run, set:
```env
DB_TYPE=sqlite
```
Then the backend uses `database.sql` and creates `crack_gd.db`.

## How to connect people using this project
### Local testing on multiple devices
1. Run backend on a laptop using `python server.py`
2. Find your laptop IP address
3. Optional: in frontend `.env.local`, set:
```env
VITE_API_BASE_URL=http://YOUR_LAPTOP_IP:5000
```
The frontend now auto-targets `http(s)://<current-hostname>:5000`, so you only need `VITE_API_BASE_URL` when you want to force a different backend address.
4. Start frontend with `npm run dev`
5. Open the frontend URL from other laptops/phones on the same Wi-Fi
6. Create a room on one device
7. Join the room from another device using the room ID

### Online testing
For real online access across different networks, deploy:
- Frontend: Vercel / Netlify / Render static
- Backend: Render / Railway / EC2 / DigitalOcean
- Database: MySQL cloud or hosted MySQL
- TURN server: Coturn or a managed WebRTC relay

Without a TURN server, some users may not connect with video/audio depending on network restrictions.

## Data stored in SQL and Excel
The project stores and exports:
- login details
- room topic
- room duration
- room host
- room members
- participant camera/mic state
- performance logs
- feedback model details

Use the feedback page or open `/api/export/excel` to download an Excel export.

## Models used
### 1. Speech
- Browser SpeechRecognition fallback
- Whisper offline transcription via `/api/transcribe_chunk` (Gemini optional fallback)
- Gemini can help generate cleaner prompts and coaching suggestions around transcript-driven feedback

### 2. NLP / feedback
- Gemini-based feedback generation for grammar, clarity, structure, and improvement suggestions
- WPM, filler-word, and sentence metrics passed into the AI evaluator for better coaching

### 3. Video analytics
- YOLOv8 pose integration hook using `yolov8n-pose.pt`
- MediaPipe pose fallback

## Limits
- WebRTC is mesh-based here, so 3 to 6 people per room is practical
- For larger rooms, use an SFU such as Mediasoup, Janus, or Jitsi
- YOLOv8 pose requires model weights and dependency installation

## API endpoints added for AI
- `POST /api/mentor-chat` - Gemini mentor chatbot
- `GET /api/topics/random` - Gemini topic generation with fallback
- `GET /api/models/info` - models and configuration status

## Testing checklist
- Signup and login
- Create AI room
- Create people room
- Join by room ID
- Camera/mic toggle
- Copy room ID
- Multi-device join
- Feedback generation
- Excel export

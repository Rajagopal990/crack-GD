import React, { useEffect, useState } from 'react';
import { HashRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Login from './pages/Login';
import Signup from './pages/Signup';
import ForgotPassword from './pages/ForgotPassword';
import Welcome from './pages/Welcome';
import Home from './pages/Home';
import CreateRoom from './pages/CreateRoom';
import SoloMeeting from './pages/SoloMeeting';
import PeopleMeeting from './pages/PeopleMeeting';
import Feedback from './pages/Feedback';
import ModeSelection from './pages/ModeSelection';
import PeopleRoom from './pages/PeopleRoom';
import JoinRoom from './pages/JoinRoom';
import Lobby from './pages/Lobby';
import { GDResult, RoomConfig, RoomInfo, User } from './types';

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [lastGDResult, setLastGDResult] = useState<GDResult | null>(null);
  const [roomConfig, setRoomConfig] = useState<RoomConfig | null>(null);
  const [activeRoom, setActiveRoom] = useState<RoomInfo | null>(null);

  useEffect(() => {
    const savedUser = window.localStorage.getItem('crack-gd-user');
    if (savedUser) {
      try {
        setUser(JSON.parse(savedUser));
      } catch {
        window.localStorage.removeItem('crack-gd-user');
      }
    }
  }, []);

  const handleLogin = (userData: User) => {
    setUser(userData);
    window.localStorage.setItem('crack-gd-user', JSON.stringify(userData));
  };
  const handleRoomPrepared = (config: RoomConfig, room?: RoomInfo | null) => {
    setRoomConfig(config);
    setActiveRoom(room || null);
  };
  const handleGDComplete = (result: GDResult) => setLastGDResult(result);
  const handleJoinRoom = (room: RoomInfo, participantName: string) => {
    setActiveRoom(room);
    setRoomConfig({
      title: room.topic,
      duration: room.duration,
      participantName,
      mode: 'people',
    });
  };

  return (
    <Router>
      <Routes>
        <Route path="/login" element={<Login onLogin={handleLogin} />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/welcome" element={user ? <Welcome name={user.name} /> : <Navigate to="/login" />} />
        <Route path="/home" element={user ? <Home /> : <Navigate to="/login" />} />
        <Route path="/mode-selection" element={user ? <ModeSelection /> : <Navigate to="/login" />} />
        <Route path="/people-room" element={user ? <PeopleRoom /> : <Navigate to="/login" />} />
        <Route path="/join-room" element={user ? <JoinRoom user={user} onJoinRoom={handleJoinRoom} /> : <Navigate to="/login" />} />
        <Route
          path="/create-room"
          element={user ? <CreateRoom user={user} onRoomPrepared={handleRoomPrepared} /> : <Navigate to="/login" />}
        />
        <Route
          path="/lobby"
          element={user ? <Lobby /> : <Navigate to="/login" />}
        />
        <Route
          path="/solo-meeting"
          element={roomConfig ? <SoloMeeting config={roomConfig} onComplete={handleGDComplete} /> : <Navigate to="/mode-selection" />}
        />
        <Route
          path="/people-meeting"
          element={roomConfig ? <PeopleMeeting config={roomConfig} room={activeRoom} onComplete={handleGDComplete} /> : <Navigate to="/mode-selection" />}
        />
        <Route path="/feedback" element={lastGDResult && user ? <Feedback result={lastGDResult} user={user} /> : <Navigate to="/home" />} />
        <Route path="/" element={<Navigate to="/login" />} />
      </Routes>
    </Router>
  );
};

export default App;

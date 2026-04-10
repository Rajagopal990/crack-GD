import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Users, Search } from 'lucide-react';
import { RoomInfo, User } from '../types';
import { roomService } from '../services/roomService';

interface JoinRoomProps {
  user: User;
  onJoinRoom: (room: RoomInfo, participantName: string) => void;
}

const JoinRoom: React.FC<JoinRoomProps> = ({ user, onJoinRoom }) => {
  const [searchParams] = useSearchParams();
  const [roomId, setRoomId] = useState('');
  const [participantName, setParticipantName] = useState(user.name || '');
  const [rooms, setRooms] = useState<RoomInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [joiningId, setJoiningId] = useState('');
  const navigate = useNavigate();

  const loadRooms = async () => {
    try {
      const data = await roomService.getAvailableRooms();
      setRooms(data);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRooms();
  }, []);

  useEffect(() => {
    const roomIdFromUrl = searchParams.get('roomId');
    if (roomIdFromUrl) {
      setRoomId(roomIdFromUrl.toUpperCase());
    }
  }, [searchParams]);

  const joinById = async (selectedRoomId: string) => {
    if (!selectedRoomId.trim()) {
      alert('Please enter a room ID.');
      return;
    }
    if (!participantName.trim()) {
      alert('Please enter your name.');
      return;
    }

    try {
      setJoiningId(selectedRoomId);
      const room = await roomService.joinRoom({ roomId: selectedRoomId.trim(), participantName: participantName.trim() });
      const config = {
        title: room.topic,
        duration: room.duration,
        participantName: participantName.trim(),
        mode: 'people' as const,
      };
      onJoinRoom(room, participantName.trim());
      navigate('/people-meeting', { state: { room, config, initialCamera: true, initialMic: true } });
    } catch (error: any) {
      alert(error.message || 'Unable to join room');
    } finally {
      setJoiningId('');
    }
  };

  return (
    <div className="min-h-screen gradient-bg px-6 py-10">
      <div className="max-w-6xl mx-auto">
        <button
          onClick={() => navigate('/people-room')}
          className="mb-8 inline-flex items-center gap-2 text-gray-700 font-semibold hover:text-black"
        >
          <ArrowLeft size={20} /> Back
        </button>

        <div className="grid lg:grid-cols-[380px_1fr] gap-8">
          <div className="bg-white border-2 border-black rounded-3xl p-8 shadow-lg h-fit">
            <h1 className="text-3xl font-black mb-6">Join Room</h1>
            <label className="block font-semibold mb-2">Your Name</label>
            <input
              value={participantName}
              onChange={(e) => setParticipantName(e.target.value)}
              className="w-full border rounded-xl px-4 py-3 mb-5"
              placeholder="Enter your name"
            />

            <label className="block font-semibold mb-2">Room ID</label>
            <input
              value={roomId}
              onChange={(e) => setRoomId(e.target.value.toUpperCase())}
              className="w-full border rounded-xl px-4 py-3 mb-4 uppercase"
              placeholder="Enter room ID"
            />
            <button
              onClick={() => joinById(roomId)}
              disabled={!!joiningId}
              className="w-full bg-blue-600 text-white font-bold rounded-2xl py-4 hover:bg-blue-700 transition"
            >
              {joiningId === roomId && roomId ? 'Joining...' : 'Join using Room ID'}
            </button>
          </div>

          <div className="bg-white border-2 border-black rounded-3xl p-8 shadow-lg">
            <div className="flex items-center justify-between mb-6 gap-4">
              <div>
                <h2 className="text-3xl font-black">Available Rooms</h2>
                <p className="text-gray-500">Join any online waiting room below.</p>
              </div>
              <button onClick={loadRooms} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border font-semibold">
                <Search size={18} /> Refresh
              </button>
            </div>

            {loading ? (
              <p className="text-gray-500">Loading rooms...</p>
            ) : rooms.length === 0 ? (
              <div className="text-center py-16 text-gray-500">
                <Users size={42} className="mx-auto mb-3" />
                <p>No waiting rooms available now.</p>
              </div>
            ) : (
              <div className="space-y-5">
                {rooms.map((room) => (
                  (() => {
                    const participantCount = room.participants?.length || 0;
                    const isFull = participantCount >= 15;
                    return (
                  <div key={room.roomId} className="border-2 rounded-2xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                    <div>
                      <h3 className="text-xl font-black">{room.topic}</h3>
                      <p className="text-sm text-gray-500 mt-1">Room ID: <span className="font-bold text-black">{room.roomId}</span></p>
                      <p className="text-sm text-gray-600 mt-1">Host: {room.hostName} | Duration: {room.duration} min</p>
                      <p className="text-sm text-gray-600">Participants: {participantCount}/15</p>
                      <p className="text-sm text-gray-600">{participantCount >= 2 ? 'Meeting is live and open to join instantly.' : 'Waiting for one more participant to activate.'}</p>
                    </div>
                    <button
                      onClick={() => joinById(room.roomId)}
                      disabled={joiningId === room.roomId || isFull}
                      className={`px-6 py-3 rounded-xl text-white font-bold ${isFull ? 'bg-gray-400 cursor-not-allowed' : 'bg-purple-600'}`}
                    >
                      {isFull ? 'Room Full' : joiningId === room.roomId ? 'Joining...' : 'Join Room'}
                    </button>
                  </div>
                    );
                  })()
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default JoinRoom;

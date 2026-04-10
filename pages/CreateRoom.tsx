import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Sparkles, Users, Bot } from 'lucide-react';
import { generateRandomTopic } from '../services/geminiService';
import { roomService } from '../services/roomService';
import { RoomInfo, User } from '../types';

interface CreateRoomProps {
  user: User;
  onRoomPrepared: (config: { title: string; duration: number; participantName?: string; mode?: 'ai' | 'people' }, room?: RoomInfo | null) => void;
}

const CreateRoom: React.FC<CreateRoomProps> = ({ user, onRoomPrepared }) => {
  const [searchParams] = useSearchParams();
  const mode = useMemo(() => (searchParams.get('mode') === 'people' ? 'people' : 'ai'), [searchParams]);
  const [name, setName] = useState(user.name || '');
  const [duration, setDuration] = useState(2);
  const [title, setTitle] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const navigate = useNavigate();

  const handleAIDuration = async () => {
    setIsGenerating(true);
    try {
      const topic = await generateRandomTopic();
      setTitle(topic);
    } catch (e) {
      alert('Failed to generate topic.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      alert('Please provide a title or use AI to generate one.');
      return;
    }
    if (!name.trim()) {
      alert('Please enter your name.');
      return;
    }

    setIsCreating(true);
    try {
      if (mode === 'people') {
        const room = await roomService.createRoom({
          topic: title.trim(),
          duration,
          hostName: name.trim(),
        });
        const config: { title: string; duration: number; participantName: string; mode: 'people' } = {
          title: room.topic,
          duration: room.duration,
          participantName: name.trim(),
          mode: 'people',
        };
        onRoomPrepared(config, room);
        navigate('/people-meeting', { state: { room, config, initialCamera: true, initialMic: true } });
      } else {
        const config: { title: string; duration: number; participantName: string; mode: 'ai' } = {
          title: title.trim(),
          duration,
          participantName: name.trim(),
          mode: 'ai',
        };
        onRoomPrepared(config, null);
        navigate('/solo-meeting'); // Solo meeting doesn't necessarily need a lobby unless requested
      }
    } catch (error: any) {
      alert(error.message || 'Unable to create room');
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="min-h-screen gradient-bg flex items-center justify-center p-4">
      <div className="bg-white w-full max-w-5xl rounded-3xl shadow-2xl p-10 flex flex-col">
        <div className="flex items-center justify-between gap-4 mb-10">
          <h1 className="text-4xl font-bold">
            {mode === 'people' ? (
              <>
                <span className="text-purple-600">Create</span> <span className="text-blue-500">Room</span>
              </>
            ) : (
              <>
                <span className="text-purple-600">CRACK</span> <span className="text-blue-500">GD</span>
              </>
            )}
          </h1>
          <div className={`px-5 py-2 rounded-full font-bold text-sm uppercase tracking-widest ${mode === 'people' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'}`}>
            {mode === 'people' ? 'Connect with People' : 'Practice with AI'}
          </div>
        </div>

        <div className="flex flex-col md:flex-row gap-10">
          <div className="flex-1 bg-white/50 p-6 rounded-2xl border border-gray-100 shadow-sm">
            <div className="mb-10">
              <label className="block text-lg font-semibold mb-3">Enter Your Name :</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name...."
                className="w-full px-4 py-2 border rounded-xl outline-none focus:ring-2 focus:ring-blue-100"
              />
            </div>
            <div className="text-center mt-10">
              <div className="w-32 h-32 mx-auto mb-4 rounded-full bg-gray-50 border flex items-center justify-center">
                {mode === 'people' ? <Users className="text-purple-600" size={54} /> : <Bot className="text-blue-600" size={54} />}
              </div>
              <p className="font-semibold text-gray-600">{mode === 'people' ? 'Online group room session' : 'AI practice session'}</p>
            </div>
          </div>

          <div className="flex-1 bg-white/50 p-6 rounded-2xl border border-gray-100 shadow-sm">
            <h3 className="text-xl font-bold underline mb-6">Durations :</h3>
            <div className="space-y-3">
              {[2, 5, 10, 15, 20].map((d) => (
                <label
                  key={d}
                  className={`flex items-center p-3 border-2 rounded-xl cursor-pointer transition ${
                    duration === d ? 'bg-blue-50 border-blue-400' : 'bg-gray-50 border-transparent hover:bg-gray-100'
                  }`}
                >
                  <input
                    type="radio"
                    className="hidden"
                    name="duration"
                    value={d}
                    checked={duration === d}
                    onChange={() => setDuration(d)}
                  />
                  <span className={`text-lg ${duration === d ? 'text-blue-600 font-bold' : 'text-gray-600'}`}>
                    {d} min
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex-1 bg-white/50 p-6 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between">
            <div>
              <label className="block text-lg font-semibold mb-3">Title :</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Enter your title....."
                className="w-full px-4 py-2 border rounded-xl outline-none focus:ring-2 focus:ring-blue-100 mb-4"
              />
              <p className="text-center text-gray-400 my-2">or</p>
              <button
                onClick={handleAIDuration}
                disabled={isGenerating}
                className="w-full flex items-center justify-center gap-2 text-blue-500 font-medium hover:underline py-2"
              >
                <Sparkles size={18} /> {isGenerating ? 'Generating...' : 'Choose with AI (title)'}
              </button>
            </div>

            <button
              onClick={handleSubmit}
              disabled={isCreating}
              className="mt-10 w-full py-4 bg-gradient-to-r from-blue-400 to-blue-600 text-white rounded-2xl font-bold text-xl shadow-lg hover:scale-105 transition"
            >
              {isCreating ? 'Preparing...' : mode === 'people' ? 'Create Online Room' : 'Create Room'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CreateRoom;

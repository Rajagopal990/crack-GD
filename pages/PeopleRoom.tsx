import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, PlusCircle, LogIn } from 'lucide-react';

const PeopleRoom: React.FC = () => {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-white px-6 py-10">
      <div className="max-w-5xl mx-auto">
        <button
          onClick={() => navigate('/mode-selection')}
          className="mb-8 inline-flex items-center gap-2 text-gray-700 font-semibold hover:text-black"
        >
          <ArrowLeft size={20} /> Back
        </button>

        <div className="text-center mb-12">
          <h1 className="text-5xl font-black">Connect with <span className="text-blue-600">People</span></h1>
          <p className="text-lg text-gray-500 mt-4">Choose whether you want to host a new room or join an existing one.</p>
        </div>

        <div className="grid md:grid-cols-2 gap-8">
          <button
            onClick={() => navigate('/create-room?mode=people')}
            className="text-left bg-blue-50 border-2 border-blue-200 rounded-3xl p-8 shadow-lg hover:-translate-y-1 transition"
          >
            <PlusCircle className="text-blue-600 mb-5" size={40} />
            <h2 className="text-3xl font-black mb-3">Create Room</h2>
            <p className="text-gray-700 text-lg">Use the same room details as the create room page, get a room ID, and invite others online.</p>
          </button>

          <button
            onClick={() => navigate('/join-room')}
            className="text-left bg-purple-50 border-2 border-purple-200 rounded-3xl p-8 shadow-lg hover:-translate-y-1 transition"
          >
            <LogIn className="text-purple-600 mb-5" size={40} />
            <h2 className="text-3xl font-black mb-3">Join Room</h2>
            <p className="text-gray-700 text-lg">Enter a room ID manually or choose from available rooms and join the discussion instantly.</p>
          </button>
        </div>
      </div>
    </div>
  );
};

export default PeopleRoom;

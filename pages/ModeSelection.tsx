import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot, Users, ArrowLeft } from 'lucide-react';

const cardBase = 'bg-white border-2 border-black rounded-3xl p-8 shadow-xl hover:-translate-y-1 transition cursor-pointer';

const ModeSelection: React.FC = () => {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen gradient-bg px-6 py-10">
      <div className="max-w-6xl mx-auto">
        <button
          onClick={() => navigate('/home')}
          className="mb-8 inline-flex items-center gap-2 text-gray-700 font-semibold hover:text-black"
        >
          <ArrowLeft size={20} /> Back
        </button>

        <div className="text-center mb-12">
          <h1 className="text-5xl font-black text-black">Choose Your <span className="text-blue-600">Practice Mode</span></h1>
          <p className="mt-4 text-lg text-gray-600 max-w-2xl mx-auto">
            Practice solo with AI or connect with other people in an online room and get feedback after the discussion.
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-8">
          <div className={cardBase} onClick={() => navigate('/create-room?mode=ai')}>
            <div className="w-16 h-16 rounded-2xl bg-blue-50 flex items-center justify-center mb-6">
              <Bot className="text-blue-600" size={34} />
            </div>
            <h2 className="text-3xl font-black mb-3">Practice with AI</h2>
            <p className="text-gray-600 text-lg leading-relaxed mb-6">
              Generate a topic, speak with your camera and microphone, and get instant AI-based GD feedback.
            </p>
            <div className="text-blue-600 font-bold text-lg">Go to Create Room -&gt;</div>
          </div>

          <div className={cardBase} onClick={() => navigate('/people-room')}>
            <div className="w-16 h-16 rounded-2xl bg-purple-50 flex items-center justify-center mb-6">
              <Users className="text-purple-600" size={34} />
            </div>
            <h2 className="text-3xl font-black mb-3">Connect with People</h2>
            <p className="text-gray-600 text-lg leading-relaxed mb-6">
              Create an online room or join an existing room using a room ID, then conduct the GD session with participants.
            </p>
            <div className="text-purple-600 font-bold text-lg">Open people rooms -&gt;</div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ModeSelection;

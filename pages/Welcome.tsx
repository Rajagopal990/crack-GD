import React from 'react';
import { useNavigate } from 'react-router-dom';

const Welcome: React.FC<{ name: string }> = ({ name }) => {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-white relative overflow-hidden">
      <div className="absolute top-10 left-1/4 w-48 h-0.5 bg-gradient-to-r from-pink-300 to-cyan-300 rotate-45 opacity-30 animate-pulse"></div>
      <div className="absolute bottom-20 right-1/4 w-48 h-0.5 bg-gradient-to-r from-pink-300 to-cyan-300 rotate-45 opacity-30 animate-pulse delay-700"></div>
      <div className="absolute top-1/2 right-10 w-48 h-0.5 bg-gradient-to-r from-pink-300 to-cyan-300 rotate-45 opacity-30 animate-pulse delay-1000"></div>

      <h1 className="text-7xl font-bold gradient-text mb-4">Hello {name}!</h1>
      <p className="text-xl text-gray-500 mb-10 font-light">Good to see you here</p>

      <button
        onClick={() => navigate('/home')}
        className="px-10 py-3 rounded-full border-2 border-blue-400 text-blue-400 font-bold hover:bg-blue-400 hover:text-white hover:shadow-lg hover:shadow-blue-200 transition duration-300"
      >
        LET&apos;S START
      </button>

      <div className="absolute top-6 right-10 flex items-center gap-2">
        <div className="w-5 h-5 rounded-full bg-red-600"></div>
        <span className="font-semibold text-lg">CRACK GD</span>
      </div>
    </div>
  );
};

export default Welcome;

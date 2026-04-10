import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { userService } from '../services/userService';

const ForgotPassword: React.FC = () => {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const navigate = useNavigate();

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) {
      alert('Please enter your email');
      return;
    }

    setLoading(true);
    setMessage('');
    try {
      const result = await userService.forgotPassword(email);
      setMessage(result.message);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Error processing request');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-white">
      <div className="w-full max-w-sm text-center px-6">
        <h1 className="text-4xl font-bold gradient-text mb-2">Recover Account</h1>
        <p className="text-gray-500 mb-8 text-lg">We'll use AI to generate a new password</p>

        {message && (
          <div className={`p-4 mb-6 rounded-lg font-medium text-sm ${message.toLowerCase().includes('success') || message.toLowerCase().includes('emailed') || message.toLowerCase().includes('printed') ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
            {message}
          </div>
        )}

        <form onSubmit={handleReset} className="space-y-4">
          <input
            type="email"
            placeholder="Account Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full px-5 py-3 rounded-full border border-gray-300 focus:border-blue-400 outline-none transition"
            required
          />
          <button
            type="submit"
            disabled={loading}
            className={`w-full py-3 rounded-full border-2 border-blue-400 text-blue-400 font-semibold hover:bg-blue-400 hover:text-white transition duration-300 ${loading ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            {loading ? 'AI is Generating Password...' : 'Send Recovery Email'}
          </button>
        </form>

        <div className="mt-8 flex flex-col gap-3">
          <p className="text-gray-500">
            Remembered your password?{' '}
            <Link to="/login" className="text-purple-600 font-semibold hover:underline">Log in</Link>
          </p>
        </div>
      </div>
    </div>
  );
};

export default ForgotPassword;

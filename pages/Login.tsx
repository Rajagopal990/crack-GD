import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { userService } from '../services/userService';
import { User } from '../types';

interface LoginProps {
  onLogin: (user: User) => void;
}

const Login: React.FC<LoginProps> = ({ onLogin }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      alert('Please fill all fields');
      return;
    }

    setLoading(true);
    try {
      const result = await userService.login(email, password);
      if (result.success && result.user) {
        onLogin({ ...result.user, token: result.token || null });
        navigate('/welcome');
      } else {
        alert(result.message);
      }
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-white">
      <div className="w-full max-w-sm text-center px-6">
        <h1 className="text-5xl font-bold gradient-text mb-2">Hello Learners!</h1>
        <p className="text-gray-500 mb-8 text-lg">Log in to unlock your knowledge!</p>

        <form onSubmit={handleLogin} className="space-y-4">
          <input
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full px-5 py-3 rounded-full border border-gray-300 focus:border-blue-400 outline-none transition"
            required
          />
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-5 py-3 rounded-full border border-gray-300 focus:border-blue-400 outline-none transition"
            required
          />
          <button
            type="submit"
            disabled={loading}
            className={`w-full py-3 rounded-full border-2 border-blue-400 text-blue-400 font-semibold hover:bg-blue-400 hover:text-white transition duration-300 ${loading ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            {loading ? 'Checking Database...' : 'Click To Login!'}
          </button>
        </form>

        <div className="mt-8 flex flex-col gap-3">
          <p className="text-gray-500">
            Don&apos;t have an account?{' '}
            <Link to="/signup" className="text-purple-600 font-semibold hover:underline">Sign Up</Link>
          </p>
          <Link to="/forgot-password" className="text-sm text-gray-400 hover:underline">Forgot Password?</Link>
        </div>
      </div>
    </div>
  );
};

export default Login;

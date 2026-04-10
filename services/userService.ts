import { SessionHistoryResponse, User } from '../types';
import { request } from './api';

export const userService = {
  register: async (user: User & { password: string }): Promise<{ success: boolean; message: string }> => {
    return request<{ success: boolean; message: string }>('/api/signup', {
      method: 'POST',
      body: JSON.stringify(user),
    });
  },

  login: async (email: string, password: string): Promise<{ success: boolean; user?: User; token?: string | null; message: string }> => {
    return request<{ success: boolean; user?: User; token?: string | null; message: string }>('/api/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  saveSession: async (payload: {
    email?: string;
    title: string;
    transcript: string;
    overallScore: number;
    feedback: unknown;
    roomId?: string;
    roomMode?: 'ai' | 'people';
  }): Promise<{ success: boolean; message: string }> => {
    return request<{ success: boolean; message: string }>('/api/save-session', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getSessionHistory: async (email: string): Promise<SessionHistoryResponse> => {
    const data = await request<{ success: boolean; sessions: SessionHistoryResponse['sessions']; analytics: SessionHistoryResponse['analytics'] }>(
      `/api/users/${encodeURIComponent(email)}/sessions`
    );
    return {
      sessions: data.sessions,
      analytics: data.analytics,
    };
  },

  forgotPassword: async (email: string): Promise<{ success: boolean; message: string }> => {
    return request<{ success: boolean; message: string }>('/api/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },
};

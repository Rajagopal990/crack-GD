import { FeedbackData } from '../types';
import { request } from './api';

export const getGeminiChatResponse = async (
  message: string,
  context?: { title?: string; transcript?: string; feedback?: unknown },
) => {
  const data = await request<{ success: boolean; reply: string }>('/api/mentor-chat', {
    method: 'POST',
    body: JSON.stringify({ message, context }),
  });
  return data.reply;
};

export const generateRandomTopic = async () => {
  const data = await request<{ success: boolean; topic: string }>('/api/topics/random');
  return data.topic;
};

export const analyzeGDFeedback = async (
  transcript: string,
  snapshots: string[],
  duration: number,
  title: string,
): Promise<FeedbackData> => {
  const data = await request<{ success: boolean; feedback: FeedbackData }>('/api/analyze', {
    method: 'POST',
    body: JSON.stringify({ transcript, snapshots, duration, title }),
  });
  return data.feedback;
};

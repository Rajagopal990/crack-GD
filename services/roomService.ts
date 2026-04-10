import { request } from './api';
import { GroupInsights, ParticipantReport, RoomInfo } from '../types';

export const roomService = {
  getAvailableRooms: async (): Promise<RoomInfo[]> => {
    const data = await request<{ success: boolean; rooms: RoomInfo[] }>('/api/rooms');
    return data.rooms;
  },

  createRoom: async (payload: {
    topic: string;
    duration: number;
    hostName: string;
  }): Promise<RoomInfo> => {
    const data = await request<{ success: boolean; room: RoomInfo }>('/api/rooms', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return data.room;
  },

  joinRoom: async (payload: {
    roomId: string;
    participantName: string;
  }): Promise<RoomInfo> => {
    const data = await request<{ success: boolean; room: RoomInfo }>(`/api/rooms/${payload.roomId}/join`, {
      method: 'POST',
      body: JSON.stringify({ participantName: payload.participantName }),
    });
    return data.room;
  },

  getRoom: async (roomId: string): Promise<RoomInfo> => {
    const data = await request<{ success: boolean; room: RoomInfo }>(`/api/rooms/${roomId}`);
    return data.room;
  },

  updateStatus: async (roomId: string, status: 'waiting' | 'live' | 'completed'): Promise<RoomInfo> => {
    const data = await request<{ success: boolean; room: RoomInfo }>(`/api/rooms/${roomId}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
    return data.room;
  },

  updatePresence: async (roomId: string, participantName: string, cameraOn: boolean, micOn: boolean): Promise<RoomInfo> => {
    const data = await request<{ success: boolean; room: RoomInfo }>(`/api/rooms/${roomId}/presence`, {
      method: 'POST',
      body: JSON.stringify({ participantName, cameraOn, micOn }),
    });
    return data.room;
  },

  updateTranscript: async (roomId: string, participantName: string, transcript: string): Promise<void> => {
    await request<{ success: boolean }>(`/api/rooms/${roomId}/transcript`, {
      method: 'POST',
      body: JSON.stringify({ participantName, transcript }),
    });
  },

  getRoomFeedback: async (roomId: string): Promise<{ participantReports: ParticipantReport[]; averageSpeechScore: number; averagePerformanceScore: number; topic: string; groupInsights?: GroupInsights }> => {
    const data = await request<{ success: boolean; participantReports: ParticipantReport[]; averageSpeechScore: number; averagePerformanceScore?: number; topic: string; groupInsights?: GroupInsights }>(`/api/rooms/${roomId}/feedback`);
    return {
      participantReports: data.participantReports,
      averageSpeechScore: data.averageSpeechScore,
      averagePerformanceScore: data.averagePerformanceScore ?? data.averageSpeechScore,
      topic: data.topic,
      groupInsights: data.groupInsights,
    };
  },
};

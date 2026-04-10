export interface User {
  id?: number;
  email: string;
  name: string;
  token?: string | null;
}

export interface RoomConfig {
  title: string;
  duration: number;
  participantName?: string;
  mode?: 'ai' | 'people';
}

export interface GDResult {
  transcript: string;
  duration: number;
  title: string;
  snapshots: string[];
  audioRecordingUrl?: string;
  videoRecordingUrl?: string;
  audioRecordingMimeType?: string;
  videoRecordingMimeType?: string;
  startTime: number;
  endTime: number;
  roomId?: string;
  roomMode?: 'ai' | 'people';
}

export interface GrammarMatch {
  message: string;
  suggestion: string;
  excerpt?: string;
}

export interface FeedbackMetrics {
  wordCount: number;
  sentenceCount: number;
  fillerCount: number;
  wpm: number;
  uniqueWordRatio: number;
}

export interface AnalyticalBreakdown {
  topicRelevance: number;
  confidence: number;
  sentiment: number;
}

export interface ParameterScore {
  label: string;
  score: number;
  note: string;
}

export interface FillerStat {
  word: string;
  count: number;
}

export interface FeedbackInsights {
  clarityScore: number;
  confidenceScore: number;
  grammarScore: number;
  contentScore: number;
  pauseEstimate: number;
  repetitionWords: string[];
  fillerWordStats: FillerStat[];
  quickSummary: string;
  actionItems: string[];
  parameterScores: ParameterScore[];
}

export interface GroupRankingItem {
  name: string;
  overallScore: number;
  participationPercent: number;
  speakingTimeSeconds: number;
  engagementScore: number;
}

export interface GroupInsights {
  participantCount: number;
  averagePerformanceScore: number;
  averageParticipationPercent: number;
  topPerformer?: GroupRankingItem | null;
  leastActiveParticipant?: GroupRankingItem | null;
  ranking: GroupRankingItem[];
  comparisonSummary: string;
}

export interface SessionHistoryItem {
  title: string;
  createdAt: string;
  overallScore: number;
  bodyLanguageScore: number;
  voiceGrammarScore: number;
  clarityScore: number;
  confidenceScore: number;
  contentScore: number;
  roomMode?: 'ai' | 'people';
}

export interface SessionHistoryAnalytics {
  sessionCount: number;
  averageOverall: number;
  bestOverall: number;
  scoreTrend: 'improving' | 'stable' | 'needs-work';
  trendSummary: string;
  recommendedFocus: string[];
}

export interface FeedbackData {
  title?: string;
  bodyLanguageScore: number;
  voiceGrammarScore: number;
  overallScore: number;
  analyticalBreakdown?: AnalyticalBreakdown;
  feedbackInsights?: FeedbackInsights;
  groupInsights?: GroupInsights;
  contentAnalysis: string;
  placesToImprove: string;
  unwantedBehaviors: string[];
  strengths?: string[];
  bodyLanguageFindings?: string[];
  grammarMatches?: GrammarMatch[];
  metrics?: FeedbackMetrics;
  generatedAt?: string;
  modelsUsed?: Record<string, string>;
  participantReports?: ParticipantReport[];
  averageSpeechScore?: number;
  averagePerformanceScore?: number;
  bodyLanguageConfidence?: 'low' | 'medium' | 'high';
  reviewItems?: ReviewItem[];
  aiStatus?: 'ok' | 'fallback';
  aiNotice?: string | null;
}

export interface RoomParticipant {
  id?: number;
  roomId: string;
  name: string;
  joinedAt?: string;
  isHost?: boolean;
  socketId?: string;
  cameraOn?: boolean;
  micOn?: boolean;
  latestTranscript?: string;
  screenSharing?: boolean;
  connectionStatus?: 'joined' | 'left' | 'disconnected';
}

export interface RoomInfo {
  roomId: string;
  topic: string;
  duration: number;
  hostName: string;
  status: 'waiting' | 'live' | 'completed';
  createdAt?: string;
  participants?: RoomParticipant[];
}

export interface ParticipantReport {
  name: string;
  hasTranscript: boolean;
  speechScore: number;
  overallScore: number;
  voiceGrammarScore: number;
  speakingTimeSeconds?: number;
  participationPercent?: number;
  engagementScore?: number;
  scoreBreakdown?: AnalyticalBreakdown;
  scoreModel?: string;
  strengths: string[];
  improvements: string[];
  contentAnalysis?: string;
  metrics: FeedbackMetrics;
}

export interface SessionHistoryResponse {
  sessions: SessionHistoryItem[];
  analytics: SessionHistoryAnalytics;
}

export interface ReviewItem {
  frame: number;
  reason: string;
  confidence: number;
}

export interface RemotePeer {
  socketId: string;
  name: string;
  stream?: MediaStream;
  isHost?: boolean;
  cameraOn?: boolean;
  micOn?: boolean;
  screenSharing?: boolean;
  connectionStatus?: 'joined' | 'left' | 'disconnected';
}

export enum RoomDuration {
  TWO = 2,
  FIVE = 5,
  TEN = 10,
  FIFTEEN = 15,
  TWENTY = 20
}

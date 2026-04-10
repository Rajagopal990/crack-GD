import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft, BadgeCheck, Bot, CameraOff, FileWarning, Loader2, Send, TrendingUp, Trophy, Users } from 'lucide-react';
import { FeedbackData, GDResult, GroupRankingItem, ParticipantReport, SessionHistoryResponse, User } from '../types';
import { analyzeGDFeedback, getGeminiChatResponse } from '../services/geminiService';
import { userService } from '../services/userService';
import { roomService } from '../services/roomService';

interface FeedbackProps {
  result: GDResult;
  user: User;
}

const ScoreCard: React.FC<{ label: string; score: number; accent?: string; helper?: string }> = ({ label, score, accent = 'text-black', helper }) => (
  <div className="bg-white p-7 border-2 border-black rounded-3xl text-center shadow-lg">
    <p className="text-xs font-bold text-gray-400 mb-2 uppercase tracking-widest">{label}</p>
    <div className={`text-5xl md:text-6xl font-black ${accent}`}>{score}%</div>
    {helper && <p className="text-xs text-gray-500 mt-3">{helper}</p>}
  </div>
);

const ProgressMetric: React.FC<{ label: string; score: number; note?: string; color?: string }> = ({ label, score, note, color = 'bg-blue-600' }) => (
  <div className="rounded-2xl border border-gray-200 bg-gray-50 p-4">
    <div className="flex items-center justify-between gap-3 mb-2">
      <p className="text-sm font-bold uppercase tracking-wide text-gray-600">{label}</p>
      <p className="text-lg font-black text-black">{score}%</p>
    </div>
    <div className="h-3 rounded-full bg-gray-200 overflow-hidden">
      <div className={`h-full ${color}`} style={{ width: `${Math.max(0, Math.min(score, 100))}%` }} />
    </div>
    {note && <p className="text-xs text-gray-500 mt-2">{note}</p>}
  </div>
);

const RankingRow: React.FC<{ item: GroupRankingItem; index: number }> = ({ item, index }) => (
  <div className="border rounded-2xl p-4 bg-gray-50">
    <div className="flex items-center justify-between gap-3 mb-2">
      <div>
        <p className="font-semibold text-black">{index + 1}. {item.name}</p>
        <p className="text-xs text-gray-500">Participation {item.participationPercent}% | Speaking time {item.speakingTimeSeconds}s</p>
      </div>
      <p className="text-sm font-bold text-blue-600">{item.overallScore}% overall</p>
    </div>
    <div className="grid grid-cols-2 gap-3 text-sm text-gray-700">
      <div>Engagement: <span className="font-semibold text-black">{item.engagementScore}%</span></div>
      <div>Contribution share: <span className="font-semibold text-black">{item.participationPercent}%</span></div>
    </div>
  </div>
);

const toneByScore = (score: number) => score >= 75 ? 'Strong' : score >= 55 ? 'Good' : score >= 35 ? 'Needs Work' : 'Low';
const formatDate = (value?: string) => {
  if (!value) return 'Recent';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Recent' : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

const Feedback: React.FC<FeedbackProps> = ({ result, user }) => {
  const [feedback, setFeedback] = useState<FeedbackData | null>(null);
  const [historyData, setHistoryData] = useState<SessionHistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [chatMessages, setChatMessages] = useState<Array<{ sender: 'user' | 'bot'; text: string }>>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const navigate = useNavigate();

  const transcriptText = result.transcript?.trim() || 'No transcript captured for this session.';
  const grammarMatches = feedback?.grammarMatches || [];

  const highlightedTranscript = useMemo(() => {
    if (!result.transcript?.trim()) return [{ text: transcriptText, flagged: false }];
    const matches = grammarMatches.map((item) => item.excerpt?.trim()).filter((item): item is string => Boolean(item)).sort((a, b) => b.length - a.length);
    if (!matches.length) return [{ text: transcriptText, flagged: false }];
    const lowerTranscript = transcriptText.toLowerCase();
    const segments: Array<{ text: string; flagged: boolean }> = [];
    let cursor = 0;
    while (cursor < transcriptText.length) {
      let foundIndex = -1;
      let foundMatch = '';
      for (const match of matches) {
        const index = lowerTranscript.indexOf(match.toLowerCase(), cursor);
        if (index !== -1 && (foundIndex === -1 || index < foundIndex)) {
          foundIndex = index;
          foundMatch = transcriptText.slice(index, index + match.length);
        }
      }
      if (foundIndex === -1) {
        segments.push({ text: transcriptText.slice(cursor), flagged: false });
        break;
      }
      if (foundIndex > cursor) segments.push({ text: transcriptText.slice(cursor, foundIndex), flagged: false });
      segments.push({ text: foundMatch, flagged: true });
      cursor = foundIndex + foundMatch.length;
    }
    return segments;
  }, [grammarMatches, result.transcript, transcriptText]);

  useEffect(() => {
    let cancelled = false;
    const persistAndLoadHistory = async (data: FeedbackData) => {
      try {
        await userService.saveSession({
          email: user.email,
          title: result.title,
          transcript: result.transcript,
          overallScore: data.overallScore,
          feedback: data,
          roomId: result.roomId,
          roomMode: result.roomMode,
        });
        const sessionHistory = await userService.getSessionHistory(user.email);
        if (!cancelled) setHistoryData(sessionHistory);
      } catch (error) {
        console.error('Save/history error', error);
      }
    };

    const fetchAnalysis = async () => {
      try {
        const data = await analyzeGDFeedback(result.transcript, result.snapshots, result.duration, result.title);
        if (result.roomMode === 'people' && result.roomId) {
          try {
            const roomData = await roomService.getRoomFeedback(result.roomId);
            data.participantReports = roomData.participantReports;
            data.averageSpeechScore = roomData.averageSpeechScore;
            data.averagePerformanceScore = roomData.averagePerformanceScore;
            data.groupInsights = roomData.groupInsights;
          } catch (roomError) {
            console.error('Room feedback error', roomError);
          }
        }
        if (!cancelled) {
          setFeedback(data);
          setLoading(false);
        }
        persistAndLoadHistory(data);
      } catch (error) {
        console.error('Feedback error', error);
        if (!cancelled) setLoading(false);
      }
    };
    fetchAnalysis();
    return () => { cancelled = true; };
  }, [result, user.email]);

  const handleAskCoach = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const message = chatInput.trim();
    if (!message || !feedback || chatLoading) return;
    setChatMessages((prev) => [...prev, { sender: 'user', text: message }]);
    setChatInput('');
    setChatLoading(true);
    try {
      const reply = await getGeminiChatResponse(message, { title: result.title, transcript: result.transcript, feedback });
      setChatMessages((prev) => [...prev, { sender: 'bot', text: reply }]);
    } catch {
      setChatMessages((prev) => [...prev, { sender: 'bot', text: 'I could not answer right now. Please try again in a moment.' }]);
    } finally {
      setChatLoading(false);
    }
  };

  if (loading) {
    return <div className="min-h-screen flex flex-col items-center justify-center bg-white"><Loader2 className="w-16 h-16 text-blue-600 animate-spin mb-4" /><h2 className="text-2xl font-black text-black uppercase tracking-widest">AI Analysis in Progress</h2><p className="text-gray-400 mt-2">Reading your transcript and reviewing snapshots...</p></div>;
  }

  if (!feedback) {
    return <div className="min-h-screen flex items-center justify-center bg-white p-6"><div className="max-w-xl text-center border-2 border-black rounded-3xl p-10 shadow-lg"><h2 className="text-3xl font-black mb-3">Analysis failed</h2><p className="text-gray-600 mb-6">The session could not be analyzed. Please try again after starting the backend server.</p><button onClick={() => navigate('/create-room')} className="bg-black text-white px-10 py-4 rounded-2xl font-bold">Practice Again</button></div></div>;
  }

  const insights = feedback.feedbackInsights;
  const strengths = feedback.strengths || [];

  return (
    <div className="min-h-screen bg-gray-50 p-6 md:p-12">
      <div className="max-w-7xl mx-auto space-y-10">
        <div className="flex justify-between items-center border-b-2 border-black pb-6">
          <div><h1 className="text-5xl font-black text-black">GD <span className="text-blue-600">REPORT</span></h1><p className="text-gray-500 mt-2">Topic: {result.title}</p></div>
          <button onClick={() => navigate('/home')} className="flex items-center gap-2 font-bold text-gray-500 hover:text-black transition"><ArrowLeft size={20} /> EXIT TO HOME</button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <ScoreCard label="Body Language" score={feedback.bodyLanguageScore} helper={toneByScore(feedback.bodyLanguageScore)} />
          <ScoreCard label="Grammar & Tone" score={feedback.voiceGrammarScore} helper={toneByScore(feedback.voiceGrammarScore)} />
          <ScoreCard label="Overall Performance" score={feedback.overallScore} accent="text-blue-600" helper={toneByScore(feedback.overallScore)} />
        </div>

        {insights && <div className="bg-white border-2 border-black rounded-3xl p-8 shadow-md"><div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between mb-6"><div><h3 className="text-xl font-bold uppercase tracking-widest">Quick Summary</h3><p className="text-sm text-gray-500 mt-2">{insights.quickSummary}</p></div><div className="rounded-2xl bg-blue-50 border border-blue-200 px-4 py-3 text-sm text-blue-900 font-semibold">Estimated pauses: {insights.pauseEstimate}</div></div><div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">{insights.parameterScores.map((item, index) => <ProgressMetric key={`${item.label}-${index}`} label={item.label} score={item.score} note={item.note} color={index === 0 ? 'bg-blue-600' : index === 1 ? 'bg-emerald-600' : index === 2 ? 'bg-amber-500' : 'bg-violet-600'} />)}</div></div>}

        <div className="grid grid-cols-1 lg:grid-cols-[1.1fr_0.9fr] gap-8">
          <div className="space-y-8">
            {feedback.metrics && <div className="bg-white border-2 border-black rounded-3xl p-8 shadow-md"><h3 className="text-xl font-bold mb-4 uppercase tracking-widest">Speech Metrics</h3><div className="grid grid-cols-2 gap-4 text-black font-semibold"><div>Words: {feedback.metrics.wordCount}</div><div>Sentences: {feedback.metrics.sentenceCount}</div><div>Fillers: {feedback.metrics.fillerCount}</div><div>WPM: {feedback.metrics.wpm}</div></div></div>}

            <div className="bg-white border-2 border-black rounded-3xl overflow-hidden shadow-md"><div className="bg-black text-white px-8 py-4 font-bold uppercase tracking-widest">Snapshot Review</div><div className="p-6">{result.snapshots.length > 0 ? <div className="grid grid-cols-2 gap-4">{result.snapshots.slice(-4).map((src, i) => <div key={i} className="aspect-video bg-black rounded-xl overflow-hidden border-2 border-gray-100"><img src={src} alt={`Snapshot ${i}`} className="w-full h-full object-cover" /></div>)}</div> : <div className="flex flex-col items-center justify-center py-10 text-gray-400"><CameraOff size={40} className="mb-2" /><p className="italic">No screenshots captured.</p></div>}</div></div>

            {feedback.unwantedBehaviors && feedback.unwantedBehaviors.length > 0 && <div className="bg-white border-2 border-red-600 rounded-3xl p-8 shadow-md"><h3 className="text-xl font-bold mb-4 text-red-600 uppercase tracking-widest flex items-center gap-2"><AlertCircle size={24} /> Critical Observations</h3><div className="space-y-3">{feedback.unwantedBehaviors.map((behavior, i) => <div key={i} className="flex items-center gap-3 text-black font-bold"><div className="w-2 h-2 bg-red-600 rounded-full"></div>{behavior}</div>)}</div></div>}

            {feedback.bodyLanguageFindings && feedback.bodyLanguageFindings.length > 0 && <div className="bg-white border-2 border-black rounded-3xl p-8 shadow-md"><h3 className="text-xl font-bold mb-4 uppercase tracking-widest flex items-center gap-2"><BadgeCheck size={24} /> Body Language Findings</h3>{feedback.bodyLanguageConfidence && <p className="text-sm text-gray-500 mb-4">Analysis confidence: <span className="font-bold uppercase text-black">{feedback.bodyLanguageConfidence}</span></p>}<div className="space-y-3">{feedback.bodyLanguageFindings.map((item, i) => <div key={i} className="text-gray-700 font-medium">- {item}</div>)}</div></div>}

            {feedback.groupInsights && <div className="bg-white border-2 border-black rounded-3xl p-8 shadow-md"><h3 className="text-xl font-bold mb-4 uppercase tracking-widest flex items-center gap-2"><Users size={22} /> Group Insights</h3><p className="text-sm text-gray-600 mb-5">{feedback.groupInsights.comparisonSummary}</p><div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-5"><div className="rounded-2xl border border-yellow-200 bg-yellow-50 p-4"><p className="text-xs font-bold uppercase tracking-widest text-yellow-800 mb-2">Top Performer</p><p className="text-lg font-black text-black">{feedback.groupInsights.topPerformer?.name || 'N/A'}</p><p className="text-sm text-gray-700">{feedback.groupInsights.topPerformer?.overallScore || 0}% overall</p></div><div className="rounded-2xl border border-slate-200 bg-slate-50 p-4"><p className="text-xs font-bold uppercase tracking-widest text-slate-700 mb-2">Least Active</p><p className="text-lg font-black text-black">{feedback.groupInsights.leastActiveParticipant?.name || 'N/A'}</p><p className="text-sm text-gray-700">{feedback.groupInsights.leastActiveParticipant?.participationPercent || 0}% participation</p></div></div><div className="space-y-4">{feedback.groupInsights.ranking.map((item, index) => <RankingRow key={`${item.name}-${index}`} item={item} index={index} />)}</div></div>}

            {feedback.participantReports && feedback.participantReports.length > 0 && <div className="bg-white border-2 border-black rounded-3xl p-8 shadow-md"><h3 className="text-xl font-bold mb-4 uppercase tracking-widest flex items-center gap-2"><Trophy size={22} /> Participant Reports</h3>{typeof feedback.averagePerformanceScore === 'number' && <p className="text-sm text-gray-500 mb-5">Average room performance score: <span className="font-bold text-black">{feedback.averagePerformanceScore}%</span></p>}<div className="space-y-4">{feedback.participantReports.map((participant: ParticipantReport) => <div key={participant.name} className="border rounded-2xl p-4 bg-gray-50"><div className="flex items-center justify-between gap-3 mb-2"><div><p className="font-semibold text-black">{participant.name}</p><p className="text-xs text-gray-500">Participation {participant.participationPercent ?? 0}% | Speaking time {participant.speakingTimeSeconds ?? 0}s | Engagement {participant.engagementScore ?? 0}%</p></div><p className="text-sm font-bold text-blue-600">{participant.hasTranscript ? `${participant.overallScore}% overall` : '0% (no speech detected)'}</p></div>{participant.hasTranscript && <p className="text-sm text-gray-700 mb-2">Grammar & Tone: <span className="font-semibold text-black">{participant.voiceGrammarScore}%</span> | Confidence: <span className="font-semibold text-black">{participant.scoreBreakdown?.confidence ?? 0}%</span> | Topic Relevance: <span className="font-semibold text-black">{participant.scoreBreakdown?.topicRelevance ?? 0}%</span></p>}<p className="text-sm text-gray-600">Words: {participant.metrics.wordCount} | Sentences: {participant.metrics.sentenceCount} | Fillers: {participant.metrics.fillerCount}</p>{!participant.hasTranscript && <p className="text-xs text-gray-500 mt-1">Participant joined but did not speak in this session.</p>}{participant.contentAnalysis && participant.hasTranscript && <p className="text-sm text-gray-700 mt-2">{participant.contentAnalysis}</p>}<p className="text-sm text-gray-700 mt-2">Improve: {participant.improvements[0]}</p></div>)}</div></div>}

            {historyData && <div className="bg-white border-2 border-black rounded-3xl p-8 shadow-md"><h3 className="text-xl font-bold mb-4 uppercase tracking-widest flex items-center gap-2"><TrendingUp size={22} /> Performance Analytics Dashboard</h3><div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6"><ProgressMetric label="Average Score" score={historyData.analytics.averageOverall} note={historyData.analytics.trendSummary} /><ProgressMetric label="Best Score" score={historyData.analytics.bestOverall} note={`Sessions tracked: ${historyData.analytics.sessionCount}`} color="bg-emerald-600" /><ProgressMetric label="Trend" score={historyData.analytics.scoreTrend === 'improving' ? 78 : historyData.analytics.scoreTrend === 'stable' ? 58 : 36} note={historyData.analytics.scoreTrend.replace('-', ' ')} color="bg-violet-600" /></div><div className="space-y-3 mb-6">{historyData.analytics.recommendedFocus.map((item, index) => <div key={`${item}-${index}`} className="rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-900">{item}</div>)}</div><div className="space-y-4">{historyData.sessions.slice().reverse().map((session, index) => <div key={`${session.createdAt}-${index}`} className="border rounded-2xl p-4 bg-gray-50"><div className="flex items-center justify-between gap-3 mb-3"><div><p className="font-semibold text-black">{session.title}</p><p className="text-xs text-gray-500">{formatDate(session.createdAt)} | {session.roomMode === 'people' ? 'Group Meeting' : 'Solo Practice'}</p></div><p className="text-sm font-bold text-blue-600">{session.overallScore}% overall</p></div><div className="grid grid-cols-1 md:grid-cols-4 gap-3"><ProgressMetric label="Overall" score={session.overallScore} /><ProgressMetric label="Clarity" score={session.clarityScore} color="bg-blue-600" /><ProgressMetric label="Confidence" score={session.confidenceScore} color="bg-emerald-600" /><ProgressMetric label="Content" score={session.contentScore} color="bg-amber-500" /></div></div>)}</div></div>}

            <div className="bg-white border-2 border-black rounded-3xl overflow-hidden shadow-md"><div className="bg-violet-600 text-white px-8 py-4 font-bold uppercase tracking-widest flex items-center gap-2"><Bot size={20} /> Ask About This Meeting</div><div className="p-6 space-y-4"><div className="max-h-72 overflow-y-auto space-y-3">{chatMessages.length === 0 && <div className="rounded-2xl bg-gray-50 border border-gray-200 p-4 text-sm text-gray-600">Ask questions like: "What were my main speaking mistakes?", "Which sentence should I improve first?", or "Give me better answers for this topic."</div>}{chatMessages.map((message, index) => <div key={index} className={message.sender === 'user' ? 'text-right' : ''}><div className={`inline-block max-w-[90%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap ${message.sender === 'user' ? 'bg-blue-600 text-white' : 'bg-gray-50 border border-gray-200 text-gray-800'}`}>{message.text}</div></div>)}{chatLoading && <div className="inline-block max-w-[90%] rounded-2xl px-4 py-3 text-sm bg-gray-50 border border-gray-200 text-gray-600">Coach is reviewing your meeting...</div>}</div><form onSubmit={handleAskCoach} className="flex gap-3"><input value={chatInput} onChange={(e) => setChatInput(e.target.value)} placeholder="Ask about your mistakes, transcript, or better answers..." className="flex-1 rounded-2xl border border-gray-300 px-4 py-3 outline-none focus:border-violet-500" /><button type="submit" disabled={chatLoading || !feedback} className="px-5 py-3 rounded-2xl bg-violet-600 text-white font-bold disabled:opacity-50"><Send size={18} /></button></form></div></div>
          </div>
        </div>

        <div className="text-center pt-6"><button onClick={() => navigate('/create-room')} className="bg-black text-white px-16 py-6 rounded-2xl font-black text-2xl hover:scale-105 transition shadow-2xl hover:bg-blue-600">PRACTICE AGAIN</button></div>
      </div>
    </div>
  );
};

export default Feedback;

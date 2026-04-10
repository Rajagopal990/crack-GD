import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import SimplePeer from 'simple-peer';
import { io, Socket } from 'socket.io-client';
import {
  Camera,
  CameraOff,
  Copy,
  Mic,
  MicOff,
  Users,
  MessageSquare,
  Hand,
  Smile,
  Grid,
  Share,
  PhoneOff,
  Crown,
  Quote,
  Layout,
  Maximize2,
  Send,
  Link2
} from 'lucide-react';
import { API_BASE } from '../services/api';
import { roomService } from '../services/roomService';
import { GDResult, RemotePeer, RoomConfig, RoomInfo, RoomParticipant } from '../types';

interface PeopleMeetingProps {
  config: RoomConfig;
  room: RoomInfo | null;
  onComplete: (result: GDResult) => void;
}

type PeerMap = Record<string, SimplePeer.Instance>;
type MeetingPanel = 'none' | 'people' | 'chat' | 'transcript';
type MeetingMessage = {
  id: string;
  kind: 'chat' | 'system';
  name?: string;
  text: string;
  timestamp: string;
};

const reactions = ['👏', '👍', '❤️', '😊', '😮'];

const initialsFromName = (name: string) =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || 'U';

const formatMessageTime = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const VideoTile: React.FC<{
  name: string;
  stream?: MediaStream | null;
  isLocal?: boolean;
  isHost?: boolean;
  cameraOn?: boolean;
  micOn?: boolean;
  activeBorder?: boolean;
  screenSharing?: boolean;
}> = ({ name, stream, isLocal, isHost, cameraOn = true, micOn = true, activeBorder, screenSharing = false }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (videoRef.current && stream && cameraOn) {
      videoRef.current.srcObject = stream;
    }
  }, [stream, cameraOn]);

  return (
    <div className={`video-tile animate-in group ${activeBorder ? 'active-speaker' : ''}`}>
      {cameraOn && stream ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal}
          className={`w-full h-full object-cover ${isLocal ? 'scale-x-[-1]' : ''}`}
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#1e1f26]">
          <div className="w-20 h-20 rounded-full bg-[#5b5fc7] flex items-center justify-center text-3xl font-bold text-white shadow-lg">
            {initialsFromName(name)}
          </div>
        </div>
      )}

      <div className="participant-name-tag flex items-center gap-2">
        {!micOn && <MicOff size={12} className="text-red-500" />}
        <span>{name}{isLocal ? ' (You)' : ''}</span>
        {screenSharing && <span className="text-[10px] uppercase tracking-wide text-cyan-300">Presenting</span>}
        {isHost && <Crown size={12} className="text-yellow-400" />}
      </div>
    </div>
  );
};

const PeopleMeeting: React.FC<PeopleMeetingProps> = ({ config, room, onComplete }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { initialCamera = true, initialMic = true } = (location.state as any) || {};

  const participantName = config.participantName || 'You';
  const roomId = room?.roomId || '';
  const isHost = room?.hostName === participantName;

  const [secondsLeft, setSecondsLeft] = useState(config.duration * 60);
  const [transcript, setTranscript] = useState('');
  const [interimText, setInterimText] = useState('');
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remotePeers, setRemotePeers] = useState<RemotePeer[]>([]);
  const [participantList, setParticipantList] = useState(room?.participants || []);
  const [liveRoom, setLiveRoom] = useState<RoomInfo | null>(room);
  
  const [cameraOn, setCameraOn] = useState(initialCamera);
  const [micOn, setMicOn] = useState(initialMic);
  const [mediaPermissionState, setMediaPermissionState] = useState<'pending' | 'granted' | 'denied'>('pending');
  const [permissionRequestTick, setPermissionRequestTick] = useState(0);
  
  const [activePanel, setActivePanel] = useState<MeetingPanel>('chat');
  const [reactionsFeed, setReactionsFeed] = useState<Array<{ id: string; label: string; name: string }>>([]);
  const [startedAt, setStartedAt] = useState(Date.now());
  const [snapshots, setSnapshots] = useState<string[]>([]);
  const [meetingFinished, setMeetingFinished] = useState(false);
  const [copyState, setCopyState] = useState(false);
  const [inviteCopyState, setInviteCopyState] = useState(false);
  const [chatMessages, setChatMessages] = useState<MeetingMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [screenSharing, setScreenSharing] = useState(false);

  const transcriptRef = useRef('');
  const recognitionRef = useRef<any>(null);
  const recognitionStartedRef = useRef(false);
  const socketRef = useRef<Socket | null>(null);
  const peersRef = useRef<PeerMap>({});
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const remoteMetaRef = useRef<Record<string, RemotePeer>>({});
  const isMeetingOngoingRef = useRef(false);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const outgoingStreamRef = useRef<MediaStream | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);

  const meetingStarted = liveRoom?.status === 'live' || liveRoom?.status === 'completed';

  useEffect(() => {
    isMeetingOngoingRef.current = meetingStarted && !meetingFinished;
  }, [meetingStarted, meetingFinished]);

  const visibleParticipants = useMemo(() => {
    const localTile: RemotePeer = {
      socketId: 'local',
      name: participantName,
      stream: localStream || undefined,
      isHost,
      cameraOn,
      micOn,
      screenSharing,
      connectionStatus: 'joined',
    };
    return [localTile, ...remotePeers];
  }, [participantName, localStream, isHost, cameraOn, micOn, remotePeers, screenSharing]);

  const liveParticipantRoster = useMemo<RoomParticipant[]>(() => {
    const roster = new Map<string, RoomParticipant>();

    roster.set(participantName.toLowerCase(), {
      roomId,
      name: participantName,
      isHost,
      cameraOn,
      micOn,
      screenSharing,
      connectionStatus: 'joined',
      socketId: socketRef.current?.id,
    });

    participantList.forEach((participant) => {
      const key = (participant.name || '').trim().toLowerCase();
      if (!key) return;
      roster.set(key, {
        ...participant,
        roomId: participant.roomId || roomId,
      });
    });

    visibleParticipants.forEach((participant) => {
      const key = (participant.name || '').trim().toLowerCase();
      if (!key) return;
      const existing = roster.get(key);
      roster.set(key, {
        roomId,
        name: participant.name,
        isHost: participant.isHost ?? existing?.isHost,
        socketId: participant.socketId === 'local' ? socketRef.current?.id : participant.socketId || existing?.socketId,
        cameraOn: participant.cameraOn ?? existing?.cameraOn ?? false,
        micOn: participant.micOn ?? existing?.micOn ?? false,
        screenSharing: participant.screenSharing ?? existing?.screenSharing ?? false,
        connectionStatus: participant.connectionStatus || existing?.connectionStatus || 'joined',
        joinedAt: existing?.joinedAt,
      });
    });

    return Array.from(roster.values()).sort((left, right) => {
      if (!!left.isHost !== !!right.isHost) return left.isHost ? -1 : 1;
      return left.name.localeCompare(right.name);
    });
  }, [participantName, roomId, isHost, cameraOn, micOn, screenSharing, participantList, visibleParticipants]);

  const participantCount = liveParticipantRoster.length;
  const minimumReady = participantCount >= 2;
  const availableSeats = Math.max(15 - participantCount, 0);

  // Dynamic grid calculation
  const gridLayout = useMemo(() => {
    const count = visibleParticipants.length;
    if (count === 1) return { cols: 1, rows: 1 };
    if (count === 2) return { cols: 2, rows: 1 };
    if (count <= 4) return { cols: 2, rows: 2 };
    if (count <= 6) return { cols: 3, rows: 2 };
    if (count <= 9) return { cols: 3, rows: 3 };
    if (count <= 12) return { cols: 4, rows: 3 };
    return { cols: 4, rows: 4 };
  }, [visibleParticipants.length]);

  const syncParticipantsFromServer = (participants: any[]) => {
    setParticipantList(participants || []);
    setRemotePeers((prev) => {
      const streamMap = new Map(prev.map((item) => [item.socketId, item.stream]));
      return (Object.values(remoteMetaRef.current) as RemotePeer[]).map((item) => ({
        ...item,
        stream: streamMap.get(item.socketId)
      }));
    });
  };

  const pushSystemMessage = (text: string, timestamp = new Date().toISOString()) => {
    setChatMessages((prev) => [
      ...prev,
      { id: `${timestamp}-${Math.random()}`, kind: 'system', text, timestamp },
    ]);
  };

  const replaceOutgoingVideoTrack = (nextVideoTrack: MediaStreamTrack, nextStream: MediaStream) => {
    const currentStream = outgoingStreamRef.current;
    const currentVideoTrack = currentStream?.getVideoTracks()[0];
    if (currentStream && currentVideoTrack) {
      Object.values(peersRef.current).forEach((peer) => {
        try {
          peer.replaceTrack(currentVideoTrack, nextVideoTrack, currentStream);
        } catch (error) {
          console.warn('Failed to replace peer video track', error);
        }
      });
    }
    outgoingStreamRef.current = nextStream;
    setLocalStream(nextStream);
  };

  const stopScreenShare = () => {
    const displayStream = displayStreamRef.current;
    const baseStream = cameraStreamRef.current;
    const cameraTrack = baseStream?.getVideoTracks()[0];
    if (cameraTrack && baseStream) {
      cameraTrack.enabled = cameraOn;
      replaceOutgoingVideoTrack(cameraTrack, new MediaStream([...baseStream.getAudioTracks(), cameraTrack]));
    }
    displayStream?.getTracks().forEach((track) => track.stop());
    displayStreamRef.current = null;
    setScreenSharing(false);
    socketRef.current?.emit('presence_update', { roomId, cameraOn, micOn, screenSharing: false });
  };

  const toggleScreenShare = async () => {
    if (screenSharing) {
      stopScreenShare();
      return;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const displayTrack = displayStream.getVideoTracks()[0];
      if (!displayTrack) return;
      displayTrack.onended = () => stopScreenShare();
      const baseStream = cameraStreamRef.current;
      const nextStream = new MediaStream([...(baseStream?.getAudioTracks() || []), displayTrack]);
      displayStreamRef.current = displayStream;
      replaceOutgoingVideoTrack(displayTrack, nextStream);
      setScreenSharing(true);
      setCameraOn(true);
      socketRef.current?.emit('presence_update', { roomId, cameraOn: true, micOn, screenSharing: true });
      pushSystemMessage('You started screen sharing.');
    } catch (error) {
      console.error('Screen share failed', error);
    }
  };

  const createPeer = (targetSocketId: string, stream: MediaStream, initiator: boolean, peerName = 'Participant') => {
    if (peersRef.current[targetSocketId]) return peersRef.current[targetSocketId];
    const peer = new SimplePeer({
      initiator,
      trickle: true,
      stream,
      config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] },
    });

    peer.on('signal', (signal: any) => {
      if (!socketRef.current) return;
      const event = signal.type === 'offer' ? 'webrtc_offer' : signal.type === 'answer' ? 'webrtc_answer' : 'webrtc_ice_candidate';
      socketRef.current.emit(event, {
        target: targetSocketId,
        caller: socketRef.current.id,
        signal,
        name: participantName,
      });
    });

    peer.on('stream', (streamData) => {
      remoteMetaRef.current[targetSocketId] = {
        ...(remoteMetaRef.current[targetSocketId] || { socketId: targetSocketId, name: peerName }),
        stream: streamData,
      };
      setRemotePeers((prev) => {
        const filtered = prev.filter((item) => item.socketId !== targetSocketId);
        return [...filtered, { ...remoteMetaRef.current[targetSocketId], stream: streamData }];
      });
    });

    peer.on('close', () => {
      delete peersRef.current[targetSocketId];
      delete remoteMetaRef.current[targetSocketId];
      setRemotePeers((prev) => prev.filter((item) => item.socketId !== targetSocketId));
    });

    peersRef.current[targetSocketId] = peer;
    return peer;
  };

  useEffect(() => {
    let createdStream: MediaStream | null = null;
    const setup = async () => {
      let stream: MediaStream | null = null;
      setMediaPermissionState('pending');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        createdStream = stream;
        setLocalStream(stream);
        cameraStreamRef.current = stream;
        outgoingStreamRef.current = stream;
        setMediaPermissionState('granted');

        // Apply initial states from Lobby
        stream.getVideoTracks().forEach(t => t.enabled = initialCamera);
        stream.getAudioTracks().forEach(t => t.enabled = initialMic);
      } catch (error) {
        console.error('Media permission error', error);
        setCameraOn(false);
        setMicOn(false);
        setMediaPermissionState('denied');
      }

      const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SpeechRecognition) {
        const rec = new SpeechRecognition();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = 'en-US';
        rec.onresult = (event: any) => {
          let finalBatch = '';
          let interimBatch = '';
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            if (event.results[i].isFinal) finalBatch += event.results[i][0].transcript + ' ';
            else interimBatch += event.results[i][0].transcript;
          }
          if (finalBatch) {
            transcriptRef.current += finalBatch;
            setTranscript(transcriptRef.current.trim());
          }
          setInterimText(interimBatch.trim());
        };
        rec.onstart = () => { recognitionStartedRef.current = true; };
        rec.onend = () => {
          recognitionStartedRef.current = false;
          if (isMeetingOngoingRef.current) try { rec.start(); } catch (e) {}
        };
        recognitionRef.current = rec;
      }
    };

    setup();

    return () => {
      recognitionRef.current?.stop?.();
      stopScreenShare();
      (Object.values(peersRef.current) as any[]).forEach((peer) => peer.destroy());
      if (socketRef.current && roomId) {
        socketRef.current.emit('leave_room', { roomId });
        socketRef.current.disconnect();
      }
      createdStream?.getTracks().forEach((track) => track.stop());
    };
  }, [permissionRequestTick]);

  useEffect(() => {
    if (!localStream || !roomId) return;
    const socket = io(API_BASE, { transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    socket.on('connect', () => {
      socket.emit('join_room', { roomId, participantName, isHost, cameraOn: initialCamera, micOn: initialMic, screenSharing: false });
    });

    socket.on('existing_participants', ({ participants }) => {
      (participants || []).forEach((p: any) => {
        if (!p?.socketId) return;
        remoteMetaRef.current[p.socketId] = {
          socketId: p.socketId,
          name: p.name,
          isHost: p.isHost,
          cameraOn: p.cameraOn,
          micOn: p.micOn,
          screenSharing: p.screenSharing,
          connectionStatus: p.connectionStatus,
        };
        createPeer(p.socketId, outgoingStreamRef.current || localStream, true, p.name);
      });
      syncParticipantsFromServer(participants || []);
    });

    socket.on('participant_joined', ({ participant }) => {
      if (!participant?.socketId) return;
      remoteMetaRef.current[participant.socketId] = { ...participant };
      setRemotePeers(prev => [...prev.filter(p => p.socketId !== participant.socketId), remoteMetaRef.current[participant.socketId]]);
    });

    socket.on('participant_list', ({ participants }) => {
      (participants || []).forEach((p: any) => {
        if (p?.socketId && p.socketId !== socket.id) {
          remoteMetaRef.current[p.socketId] = { ...(remoteMetaRef.current[p.socketId] || {}), ...p };
        }
      });
      syncParticipantsFromServer(participants || []);
    });

    socket.on('room_status', ({ room }) => {
      if (room) {
        setLiveRoom(room);
      }
    });

    socket.on('webrtc_offer', ({ caller, signal, name }) => {
      const peer = createPeer(caller, outgoingStreamRef.current || localStream, false, name);
      peer.signal(signal);
    });

    socket.on('webrtc_answer', ({ caller, signal }) => peersRef.current[caller]?.signal(signal));
    socket.on('webrtc_ice_candidate', ({ caller, signal }) => peersRef.current[caller]?.signal(signal));
    
    socket.on('reaction', ({ label, name }) => {
      const id = Math.random().toString(36).substr(2, 9);
      setReactionsFeed(prev => [...prev, { id, label, name }]);
      setTimeout(() => setReactionsFeed(prev => prev.filter(r => r.id !== id)), 3000);
    });

    socket.on('chat_message', ({ name, message, timestamp }) => {
      setChatMessages((prev) => [
        ...prev,
        { id: `${timestamp}-${Math.random()}`, kind: 'chat', name, text: message, timestamp },
      ]);
    });

    socket.on('room_event', ({ message, timestamp }) => {
      setChatMessages((prev) => [
        ...prev,
        { id: `${timestamp}-${Math.random()}`, kind: 'system', text: message, timestamp },
      ]);
    });

    socket.on('presence_update', ({ participants }) => {
      syncParticipantsFromServer(participants || []);
    });

    socket.on('participant_left', ({ socketId }) => {
      peersRef.current[socketId]?.destroy();
      delete peersRef.current[socketId];
      delete remoteMetaRef.current[socketId];
      setRemotePeers(prev => prev.filter(p => p.socketId !== socketId));
    });

    return () => {
      socket.disconnect();
    };
  }, [localStream, roomId, participantName, isHost, initialCamera, initialMic]);

  useEffect(() => {
    if (!roomId) return;
    const syncRoom = async () => {
      try {
        const roomData = await roomService.getRoom(roomId);
        setLiveRoom(roomData);
      } catch (e) {}
    };
    const timer = setInterval(syncRoom, 5000);
    return () => clearInterval(timer);
  }, [roomId]);

  useEffect(() => {
    if (!roomId) return;
    const transcriptToSync = `${transcriptRef.current} ${interimText}`.trim();
    const timer = window.setTimeout(() => {
      roomService.updateTranscript(roomId, participantName, transcriptToSync).catch(console.error);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [roomId, participantName, transcript, interimText]);

  useEffect(() => {
    if (meetingStarted && !meetingFinished && recognitionRef.current && !recognitionStartedRef.current) {
      try {
        recognitionRef.current.start();
        setStartedAt(Date.now());
      } catch (error) {}
    }
    if (!meetingStarted && recognitionStartedRef.current) {
      recognitionRef.current?.stop?.();
    }
  }, [meetingStarted, meetingFinished]);

  useEffect(() => {
    if (meetingStarted && !meetingFinished) {
      const timer = setInterval(() => {
        setSecondsLeft(prev => {
          if (prev <= 1) return 0;
          return prev - 1;
        });
      }, 1000);
      return () => clearInterval(timer);
    }
  }, [meetingStarted, meetingFinished]);

  useEffect(() => {
    if (meetingStarted && secondsLeft === 0 && !meetingFinished) {
      handleFinish();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meetingStarted, secondsLeft, meetingFinished]);

  const toggleTrack = async (kind: 'audio' | 'video') => {
    const baseStream = cameraStreamRef.current || localStream;
    if (!baseStream) return;
    const isVideo = kind === 'video';
    baseStream[isVideo ? 'getVideoTracks' : 'getAudioTracks']().forEach(t => t.enabled = !(isVideo ? cameraOn : micOn));

    if (isVideo && outgoingStreamRef.current && outgoingStreamRef.current !== baseStream) {
      outgoingStreamRef.current.getVideoTracks().forEach((track) => {
        track.enabled = !cameraOn;
      });
    }

    const nextVal = !(isVideo ? cameraOn : micOn);
    if (isVideo) setCameraOn(nextVal); else setMicOn(nextVal);

    socketRef.current?.emit('presence_update', { roomId, cameraOn: isVideo ? nextVal : cameraOn, micOn: isVideo ? micOn : nextVal, screenSharing });
    await roomService.updatePresence(roomId, participantName, isVideo ? nextVal : cameraOn, isVideo ? micOn : nextVal).catch(console.error);
  };

  const copyRoomId = async () => {
    if (!roomId) return;
    await navigator.clipboard.writeText(roomId);
    setCopyState(true);
    setTimeout(() => setCopyState(false), 2000);
  };

  const copyInviteLink = async () => {
    if (!roomId) return;
    const inviteUrl = `${window.location.origin}${window.location.pathname}#/join-room?roomId=${roomId}`;
    await navigator.clipboard.writeText(inviteUrl);
    setInviteCopyState(true);
    setTimeout(() => setInviteCopyState(false), 2000);
  };

  const sendChatMessage = () => {
    const message = chatInput.trim();
    if (!message) return;
    socketRef.current?.emit('chat_message', { roomId, name: participantName, message });
    setChatInput('');
    setActivePanel('chat');
  };

  const sendReaction = (label: string) => {
    if (!roomId || !label) return;
    socketRef.current?.emit('reaction', { roomId, name: participantName, label });
  };

  const shutdownLocalMedia = () => {
    recognitionRef.current?.stop?.();
    recognitionStartedRef.current = false;
    stopScreenShare();
    localStream?.getAudioTracks().forEach((track) => {
      track.enabled = false;
      track.stop();
    });
    localStream?.getVideoTracks().forEach((track) => {
      track.enabled = false;
      track.stop();
    });
    setMicOn(false);
    setCameraOn(false);
    localStream?.getTracks().forEach((track) => track.stop());
  };

  const handleFinish = async (markCompleted = true) => {
    if (meetingFinished) return;
    setMeetingFinished(true);
    shutdownLocalMedia();
    
    const finalTranscript = `${transcriptRef.current} ${interimText}`.trim();
    if (roomId) {
      await roomService.updateTranscript(roomId, participantName, finalTranscript).catch(console.error);
      socketRef.current?.emit('presence_update', { roomId, cameraOn: false, micOn: false, screenSharing: false });
      await roomService.updatePresence(roomId, participantName, false, false).catch(console.error);
      if (markCompleted) {
        await roomService.updateStatus(roomId, 'completed').catch(console.error);
      }
      socketRef.current?.emit('leave_room', { roomId });
    }

    onComplete({
      transcript: finalTranscript,
      duration: config.duration,
      title: config.title,
      snapshots: [],
      startTime: startedAt,
      endTime: Date.now(),
      roomId,
      roomMode: config.mode,
    });
    navigate('/feedback');
  };

  useEffect(() => {
    if (liveRoom?.status === 'completed' && !meetingFinished) {
      handleFinish(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveRoom?.status, meetingFinished]);

  const formatTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;

  if (mediaPermissionState !== 'granted') {
    return (
      <div className="min-h-screen bg-[#0b0c10] text-white flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-[#1e1f26] border border-white/10 rounded-2xl p-6 space-y-4">
          <h2 className="text-xl font-bold">Allow Camera and Microphone</h2>
          <p className="text-white/80 text-sm">
            Please allow camera and microphone access before entering the room.
          </p>
          <div className="text-xs text-white/60">
            {mediaPermissionState === 'pending' ? 'Waiting for permission response...' : 'Permission denied. Please allow access and try again.'}
          </div>
          <button
            onClick={() => setPermissionRequestTick((v) => v + 1)}
            className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-500 text-white font-semibold transition-colors"
          >
            Ask Permission Again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-[#0b0c10] text-white overflow-hidden">
      {/* Top Professional Bar */}
      <div className="h-14 flex items-center justify-between px-4 bg-[#1e1f26] border-b border-white/5 shadow-md z-20">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2 bg-red-500/20 px-2 py-1 rounded text-[10px] font-bold text-red-500 animate-pulse">
            <div className="w-1.5 h-1.5 rounded-full bg-red-500" />
            REC {formatTime(secondsLeft)}
          </div>
          <div className="h-4 w-[1px] bg-white/10" />
          <h1 className="text-sm font-semibold truncate max-w-[200px]">{config.title}</h1>
          <button 
            onClick={copyRoomId}
            className="flex items-center gap-1.5 px-2 py-1 rounded bg-white/5 hover:bg-white/10 transition-all text-[10px] font-medium border border-white/5"
          >
            <Copy size={12} />
            ID: {roomId}
            <div className="w-[1px] h-3 bg-white/10 mx-1" />
            <span className="text-[#5b5fc7]">{copyState ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            onClick={copyInviteLink}
            className="flex items-center gap-1.5 px-2 py-1 rounded bg-white/5 hover:bg-white/10 transition-all text-[10px] font-medium border border-white/5"
          >
            <Link2 size={12} />
            <span className="text-[#5b5fc7]">{inviteCopyState ? 'Invite Copied' : 'Copy Invite'}</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button 
            onClick={() => setActivePanel(activePanel === 'chat' ? 'none' : 'chat')}
            className={`meeting-btn ${activePanel === 'chat' ? 'text-[#5b5fc7]' : 'text-white/70 hover:text-white'}`}
          >
            <MessageSquare size={18} />
            <span>Chat</span>
          </button>
          <button
            onClick={() => setActivePanel(activePanel === 'transcript' ? 'none' : 'transcript')}
            className={`meeting-btn ${activePanel === 'transcript' ? 'text-[#5b5fc7]' : 'text-white/70 hover:text-white'}`}
          >
            <Quote size={18} />
            <span>Transcript</span>
          </button>
          <button 
            onClick={() => setActivePanel(activePanel === 'people' ? 'none' : 'people')}
            className={`meeting-btn ${activePanel === 'people' ? 'text-[#5b5fc7]' : 'text-white/70 hover:text-white'}`}
          >
            <Users size={18} />
            <span>People</span>
          </button>
          <div className="h-8 w-[1px] bg-white/10 mx-2" />
          <button className="meeting-btn text-white/70 hover:text-white"><Hand size={18} /><span>Raise</span></button>
          <button className="meeting-btn text-white/70 hover:text-white"><Smile size={18} /><span>React</span></button>
          <button className="meeting-btn text-white/70 hover:text-white"><Grid size={18} /><span>View</span></button>
          <button className="meeting-btn text-white/70 hover:text-white"><Layout size={18} /><span>Layout</span></button>
          
          <div className="h-8 w-[1px] bg-white/10 mx-2" />
          
          <button 
            onClick={() => toggleTrack('video')}
            className={`meeting-control-btn ${!cameraOn ? 'danger' : ''}`}
          >
            {cameraOn ? <Camera size={20} /> : <CameraOff size={20} />}
          </button>
          <button 
            onClick={() => toggleTrack('audio')}
            className={`meeting-control-btn ml-1 ${!micOn ? 'danger' : ''}`}
          >
            {micOn ? <Mic size={20} /> : <MicOff size={20} />}
          </button>
          
          <button onClick={toggleScreenShare} className={`meeting-control-btn ml-1 transition-colors ${screenSharing ? 'bg-[#5b5fc7] text-white' : 'hover:bg-[#5b5fc7]'}`}>
            <Share size={20} />
          </button>

          <button 
            onClick={handleFinish}
            className="meeting-control-btn danger ml-2 !w-auto px-4 gap-2 font-bold"
          >
            <PhoneOff size={20} />
            <span className="hidden sm:inline">Leave</span>
          </button>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden relative">
        {/* Main Gallery Area */}
        <div className="flex-1 overflow-hidden p-3 flex flex-col items-center justify-center relative">
          
          {/* Host Wait/Start Banner */}
          {!meetingStarted && (
             <div className="absolute inset-x-0 top-0 p-6 z-30">
                <div className="max-w-2xl mx-auto bg-[#5b5fc7] rounded-xl p-6 shadow-2xl animate-in flex items-center justify-between border border-white/10 gap-6">
                   <div>
                      <h2 className="text-xl font-bold">Open room is waiting for one more participant</h2>
                      <p className="text-white/80 text-sm">
                        Anyone can join directly with the room ID. The meeting becomes active automatically once at least 2 participants have joined.
                      </p>
                   </div>
                   <div className="shrink-0 text-right">
                     <div className="text-2xl font-black">{participantCount}/15</div>
                     <div className="text-xs uppercase tracking-widest text-white/70">{minimumReady ? 'Live now' : `${availableSeats} seats left`}</div>
                   </div>
                </div>
             </div>
          )}

          {/* Reaction Feed Overlays */}
          <div className="absolute left-8 bottom-24 flex flex-col gap-2 z-30 pointer-events-none">
            {reactionsFeed.map(r => (
              <div key={r.id} className="animate-bounce bg-white/10 backdrop-blur-md px-3 py-1.5 rounded-full flex items-center gap-2 border border-white/5">
                <span className="text-xl">{r.label}</span>
                <span className="text-xs font-medium">{r.name}</span>
              </div>
            ))}
          </div>

          <div 
            className="meeting-grid-container"
            style={{
              gridTemplateColumns: `repeat(${gridLayout.cols}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${gridLayout.rows}, minmax(0, 1fr))`,
              maxWidth: gridLayout.cols * 600,
              maxHeight: '100%',
              aspectRatio: `${gridLayout.cols}/${gridLayout.rows}`
            }}
          >
            {visibleParticipants.map((p, index) => (
              <VideoTile
                key={p.socketId || p.name}
                name={p.name}
                stream={p.stream}
                isLocal={p.socketId === 'local'}
                isHost={p.isHost}
                cameraOn={p.cameraOn}
                micOn={p.micOn}
                screenSharing={p.screenSharing}
                activeBorder={visibleParticipants.length > 2 && index === 0}
              />
            ))}
          </div>
        </div>

        {/* Side Panel */}
        {activePanel !== 'none' && (
          <div className="w-[320px] bg-[#1e1f26] border-l border-white/5 flex flex-col animate-in">
            <div className="h-14 flex items-center justify-between px-4 border-b border-white/5">
              <h2 className="font-bold flex items-center gap-2 capitalize">
                {activePanel === 'people' ? <Users size={18} /> : activePanel === 'chat' ? <MessageSquare size={18} /> : <Quote size={18} />}
                {activePanel === 'people' ? 'Participants' : activePanel === 'chat' ? 'Meeting Chat' : 'Live Transcript'}
              </h2>
              <button 
                onClick={() => setActivePanel('none')}
                className="text-white/40 hover:text-white"
              >
                <Maximize2 size={16} />
              </button>
            </div>
            
            <div className="flex-1 overflow-y-auto p-4 custom-scrollbar">
              {activePanel === 'people' ? (
                <div className="space-y-4">
                  {liveParticipantRoster.map((p) => (
                    <div key={`${p.name}-${p.socketId || 'pending'}`} className="flex items-center justify-between group">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-[#5b5fc7] flex items-center justify-center text-[10px] font-bold">
                          {initialsFromName(p.name)}
                        </div>
                          <div>
                          <span className="text-sm font-medium">{p.name} {p.isHost && '(Host)'}</span>
                          <div className="text-[11px] text-white/50 capitalize">
                            {p.micOn ? 'active' : 'muted'}{p.screenSharing ? ' | presenting' : ''}{p.connectionStatus ? ` | ${p.connectionStatus}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 opacity-40">
                         {p.micOn ? <Mic size={14} /> : <MicOff size={14} className="text-red-500" />}
                         {p.cameraOn ? <Camera size={14} /> : <CameraOff size={14} />}
                         <div className={`w-2 h-2 rounded-full ${(p.connectionStatus || 'joined') === 'joined' ? 'bg-emerald-400' : 'bg-amber-400'}`}></div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : activePanel === 'chat' ? (
                <div className="flex flex-col h-full">
                  <div className="flex-1 overflow-y-auto space-y-3 pr-1">
                    {chatMessages.length === 0 ? (
                      <div className="text-sm text-white/50">Messages, joins, leaves, and disconnect updates will appear here.</div>
                    ) : (
                      chatMessages.map((message) => (
                        <div key={message.id} className={`rounded-2xl p-3 ${message.kind === 'system' ? 'bg-white/5 text-white/60 text-xs' : 'bg-white/10 text-white'}`}>
                          {message.kind === 'chat' && (
                            <div className="flex items-center justify-between gap-3 mb-1">
                              <div className="text-[11px] uppercase tracking-wide text-cyan-300">{message.name}</div>
                              <div className="text-[10px] text-white/40">{formatMessageTime(message.timestamp)}</div>
                            </div>
                          )}
                          <div className="whitespace-pre-wrap">{message.text}</div>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="mt-4 flex gap-2">
                    <input
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          sendChatMessage();
                        }
                      }}
                      placeholder="Type a message..."
                      className="flex-1 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm outline-none"
                    />
                    <button onClick={sendChatMessage} className="px-3 rounded-xl bg-[#5b5fc7] text-white">
                      <Send size={16} />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4 text-sm text-white/80 leading-relaxed italic">
                  {transcript || "Waiting for transcription..."}
                  {interimText && <span className="text-[#5b5fc7]">{interimText}</span>}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Floating Reaction Bar (Quick access) */}
      <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-2 bg-[#2d2e37]/90 backdrop-blur-xl px-4 py-2 rounded-2xl border border-white/10 shadow-2xl z-40 transform hover:scale-105 transition-all">
         {reactions.map(r => (
           <button 
             key={r}
             onClick={() => sendReaction(r)}
             className="text-2xl hover:scale-125 transition-transform p-1"
           >
             {r}
           </button>
         ))}
      </div>
    </div>
  );
};

export default PeopleMeeting;

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import SimplePeer from 'simple-peer';
import { io, Socket } from 'socket.io-client';
import {
  ArrowLeft,
  Camera,
  CameraOff,
  Copy,
  Crown,
  Mic,
  MicOff,
  Monitor,
  PhoneOff,
  Play,
  Smile,
  Users,
} from 'lucide-react';
import { API_BASE } from '../services/api';
import { roomService } from '../services/roomService';
import { GDResult, RemotePeer, RoomConfig, RoomInfo } from '../types';

interface GDMeetingProps {
  config: RoomConfig;
  room: RoomInfo | null;
  onComplete: (result: GDResult) => void;
}

type PeerMap = Record<string, SimplePeer.Instance>;

const reactions = ['Agree', 'Good', 'Nice', 'Clap'];

const initialsFromName = (name: string) =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || 'U';

const VideoTile: React.FC<{
  name: string;
  stream?: MediaStream | null;
  isLocal?: boolean;
  isHost?: boolean;
  cameraOn?: boolean;
  micOn?: boolean;
  activeBorder?: boolean;
}> = ({ name, stream, isLocal, isHost, cameraOn = true, micOn = true, activeBorder }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  return (
    <div className={`relative rounded-[28px] overflow-hidden min-h-[220px] bg-[#2A3040] border ${activeBorder ? 'border-blue-500 ring-2 ring-blue-500/30' : 'border-white/10'} shadow-lg`}>
      {cameraOn && stream ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal}
          className={`w-full h-full object-cover ${isLocal ? 'scale-x-[-1]' : ''}`}
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center bg-[#303748]">
          <div className="w-24 h-24 rounded-full bg-violet-600/90 flex items-center justify-center text-5xl font-semibold text-white">
            {initialsFromName(name).slice(0, 1)}
          </div>
        </div>
      )}

      <div className="absolute inset-x-0 bottom-0 p-4 flex items-end justify-between bg-gradient-to-t from-black/70 via-black/10 to-transparent">
        <div className="bg-black/50 backdrop-blur px-4 py-2 rounded-full text-white flex items-center gap-2 text-sm max-w-[80%]">
          {isHost && <Crown size={14} className="text-yellow-300 shrink-0" />}
          <span className="truncate">{name}{isLocal ? ' (You)' : ''}</span>
        </div>
        <div className="flex items-center gap-2">
          {!micOn && <span className="w-9 h-9 rounded-full bg-black/60 flex items-center justify-center text-white"><MicOff size={18} /></span>}
          {!cameraOn && <span className="w-9 h-9 rounded-full bg-black/60 flex items-center justify-center text-white"><CameraOff size={18} /></span>}
        </div>
      </div>
    </div>
  );
};

const GDMeeting: React.FC<GDMeetingProps> = ({ config, room, onComplete }) => {
  const navigate = useNavigate();
  const isPeopleMode = config.mode === 'people' && !!room?.roomId;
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
  const [cameraOn, setCameraOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [copyState, setCopyState] = useState(false);
  const [reactionsFeed, setReactionsFeed] = useState<Array<{ id: string; label: string; name: string }>>([]);
  const [startedAt, setStartedAt] = useState(Date.now());
  const [snapshots, setSnapshots] = useState<string[]>([]);
  const [isStartingMeeting, setIsStartingMeeting] = useState(false);
  const [meetingFinished, setMeetingFinished] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);

  const transcriptRef = useRef('');
  const recognitionRef = useRef<any>(null);
  const socketRef = useRef<Socket | null>(null);
  const peersRef = useRef<PeerMap>({});
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const remoteMetaRef = useRef<Record<string, RemotePeer>>({});
  const isMeetingOngoingRef = useRef(false);

  const meetingStarted = isPeopleMode ? (liveRoom?.status === 'live' || liveRoom?.status === 'completed') : hasStarted;
  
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
    };
    return [localTile, ...remotePeers];
  }, [participantName, localStream, isHost, cameraOn, micOn, remotePeers]);

  const syncParticipantsFromServer = (participants: any[]) => {
    setParticipantList(participants || []);
    setRemotePeers((prev) => {
      const streamMap = new Map(prev.map((item) => [item.socketId, item.stream]));
      return (Object.values(remoteMetaRef.current) as RemotePeer[]).map((item) => ({ ...item, stream: streamMap.get(item.socketId) }));
    });
  };

  const createPeer = (targetSocketId: string, stream: MediaStream, initiator: boolean, peerName = 'Participant') => {
    if (peersRef.current[targetSocketId]) return peersRef.current[targetSocketId];
    const peer = new SimplePeer({
      initiator,
      trickle: true,
      stream,
      config: {
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      },
    });

    peer.on('signal', (signal) => {
      if (!socketRef.current) return;
      const event = initiator ? 'webrtc_offer' : 'webrtc_answer';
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

    peer.on('error', (error) => {
      console.error('Peer error', error);
    });

    peersRef.current[targetSocketId] = peer;
    return peer;
  };

  const takeSnapshot = () => {
    const video = document.querySelector('video');
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    try {
      canvas.width = video.videoWidth || 640;
      canvas.height = video.videoHeight || 360;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', 0.75);
      setSnapshots((prev) => [...prev.slice(-7), data]);
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    const setup = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        setLocalStream(stream);
      } catch (error) {
        console.error('Media permission error', error);
        setCameraOn(false);
        setMicOn(false);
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
            if (event.results[i].isFinal) {
              finalBatch += event.results[i][0].transcript + ' ';
            } else {
              interimBatch += event.results[i][0].transcript;
            }
          }
          if (finalBatch) {
            transcriptRef.current += finalBatch;
            setTranscript(transcriptRef.current.trim());
          }
          setInterimText(interimBatch.trim());
        };
        
        rec.onend = () => {
          if (isMeetingOngoingRef.current) {
            try {
              rec.start();
            } catch (e) {
              // Ignore already started errors or other DOM exceptions
            }
          }
        };

        rec.onerror = (event: any) => {
          console.warn('Speech recognition error:', event.error);
          if (event.error === 'not-allowed') {
            // User denied permission, nothing we can do
            isMeetingOngoingRef.current = false;
          }
        };

        recognitionRef.current = rec;
      }
    };

    setup();

    return () => {
      recognitionRef.current?.stop?.();
      (Object.values(peersRef.current) as SimplePeer.Instance[]).forEach((peer) => peer.destroy());
      if (socketRef.current && roomId) {
        socketRef.current.emit('leave_room', { roomId });
        socketRef.current.disconnect();
      }
      localStream?.getTracks().forEach((track) => track.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!recognitionRef.current) return;
    if (meetingStarted && !meetingFinished) {
      try {
        recognitionRef.current.start();
      } catch {
        // no-op
      }
      return;
    }
    recognitionRef.current.stop?.();
  }, [meetingStarted, meetingFinished]);

  useEffect(() => {
    if (!localStream || !meetingStarted || meetingFinished) return;
    
    let mediaRecorder: MediaRecorder | null = null;
    let chunkTimer: number | null = null;
    
    try {
      mediaRecorder = new MediaRecorder(localStream, { mimeType: 'audio/webm' });
      
      mediaRecorder.ondataavailable = async (e) => {
        if (e.data.size > 0 && isMeetingOngoingRef.current) {
          const reader = new FileReader();
          reader.readAsDataURL(e.data);
          reader.onloadend = async () => {
            const base64data = reader.result as string;
            try {
              const res = await fetch(`${API_BASE}/api/transcribe_chunk`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ audio: base64data, roomId, participantName })
              });
              const json = await res.json();
              if (json.success && json.text) {
                transcriptRef.current += json.text + ' ';
                setTranscript(transcriptRef.current.trim());
              }
            } catch (err) {
              console.error('Transcription chunk error', err);
            }
          };
        }
      };
      
      mediaRecorder.start();
      
      chunkTimer = window.setInterval(() => {
        if (mediaRecorder && mediaRecorder.state === 'recording') {
          mediaRecorder.stop();
          mediaRecorder.start();
        }
      }, 5000);
      
    } catch (e) {
      console.warn('Fallback audio transcription setup failed:', e);
    }
    
    return () => {
      if (chunkTimer) window.clearInterval(chunkTimer);
      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mediaRecorder.stop();
      }
    };
  }, [localStream, meetingStarted, meetingFinished, roomId, participantName]);

  useEffect(() => {
    if (!isPeopleMode || !localStream || !roomId) return;
    const socket = io(API_BASE, { transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    socket.on('connect', () => {
      socket.emit('join_room', {
        roomId,
        participantName,
        isHost,
        cameraOn: true,
        micOn: true,
      });
    });

    socket.on('existing_participants', ({ participants }) => {
      (participants || []).forEach((participant: any) => {
        if (!participant?.socketId) return;
        remoteMetaRef.current[participant.socketId] = {
          socketId: participant.socketId,
          name: participant.name,
          isHost: participant.isHost,
          cameraOn: participant.cameraOn,
          micOn: participant.micOn,
        };
        createPeer(participant.socketId, localStream, true, participant.name);
      });
      syncParticipantsFromServer(participants || []);
    });

    socket.on('participant_joined', ({ participant }) => {
      if (!participant?.socketId) return;
      remoteMetaRef.current[participant.socketId] = {
        socketId: participant.socketId,
        name: participant.name,
        isHost: participant.isHost,
        cameraOn: participant.cameraOn,
        micOn: participant.micOn,
      };
      setRemotePeers((prev) => {
        const existing = prev.find((item) => item.socketId === participant.socketId);
        if (existing) return prev;
        return [...prev, remoteMetaRef.current[participant.socketId]];
      });
    });

    socket.on('participant_list', ({ participants }) => {
      (participants || []).forEach((participant: any) => {
        if (participant?.socketId && participant.socketId !== socket.id) {
          remoteMetaRef.current[participant.socketId] = {
            ...(remoteMetaRef.current[participant.socketId] || { socketId: participant.socketId, name: participant.name }),
            name: participant.name,
            isHost: participant.isHost,
            cameraOn: participant.cameraOn,
            micOn: participant.micOn,
          };
        }
      });
      syncParticipantsFromServer(participants || []);
    });

    socket.on('webrtc_offer', ({ caller, signal, name }) => {
      const peer = createPeer(caller, localStream, false, name);
      peer.signal(signal);
    });

    socket.on('webrtc_answer', ({ caller, signal }) => {
      const peer = peersRef.current[caller];
      if (peer) peer.signal(signal);
    });

    socket.on('webrtc_ice_candidate', ({ caller, signal }) => {
      const peer = peersRef.current[caller];
      if (peer) peer.signal(signal);
    });

    socket.on('reaction', ({ label, name }) => {
      const id = `${Date.now()}-${Math.random()}`;
      setReactionsFeed((prev) => [...prev.slice(-5), { id, label, name }]);
      window.setTimeout(() => {
        setReactionsFeed((prev) => prev.filter((item) => item.id !== id));
      }, 2500);
    });

    socket.on('participant_left', ({ socketId }) => {
      if (peersRef.current[socketId]) {
        peersRef.current[socketId].destroy();
      }
      delete peersRef.current[socketId];
      delete remoteMetaRef.current[socketId];
      setRemotePeers((prev) => prev.filter((item) => item.socketId !== socketId));
    });

    return () => {
      socket.emit('leave_room', { roomId });
      socket.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPeopleMode, localStream, roomId, participantName, isHost]);

  useEffect(() => {
    if (socketRef.current && isPeopleMode) {
      socketRef.current.emit('presence_update', { roomId, cameraOn, micOn });
    }
  }, [cameraOn, micOn, roomId, isPeopleMode]);

  useEffect(() => {
    if (!isPeopleMode || !roomId) return;

    const syncRoom = async () => {
      try {
        const roomData = await roomService.getRoom(roomId);
        setLiveRoom(roomData);
        setParticipantList(roomData.participants || []);
      } catch (error) {
        console.error(error);
      }
    };

    syncRoom();
    const timer = window.setInterval(syncRoom, 4000);
    return () => window.clearInterval(timer);
  }, [isPeopleMode, roomId]);

  useEffect(() => {
    if (!isPeopleMode || !roomId) return;
    const transcriptToSync = `${transcriptRef.current} ${interimText}`.trim();
    const timer = window.setTimeout(() => {
      roomService.updateTranscript(roomId, participantName, transcriptToSync).catch(console.error);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [isPeopleMode, roomId, participantName, transcript, interimText]);

  useEffect(() => {
    if (!meetingStarted || meetingFinished) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        const nextValue = prev - 1;
        if (nextValue > 0 && nextValue % 10 === 0) {
          window.setTimeout(() => takeSnapshot(), 0);
        }
        return nextValue;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [meetingStarted, meetingFinished]);

  useEffect(() => {
    if (secondsLeft === 0 && !meetingFinished) {
      handleFinish();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secondsLeft, meetingFinished]);

  const toggleTrack = async (kind: 'audio' | 'video') => {
    if (!localStream) return;
    const tracks = kind === 'audio' ? localStream.getAudioTracks() : localStream.getVideoTracks();
    tracks.forEach((track) => {
      track.enabled = !track.enabled;
    });

    if (kind === 'audio') {
      const next = !micOn;
      setMicOn(next);
      if (isPeopleMode && roomId) {
        socketRef.current?.emit('presence_update', { roomId, cameraOn, micOn: next });
        await roomService.updatePresence(roomId, participantName, cameraOn, next).catch(console.error);
      }
      return;
    }

    const next = !cameraOn;
    setCameraOn(next);
    if (isPeopleMode && roomId) {
      socketRef.current?.emit('presence_update', { roomId, cameraOn: next, micOn });
      await roomService.updatePresence(roomId, participantName, next, micOn).catch(console.error);
    }
  };

  const sendReaction = (label: string) => {
    if (!isPeopleMode || !roomId) return;
    socketRef.current?.emit('reaction', { roomId, label, name: participantName });
  };

  const copyRoomId = async () => {
    if (!roomId) return;
    await navigator.clipboard.writeText(roomId);
    setCopyState(true);
    window.setTimeout(() => setCopyState(false), 1200);
  };

  const formatTime = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

  const handleStartMeeting = async () => {
    try {
      if (recognitionRef.current) recognitionRef.current.start();
    } catch (e) {
      console.warn('Speech recognition start failed:', e);
    }
    window.setTimeout(() => takeSnapshot(), 2000);

    if (!isPeopleMode) {
      setHasStarted(true);
      setStartedAt(Date.now());
      return;
    }
    if (!roomId) return;
    setIsStartingMeeting(true);
    try {
      const updatedRoom = await roomService.updateStatus(roomId, 'live');
      setLiveRoom(updatedRoom);
      setStartedAt(Date.now());
    } catch (error) {
      console.error(error);
      alert('Unable to start the meeting right now.');
    } finally {
      setIsStartingMeeting(false);
    }
  };

  const handleFinish = async () => {
    if (meetingFinished) return;
    setMeetingFinished(true);
    recognitionRef.current?.stop?.();

    const finalTranscript = `${transcriptRef.current} ${interimText}`.trim();
    if (isPeopleMode && roomId) {
      await roomService.updateTranscript(roomId, participantName, finalTranscript).catch(console.error);
      await roomService.updateStatus(roomId, 'completed').catch(console.error);
      socketRef.current?.emit('leave_room', { roomId });
    }

    onComplete({
      transcript: finalTranscript,
      duration: config.duration,
      title: config.title,
      snapshots,
      startTime: startedAt,
      endTime: Date.now(),
      roomId,
      roomMode: config.mode,
    });
    navigate('/feedback');
  };

  const leaveSession = async () => {
    if (isPeopleMode && roomId) {
      socketRef.current?.emit('leave_room', { roomId });
    }
    navigate('/home');
  };

  return (
    <div className="min-h-screen bg-[#0E1320] text-white p-4 md:p-6">
      <canvas ref={canvasRef} className="hidden" />
      <div className="max-w-7xl mx-auto">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between mb-5">
          <div className="flex items-center gap-3 flex-wrap">
            <button onClick={leaveSession} className="w-14 h-14 rounded-full bg-white/10 flex items-center justify-center hover:bg-white/20">
              <ArrowLeft size={24} />
            </button>
            <div className="px-5 py-4 rounded-full bg-white/10 backdrop-blur flex items-center gap-3">
              <Monitor size={20} />
              <div>
                <div className="font-semibold">{config.title}</div>
                {roomId && <div className="text-xs text-white/70">Room ID: {roomId}</div>}
              </div>
            </div>
            {isPeopleMode && (
              <button onClick={copyRoomId} className="px-4 py-3 rounded-full bg-white/10 hover:bg-white/20 flex items-center gap-2 text-sm">
                <Copy size={16} /> {copyState ? 'Copied' : 'Copy room ID'}
              </button>
            )}
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <div className="px-4 py-3 rounded-full bg-white/10 text-sm">Time left: <span className="font-bold">{formatTime(secondsLeft)}</span></div>
            <div className="px-4 py-3 rounded-full bg-white/10 text-sm flex items-center gap-2"><Users size={16} /> {(participantList?.length || 1)} members</div>
            {liveRoom && <div className="px-4 py-3 rounded-full bg-blue-500/20 text-sm capitalize">{liveRoom.status}</div>}
          </div>
        </div>

        {!meetingStarted && (
          <div className="mb-5 rounded-[28px] border border-blue-400/30 bg-blue-500/10 p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <div className="text-xl font-semibold">{!isPeopleMode ? 'Ready for your solo GD practice?' : (isHost ? 'Ready to begin the live room?' : 'Waiting for the host to start the meeting')}</div>
              <div className="text-white/70 mt-1">
                {!isPeopleMode ? 'The AI analysis and recording will begin immediately once you press Start.' : (isHost ? 'Invite people with the room ID, then start when everyone is ready.' : 'Your camera and microphone are ready. The timer will begin when the host starts.')}
              </div>
            </div>
            {(!isPeopleMode || isHost) && (
              <button
                onClick={handleStartMeeting}
                disabled={isStartingMeeting}
                className="px-6 py-4 rounded-2xl bg-blue-600 hover:bg-blue-700 font-semibold inline-flex items-center justify-center gap-2"
              >
                <Play size={18} /> {isStartingMeeting ? 'Starting...' : 'Start Meeting'}
              </button>
            )}
          </div>
        )}

        <div className="grid lg:grid-cols-[1fr_320px] gap-5">
          <div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {visibleParticipants.map((participant, index) => (
                <VideoTile
                  key={participant.socketId || participant.name}
                  name={participant.name}
                  stream={participant.stream}
                  isLocal={participant.socketId === 'local'}
                  isHost={participant.isHost}
                  cameraOn={participant.cameraOn}
                  micOn={participant.micOn}
                  activeBorder={index === 0}
                />
              ))}
            </div>

            {isPeopleMode && (
              <div className="mt-5 bg-white/8 rounded-[28px] px-4 py-3 flex items-center gap-2 overflow-x-auto">
                {reactions.map((label) => (
                  <button key={label} onClick={() => sendReaction(label)} className="px-4 py-2 rounded-2xl bg-white/5 hover:bg-white/10 text-sm font-medium">
                    {label}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-5 bg-white/8 rounded-[32px] p-4 flex items-center justify-center gap-4 sm:gap-6 flex-wrap">
              <button onClick={() => toggleTrack('video')} className={`w-16 h-16 rounded-2xl flex items-center justify-center ${cameraOn ? 'bg-[#E8BBC0] text-[#7A2020]' : 'bg-red-500 text-white'}`}>
                {cameraOn ? <CameraOff size={28} /> : <Camera size={28} />}
              </button>
              <button onClick={() => toggleTrack('audio')} className={`w-16 h-16 rounded-2xl flex items-center justify-center ${micOn ? 'bg-[#E8BBC0] text-[#7A2020]' : 'bg-red-500 text-white'}`}>
                {micOn ? <MicOff size={28} /> : <Mic size={28} />}
              </button>
              <button className="w-16 h-16 rounded-2xl flex items-center justify-center bg-[#BFCFFF] text-[#12347A]">
                <Smile size={28} />
              </button>
              <button onClick={handleFinish} className="w-16 h-16 rounded-full flex items-center justify-center bg-red-600 text-white shadow-lg">
                <PhoneOff size={28} />
              </button>
            </div>
          </div>

          <div className="space-y-5">
            <div className="bg-white/8 rounded-[28px] p-5 h-[340px] overflow-auto">
              <div className="text-sm uppercase tracking-[0.2em] text-white/60 mb-3">Live transcript</div>
              <div className="leading-7 text-white/90 whitespace-pre-wrap">
                {meetingStarted ? (transcript || 'Start speaking to capture your GD transcript.') : 'Transcript capture will begin when the meeting starts.'}
                {interimText && meetingStarted && <span className="text-cyan-300"> {interimText}</span>}
              </div>
            </div>

            <div className="bg-white/8 rounded-[28px] p-5">
              <div className="text-sm uppercase tracking-[0.2em] text-white/60 mb-3">Members</div>
              <div className="space-y-3 max-h-[220px] overflow-auto pr-1">
                {(participantList || []).map((participant, index) => (
                  <div key={`${participant.name}-${index}`} className="bg-white/5 rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold flex items-center gap-2">{participant.name} {participant.isHost && <Crown size={14} className="text-yellow-300" />}</div>
                      <div className="text-xs text-white/50">{participant.cameraOn ? 'Camera on' : 'Camera off'} | {participant.micOn ? 'Mic on' : 'Mic off'}</div>
                    </div>
                    <div className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                  </div>
                ))}
              </div>
            </div>

            {reactionsFeed.length > 0 && (
              <div className="bg-white/8 rounded-[28px] p-5">
                <div className="text-sm uppercase tracking-[0.2em] text-white/60 mb-3">Recent reactions</div>
                <div className="space-y-2">
                  {reactionsFeed.map((item) => (
                    <div key={item.id} className="text-sm text-white/85">{item.label} - {item.name}</div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default GDMeeting;

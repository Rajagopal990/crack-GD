import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Camera,
  CameraOff,
  Mic,
  MicOff,
  PhoneOff,
  Quote,
  Maximize2,
  MessageSquare,
  User
} from 'lucide-react';
import { API_BASE } from '../services/api';
import { GDResult, RoomConfig } from '../types';

interface SoloMeetingProps {
  config: RoomConfig;
  onComplete: (result: GDResult) => void;
}

const SoloMeeting: React.FC<SoloMeetingProps> = ({ config, onComplete }) => {
  const navigate = useNavigate();
  const participantName = config.participantName || 'You';

  const [secondsLeft, setSecondsLeft] = useState(config.duration * 60);
  const [transcript, setTranscript] = useState('');
  const [interimText, setInterimText] = useState('');
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [cameraOn, setCameraOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [startedAt, setStartedAt] = useState(Date.now());
  const [snapshots, setSnapshots] = useState<string[]>([]);
  const [meetingFinished, setMeetingFinished] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [speechRecognitionSupported, setSpeechRecognitionSupported] = useState(false);
  const [micPermissionGranted, setMicPermissionGranted] = useState(false);
  const [mediaPermissionState, setMediaPermissionState] = useState<'pending' | 'granted' | 'denied'>('pending');
  const [permissionRequestTick, setPermissionRequestTick] = useState(0);
  const [transcriptSource, setTranscriptSource] = useState<'none' | 'browser' | 'whisper' | 'gemini'>('none');
  const [activePanel, setActivePanel] = useState<'none' | 'chat'>('chat');
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animationFrameRef = useRef<number | null>(null);

  const transcriptRef = useRef('');
  const recognitionRef = useRef<any>(null);
  const recognitionActiveRef = useRef(false);
  const recognitionStartPendingRef = useRef(false);
  const recognitionRestartTimerRef = useRef<number | null>(null);
  const transcriptionRequestInFlightRef = useRef(false);
  const transcriptionQueueRef = useRef<string[]>([]);
  const transcriptionErrorShownRef = useRef(false);
  const audioRecordingChunksRef = useRef<BlobPart[]>([]);
  const videoRecordingChunksRef = useRef<BlobPart[]>([]);
  const audioRecorderRef = useRef<MediaRecorder | null>(null);
  const videoRecorderRef = useRef<MediaRecorder | null>(null);
  const audioMimeTypeRef = useRef('audio/webm');
  const videoMimeTypeRef = useRef('video/webm');
  const lastSpeechResultAtRef = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const isMeetingOngoingRef = useRef(false);

  useEffect(() => {
    isMeetingOngoingRef.current = hasStarted && !meetingFinished;
  }, [hasStarted, meetingFinished]);

  useEffect(() => {
    if (videoRef.current && localStream && cameraOn) {
      videoRef.current.srcObject = localStream;
    }
  }, [localStream, cameraOn]);

  const takeSnapshot = () => {
    const video = videoRef.current;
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

  const clearRecognitionRestartTimer = () => {
    if (recognitionRestartTimerRef.current) {
      window.clearTimeout(recognitionRestartTimerRef.current);
      recognitionRestartTimerRef.current = null;
    }
  };

  const transcribeAudioChunk = async (base64data: string) => {
    try {
      const res = await fetch(`${API_BASE}/api/transcribe_chunk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audio: base64data, participantName, provider: 'auto' }),
      });
      if (!res.ok) {
        throw new Error(`transcribe_chunk failed with ${res.status}`);
      }
      const json = await res.json();
      if (json?.source === 'whisper') setTranscriptSource('whisper');
      else if (json?.source === 'gemini') setTranscriptSource('gemini');
      if (json.success && json.text) {
        transcriptRef.current += `${json.text} `;
        setTranscript(transcriptRef.current.trim());
        transcriptionErrorShownRef.current = false;
      } else if (!transcriptionErrorShownRef.current) {
        console.warn('Transcription chunk not converted:', json?.error || 'empty-result');
        transcriptionErrorShownRef.current = true;
      }
    } catch (err) {
      if (!transcriptionErrorShownRef.current) {
        console.error('Fallback transcription chunk error', err);
        transcriptionErrorShownRef.current = true;
      }
    }
  };

  const enqueueTranscription = (base64data: string) => {
    transcriptionQueueRef.current.push(base64data);
    if (transcriptionRequestInFlightRef.current) return;

    transcriptionRequestInFlightRef.current = true;
    (async () => {
      try {
        while (transcriptionQueueRef.current.length > 0) {
          const next = transcriptionQueueRef.current.shift();
          if (!next) break;
          await transcribeAudioChunk(next);
        }
      } finally {
        transcriptionRequestInFlightRef.current = false;
      }
    })().catch((error) => {
      transcriptionRequestInFlightRef.current = false;
      if (!transcriptionErrorShownRef.current) {
        console.error('Transcription queue error', error);
        transcriptionErrorShownRef.current = true;
      }
    });
  };

  const stopRecorder = (recorder: MediaRecorder | null) =>
    new Promise<void>((resolve) => {
      if (!recorder || recorder.state === 'inactive') {
        resolve();
        return;
      }
      const handleStop = () => {
        recorder.removeEventListener('stop', handleStop);
        resolve();
      };
      recorder.addEventListener('stop', handleStop);
      try {
        recorder.requestData();
      } catch {
        // Some browsers throw if requestData is not available in the current state.
      }
      try {
        recorder.stop();
      } catch {
        recorder.removeEventListener('stop', handleStop);
        resolve();
      }
    });

  const startSpeechRecognition = () => {
    if (!recognitionRef.current || !speechRecognitionSupported || !micPermissionGranted) {
      // Recognition can lag behind permission setup on initial load; avoid noisy warnings.
      return;
    }
    if (recognitionActiveRef.current || recognitionStartPendingRef.current) return;

    try {
      recognitionStartPendingRef.current = true;
      recognitionRef.current.start();
    } catch (error) {
      recognitionStartPendingRef.current = false;
      const maybeDomError = error as { name?: string; message?: string };
      const isAlreadyStarted =
        maybeDomError?.name === 'InvalidStateError' ||
        maybeDomError?.message?.toLowerCase().includes('already started');
      if (!isAlreadyStarted) {
        console.error('Failed to start speech recognition:', error);
      }
    }
  };

  const scheduleRecognitionRestart = () => {
    if (!isMeetingOngoingRef.current || !recognitionRef.current) return;
    if (recognitionActiveRef.current || recognitionStartPendingRef.current || recognitionRestartTimerRef.current) return;

    recognitionRestartTimerRef.current = window.setTimeout(() => {
      recognitionRestartTimerRef.current = null;
      startSpeechRecognition();
    }, 700);
  };

  useEffect(() => {
    let createdStream: MediaStream | null = null;
    const setup = async () => {
      setMediaPermissionState('pending');
      try {
        let stream: MediaStream;
        let cameraAvailable = true;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        } catch (fullMediaError) {
          console.warn('Full media request failed, retrying with microphone only:', fullMediaError);
          stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          cameraAvailable = false;
        }
        createdStream = stream;
        setLocalStream(stream);
        setMicPermissionGranted(true);
        setMediaPermissionState('granted');
        setMicOn(true);
        setCameraOn(cameraAvailable && stream.getVideoTracks().length > 0);

        // Set up audio level monitoring
        try {
          const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
          const analyser = audioContext.createAnalyser();
          const microphone = audioContext.createMediaStreamSource(stream);
          microphone.connect(analyser);
          analyser.fftSize = 256;
          const bufferLength = analyser.frequencyBinCount;
          const dataArray = new Uint8Array(bufferLength);

          const checkAudioLevel = () => {
            if (analyserRef.current && hasStarted && !meetingFinished) {
              analyser.getByteFrequencyData(dataArray);
              const average = dataArray.reduce((a, b) => a + b) / dataArray.length;
              setAudioLevel(average);
              animationFrameRef.current = requestAnimationFrame(checkAudioLevel);
            }
          };

          audioContextRef.current = audioContext;
          analyserRef.current = analyser;
          
          if (hasStarted && !meetingFinished) {
            checkAudioLevel();
          }
          
        } catch (audioError) {
          console.error('Failed to set up audio monitoring:', audioError);
        }
      } catch (error) {
        console.error('Media permission error', error);
        setCameraOn(false);
        setMicOn(false);
        setMicPermissionGranted(false);
        setMediaPermissionState('denied');
      }

      // Check if speech recognition is supported
      const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      const isLocalhost = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
      const isHttps = window.location.protocol === 'https:' || isLocalhost;
      
      if (SpeechRecognition && isHttps) {
        setSpeechRecognitionSupported(true);
        
        const rec = new SpeechRecognition();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = 'en-US';
        
        rec.onstart = () => {
          clearRecognitionRestartTimer();
          recognitionStartPendingRef.current = false;
          recognitionActiveRef.current = true;
        };
        
        rec.onresult = (event: any) => {
          lastSpeechResultAtRef.current = Date.now();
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
            setTranscriptSource('browser');
          }
          setInterimText(interimBatch.trim());
          if (interimBatch.trim()) {
            setTranscriptSource('browser');
          }
        };
        
        rec.onend = () => { 
          recognitionStartPendingRef.current = false;
          recognitionActiveRef.current = false;
          if (isMeetingOngoingRef.current) scheduleRecognitionRestart();
        };
        
        rec.onerror = (event: any) => {
          recognitionStartPendingRef.current = false;
          recognitionActiveRef.current = false;
          if (event.error !== 'no-speech' && event.error !== 'aborted') {
            console.error('Speech recognition error:', event.error, event);
          }
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            return;
          }
          if (isMeetingOngoingRef.current) scheduleRecognitionRestart();
        };
        
        recognitionRef.current = rec;
      } else {
        console.warn('Speech recognition not supported:', { 
          api: !!SpeechRecognition, 
          https: isHttps,
          protocol: window.location.protocol,
          hostname: window.location.hostname 
        });
        setSpeechRecognitionSupported(false);
      }
    };

    setup();

    return () => {
      console.log('Cleaning up speech recognition and media streams');
      clearRecognitionRestartTimer();
      recognitionStartPendingRef.current = false;
      transcriptionQueueRef.current = [];
      transcriptionRequestInFlightRef.current = false;
      recognitionRef.current?.stop?.();
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
      audioContextRef.current?.close?.();
      createdStream?.getTracks().forEach((track) => track.stop());
    };
  }, [permissionRequestTick]);

  useEffect(() => {
    if (!recognitionRef.current || !speechRecognitionSupported || !micPermissionGranted) {
      return;
    }
    
    if (hasStarted && !meetingFinished && !recognitionActiveRef.current) {
      startSpeechRecognition();
      return;
    }
    
    if (!hasStarted || meetingFinished) {
      clearRecognitionRestartTimer();
      recognitionStartPendingRef.current = false;
      transcriptionQueueRef.current = [];
      transcriptionRequestInFlightRef.current = false;
      recognitionRef.current.stop?.();
      recognitionActiveRef.current = false;
    }
  }, [hasStarted, meetingFinished, speechRecognitionSupported, micPermissionGranted]);

  useEffect(() => {
    if (!localStream || !hasStarted || meetingFinished || !micOn) return;

    const audioTracks = localStream.getAudioTracks().filter((track) => track.readyState === 'live');
    if (!audioTracks.length) return;

    let mediaRecorder: MediaRecorder | null = null;
    const audioOnlyStream = new MediaStream();
    const clonedAudioTracks: MediaStreamTrack[] = [];
    for (const track of audioTracks) {
      try {
        const cloned = track.clone();
        clonedAudioTracks.push(cloned);
        audioOnlyStream.addTrack(cloned);
      } catch (error) {
        console.warn('Unable to clone/add audio track for recorder:', error);
      }
    }
    if (!audioOnlyStream.getAudioTracks().length) return;

    try {
      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const mimeType = mimeCandidates.find((candidate) =>
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(candidate)
      );
      const options = mimeType ? { mimeType } : undefined;
      mediaRecorder = new MediaRecorder(audioOnlyStream, options);
      audioRecorderRef.current = mediaRecorder;
      audioMimeTypeRef.current = mediaRecorder.mimeType || mimeType || 'audio/webm';

      mediaRecorder.ondataavailable = async (e) => {
        if (e.data.size <= 0) return;
        audioRecordingChunksRef.current.push(e.data);
        if (!isMeetingOngoingRef.current) return;

        // Avoid duplicate chunks when browser speech recognition is actively producing results.
        if (speechRecognitionSupported && Date.now() - lastSpeechResultAtRef.current < 7000) return;

        const reader = new FileReader();
        reader.readAsDataURL(e.data);
        reader.onloadend = async () => {
          const base64data = reader.result as string;
          enqueueTranscription(base64data);
        };
      };

      mediaRecorder.start(3000);
    } catch (error) {
      console.warn('Fallback audio transcription setup failed:', error);
    }

    return () => {
      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mediaRecorder.stop();
      }
      if (audioRecorderRef.current === mediaRecorder) {
        audioRecorderRef.current = null;
      }
      audioOnlyStream.getTracks().forEach((track) => track.stop());
    };
  }, [localStream, hasStarted, meetingFinished, micOn, speechRecognitionSupported, participantName]);

  useEffect(() => {
    if (!localStream || !hasStarted || meetingFinished) return;

    let videoRecorder: MediaRecorder | null = null;
    try {
      const mimeCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
      const mimeType = mimeCandidates.find((candidate) =>
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(candidate)
      );
      const options = mimeType ? { mimeType } : undefined;
      videoRecorder = new MediaRecorder(localStream, options);
      videoRecorderRef.current = videoRecorder;
      videoMimeTypeRef.current = videoRecorder.mimeType || mimeType || 'video/webm';
      videoRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          videoRecordingChunksRef.current.push(e.data);
        }
      };
      videoRecorder.start(2000);
    } catch (error) {
      console.warn('Video recording setup failed:', error);
    }

    return () => {
      if (videoRecorder && videoRecorder.state !== 'inactive') {
        videoRecorder.stop();
      }
      if (videoRecorderRef.current === videoRecorder) {
        videoRecorderRef.current = null;
      }
    };
  }, [localStream, hasStarted, meetingFinished]);

  useEffect(() => {
    if (hasStarted && !meetingFinished && analyserRef.current) {
      const checkAudioLevel = () => {
        if (analyserRef.current && hasStarted && !meetingFinished) {
          const bufferLength = analyserRef.current.frequencyBinCount;
          const dataArray = new Uint8Array(bufferLength);
          analyserRef.current.getByteFrequencyData(dataArray);
          const average = dataArray.reduce((a, b) => a + b) / dataArray.length;
          setAudioLevel(average);
          animationFrameRef.current = requestAnimationFrame(checkAudioLevel);
        }
      };
      checkAudioLevel();
    } else {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
      setAudioLevel(0);
    }

    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
    };
  }, [hasStarted, meetingFinished]);

  useEffect(() => {
    if (!hasStarted || meetingFinished) return;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) return 0;
        const next = prev - 1;
        if (next > 0 && next % 10 === 0) takeSnapshot();
        return next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [hasStarted, meetingFinished]);

  useEffect(() => {
    if (hasStarted && secondsLeft === 0 && !meetingFinished) {
      handleFinish();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasStarted, secondsLeft, meetingFinished]);

  const toggleTrack = (kind: 'audio' | 'video') => {
    if (!localStream) return;
    const tracks = kind === 'audio' ? localStream.getAudioTracks() : localStream.getVideoTracks();
    tracks.forEach((track) => track.enabled = !track.enabled);
    if (kind === 'audio') setMicOn(!micOn);
    else setCameraOn(!cameraOn);
  };

  const formatTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;

  const handleStart = () => {
    if (mediaPermissionState !== 'granted' || !localStream) {
      return;
    }
    transcriptRef.current = '';
    setTranscript('');
    setInterimText('');
    setTranscriptSource('none');
    audioRecordingChunksRef.current = [];
    videoRecordingChunksRef.current = [];
    transcriptionQueueRef.current = [];
    transcriptionRequestInFlightRef.current = false;
    transcriptionErrorShownRef.current = false;
    localStream.getAudioTracks().forEach((track) => {
      track.enabled = true;
    });
    localStream.getVideoTracks().forEach((track) => {
      track.enabled = cameraOn;
    });
    setMicOn(true);
    audioContextRef.current?.resume?.().catch(() => {});
    setHasStarted(true);
    setStartedAt(Date.now());
    startSpeechRecognition();
  };

  const handleFinish = async () => {
    if (meetingFinished) return;
    setMeetingFinished(true);
    await Promise.all([
      stopRecorder(audioRecorderRef.current),
      stopRecorder(videoRecorderRef.current),
    ]);
    audioRecorderRef.current = null;
    videoRecorderRef.current = null;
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
    localStream?.getTracks().forEach(t => t.stop());
    const finalTranscript = `${transcriptRef.current} ${interimText}`.trim();
    const audioRecordingUrl =
      audioRecordingChunksRef.current.length > 0
        ? URL.createObjectURL(new Blob(audioRecordingChunksRef.current, { type: audioMimeTypeRef.current }))
        : undefined;
    const videoRecordingUrl =
      videoRecordingChunksRef.current.length > 0
        ? URL.createObjectURL(new Blob(videoRecordingChunksRef.current, { type: videoMimeTypeRef.current }))
        : undefined;
    onComplete({
      transcript: finalTranscript,
      duration: config.duration,
      title: config.title,
      snapshots,
      audioRecordingUrl,
      videoRecordingUrl,
      audioRecordingMimeType: audioMimeTypeRef.current,
      videoRecordingMimeType: videoMimeTypeRef.current,
      startTime: startedAt,
      endTime: Date.now(),
      roomId: '',
      roomMode: config.mode,
    });
    navigate('/feedback');
  };

  if (mediaPermissionState !== 'granted') {
    return (
      <div className="min-h-screen bg-[#0b0c10] text-white flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-[#1e1f26] border border-white/10 rounded-2xl p-6 space-y-4">
          <h2 className="text-xl font-bold">Allow Microphone Access</h2>
          <p className="text-white/80 text-sm">
            Solo practice needs microphone access. Camera is optional and the page will still work in audio-only mode.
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
      <canvas ref={canvasRef} className="hidden" />
      
      {/* Top Bar */}
      <div className="h-14 flex items-center justify-between px-4 bg-[#1e1f26] border-b border-white/5 shadow-md z-20">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2 bg-red-500/20 px-2 py-1 rounded text-[10px] font-bold text-red-500 animate-pulse">
            <div className="w-1.5 h-1.5 rounded-full bg-red-500" />
            REC {formatTime(secondsLeft)}
          </div>
          <div className="h-4 w-[1px] bg-white/10" />
          <h1 className="text-sm font-semibold truncate max-w-[200px]">{config.title}</h1>
          <div className="bg-[#5b5fc7]/20 text-[#5b5fc7] text-[10px] px-2 py-0.5 rounded font-bold uppercase tracking-wider">AI Practice</div>
        </div>

        <div className="flex items-center gap-1">
          {!hasStarted && (
            <button
              onClick={handleStart}
              className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-500 text-white font-semibold transition-colors mr-6"
            >
              <span>Start</span>
            </button>
          )}
          <button 
            onClick={() => setActivePanel(activePanel === 'chat' ? 'none' : 'chat')}
            className={`meeting-btn ${activePanel === 'chat' ? 'text-[#5b5fc7]' : 'text-white/70 hover:text-white'}`}
          >
            <MessageSquare size={18} />
            <span>Transcript</span>
          </button>
          <div className="h-8 w-[1px] bg-white/10 mx-2" />
          
          <button onClick={() => toggleTrack('video')} className={`meeting-control-btn ${!cameraOn ? 'danger' : ''}`}>
            {cameraOn ? <Camera size={20} /> : <CameraOff size={20} />}
          </button>
          <button onClick={() => toggleTrack('audio')} className={`meeting-control-btn ml-1 ${!micOn ? 'danger' : ''}`}>
            {micOn ? <Mic size={20} /> : <MicOff size={20} />}
          </button>

          <button 
            onClick={handleFinish}
            className="meeting-control-btn danger ml-2 !w-auto px-4 gap-2 font-bold"
          >
            <PhoneOff size={20} />
            <span className="hidden sm:inline">End Session</span>
          </button>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden relative">
        <div className="flex-1 overflow-hidden p-6 flex flex-col items-center justify-center relative">
          <div className="w-full h-full max-w-5xl aspect-video relative group animate-in">
            <div className={`video-tile w-full h-full ${hasStarted ? 'active-speaker' : ''}`}>
               {cameraOn && localStream ? (
                <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover scale-x-[-1]" />
               ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#1e1f26]">
                  <div className="w-32 h-32 rounded-full bg-[#5b5fc7] flex items-center justify-center text-5xl font-bold text-white shadow-lg">
                    {participantName.charAt(0).toUpperCase()}
                  </div>
                </div>
               )}
               <div className="participant-name-tag flex items-center gap-2">
                 <User size={14} className="text-[#5b5fc7]" />
                 <span>{participantName} (You)</span>
               </div>
            </div>
          </div>
        </div>

        {/* Side Panel */}
        {activePanel !== 'none' && (
          <div className="w-[320px] bg-[#1e1f26] border-l border-white/5 flex flex-col animate-in shadow-2xl">
            <div className="h-14 flex items-center justify-between px-4 border-b border-white/5">
              <div className="flex items-center gap-2">
                <h2 className="font-bold flex items-center gap-2">
                  <Quote size={18} />
                  Live Transcript
                </h2>
                <span className="text-[10px] uppercase tracking-wider px-2 py-1 rounded bg-white/10 text-cyan-300">
                  Source: {transcriptSource === 'browser' ? 'Browser' : transcriptSource === 'whisper' ? 'Whisper' : transcriptSource === 'gemini' ? 'Gemini' : 'Waiting'}
                </span>
              </div>
              <button onClick={() => setActivePanel('none')} className="text-white/40 hover:text-white">
                <Maximize2 size={16} />
              </button>
            </div>
            
            <div className="flex-1 overflow-y-auto p-6 space-y-4 text-sm text-white/80 leading-relaxed italic">
              {!speechRecognitionSupported && (
                <div className="text-red-400 text-xs mb-2">
                  Speech recognition requires HTTPS or localhost and a compatible browser (Chrome/Edge recommended). If you opened the app with a `192.168.x.x` address over HTTP, browser mic transcription may be blocked.
                </div>
              )}
              {speechRecognitionSupported && !micPermissionGranted && (
                <div className="text-red-400 text-xs mb-2">
                  Microphone permission required for speech recognition
                </div>
              )}
              {hasStarted && speechRecognitionSupported && micPermissionGranted && (
                <div className="text-green-400 text-xs mb-2 flex items-center gap-2">
                    <div className="w-2 h-2 bg-green-400 rounded-full animate-pulse"></div>
                    Listening for speech...
                    <div className="flex items-center gap-1 ml-2">
                      <span className="text-xs">Audio:</span>
                      <div className="w-16 h-2 bg-gray-600 rounded">
                        <div 
                          className="h-full bg-green-400 rounded transition-all duration-100" 
                          style={{ width: `${Math.min(audioLevel / 2, 100)}%` }}
                        ></div>
                      </div>
                    </div>
                </div>
              )}
              {transcript || "Speak to see your transcript appear here..."}
              {interimText && <span className="text-[#5b5fc7] font-medium transition-opacity">{interimText}</span>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default SoloMeeting;

import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Camera, CameraOff, Mic, MicOff, Settings, Users, ArrowRight } from 'lucide-react';

const Lobby: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { room, config } = (location.state as any) || {};

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [cameraOn, setCameraOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!room || !config) {
      navigate('/home');
      return;
    }

    const setupMedia = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ 
          video: true, 
          audio: true 
        });
        setLocalStream(stream);
      } catch (err) {
        console.error('Error accessing media devices:', err);
        setCameraOn(false);
        setMicOn(false);
      }
    };

    setupMedia();

    return () => {
      // Cleanup: stop tracks when leaving Lobby
      // We don't use the state here to avoid stale closures in the cleanup
    };
  }, [room, config, navigate]);

  // Handle srcObject assignment and track cleanup
  useEffect(() => {
    if (videoRef.current && localStream && cameraOn) {
      videoRef.current.srcObject = localStream;
    }
  }, [localStream, cameraOn]);

  // Immediate cleanup on unmount
  useEffect(() => {
    return () => {
      if (localStream) {
        localStream.getTracks().forEach(track => track.stop());
      }
    };
  }, [localStream]);

  const toggleCamera = () => {
    if (localStream) {
      localStream.getVideoTracks().forEach(track => {
        track.enabled = !cameraOn;
      });
      setCameraOn(!cameraOn);
    }
  };

  const toggleMic = () => {
    if (localStream) {
      localStream.getAudioTracks().forEach(track => {
        track.enabled = !micOn;
      });
      setMicOn(!micOn);
    }
  };

  const handleJoin = () => {
    // Navigate to the meeting with initial states
    navigate('/people-meeting', { 
      state: { 
        room, 
        config, 
        initialCamera: cameraOn, 
        initialMic: micOn 
      } 
    });
  };

  if (!room) return null;

  return (
    <div className="min-h-screen bg-[#0b0c10] text-white flex flex-col items-center justify-center p-6">
      <div className="max-w-5xl w-full grid md:grid-cols-[1fr_400px] gap-12 items-center">
        {/* Video Preview Section */}
        <div className="flex flex-col gap-6">
          <div className="relative aspect-video bg-[#1e1f26] rounded-2xl overflow-hidden shadow-2xl border border-white/5">
            {cameraOn && localStream ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover scale-x-[-1]"
              />
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-[#1E2536] to-[#0E1320]">
                <div className="w-24 h-24 rounded-full bg-white/5 flex items-center justify-center mb-4">
                  <CameraOff size={48} className="text-white/20" />
                </div>
                <p className="text-white/40 font-medium">Your camera is turned off</p>
              </div>
            )}

            {/* In-video controls */}
            <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-4">
              <button
                onClick={toggleMic}
                className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${
                  micOn ? 'bg-white/10 hover:bg-white/20' : 'bg-red-500 hover:bg-red-600'
                }`}
              >
                {micOn ? <Mic size={22} /> : <MicOff size={22} />}
              </button>
              <button
                onClick={toggleCamera}
                className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${
                  cameraOn ? 'bg-white/10 hover:bg-white/20' : 'bg-red-500 hover:bg-red-600'
                }`}
              >
                {cameraOn ? <Camera size={22} /> : <CameraOff size={22} />}
              </button>
            </div>
          </div>
          
          <div className="flex items-center gap-4 justify-center text-white/60 text-sm">
             <div className="flex items-center gap-2 bg-white/5 px-4 py-2 rounded-full">
                <Settings size={16} />
                <span>Check your audio and video</span>
             </div>
          </div>
        </div>

        {/* Info & Join Section */}
        <div className="flex flex-col gap-8">
          <div>
            <h1 className="text-4xl font-bold mb-4">Ready to join?</h1>
            <div className="bg-white/5 rounded-2xl p-6 border border-white/5">
              <h2 className="text-xl font-semibold mb-2">{room.topic}</h2>
              <div className="flex flex-col gap-2 text-white/60">
                <div className="flex items-center gap-2">
                  <Users size={16} />
                  <span>{room.participants?.length || 0} people in meeting</span>
                </div>
                <p className="text-sm">Host: {room.hostName}</p>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <button
              onClick={handleJoin}
              className="w-full bg-[#5b5fc7] hover:bg-[#4e52b1] text-white py-4 rounded-xl font-bold text-lg flex items-center justify-center gap-3 transition-all transform hover:scale-[1.02] active:scale-[0.98]"
            >
              Join now
              <ArrowRight size={20} />
            </button>
            <button
              onClick={() => navigate('/home')}
              className="w-full bg-white/5 hover:bg-white/10 text-white py-4 rounded-xl font-bold transition-all"
            >
              Cancel
            </button>
          </div>

          <p className="text-xs text-center text-white/30 px-6">
            By joining, you agree to the terms of service and privacy policy. 
            Your camera and microphone will be enabled based on your selection.
          </p>
        </div>
      </div>
    </div>
  );
};

export default Lobby;

import { useState, useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import Lenis from 'lenis';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Mic,
  MicOff,
  PhoneOff,
  Plus,
  MessageSquare,
  Lock,
  Unlock,
  Share2,
  Crown,
  UserX,
  Send,
  X,
  Camera,
  ArrowUpRight,
  Volume2,
} from 'lucide-react';

const SOCKET_URL = import.meta.env.DEV ? 'http://localhost:3000' : undefined;
const socket = io(SOCKET_URL, { autoConnect: false });

const LANGUAGES = ['All', 'English', 'Hindi', 'Spanish', 'Japanese', 'French'];

const ICE_SERVERS = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
    {
      urls: 'turn:openrelay.metered.ca:443',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
  ],
};

const EASE_OUT_EXPO = [0.16, 1, 0.3, 1];
const SPRING_SNAPPY = { type: 'spring', stiffness: 360, damping: 30, mass: 0.9 };

function playChime(type = 'join') {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const now = ctx.currentTime;
    if (type === 'join') {
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(660, now + 0.16);
    } else {
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(320, now + 0.18);
    }
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);
  } catch {
    // Ignore autoplay restriction before user interaction
  }
}

export default function App() {
  const [username, setUsername] = useState(
    () => localStorage.getItem('chatabit_name') || 'Guest_' + Math.floor(100 + Math.random() * 900)
  );
  const [avatar, setAvatar] = useState(() => localStorage.getItem('chatabit_avatar') || '');

  const [rooms, setRooms] = useState([]);
  const [selectedLang, setSelectedLang] = useState('All');
  const [activeRoom, setActiveRoom] = useState(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeakingMe, setIsSpeakingMe] = useState(false);
  const [remoteStreams, setRemoteStreams] = useState({});

  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [toast, setToast] = useState('');

  const [newTopic, setNewTopic] = useState('');
  const [newLang, setNewLang] = useState('English');
  const [newLevel, setNewLevel] = useState('Any Level');
  const [newMaxUsers, setNewMaxUsers] = useState(6);

  const localStreamRef = useRef(null);
  const peersRef = useRef({});
  const activeRoomRef = useRef(null);
  const chatBottomRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    activeRoomRef.current = activeRoom;
  }, [activeRoom]);

  useEffect(() => {
    const lenis = new Lenis({
      duration: 1.15,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
    });

    let rafId;
    function raf(time) {
      lenis.raf(time);
      rafId = requestAnimationFrame(raf);
    }
    rafId = requestAnimationFrame(raf);

    return () => {
      cancelAnimationFrame(rafId);
      lenis.destroy();
    };
  }, []);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2800);
  };

  useEffect(() => {
    localStorage.setItem('chatabit_name', username);
  }, [username]);

  useEffect(() => {
    if (avatar) localStorage.setItem('chatabit_avatar', avatar);
  }, [avatar]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isChatOpen]);

  const closeAllPeers = () => {
    Object.values(peersRef.current).forEach((pc) => pc.close());
    peersRef.current = {};
    setRemoteStreams({});
  };

  const createPeerConnection = (peerId) => {
    if (peersRef.current[peerId]) {
      peersRef.current[peerId].close();
    }

    const pc = new RTCPeerConnection(ICE_SERVERS);
    peersRef.current[peerId] = pc;

    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      if (state === 'failed') {
        pc.close();
        delete peersRef.current[peerId];
        socketRef.current?.emit('request-reconnect', { targetId: peerId });
      } else if (state === 'disconnected') {
        setTimeout(() => {
          if (peersRef.current[peerId]?.iceConnectionState === 'disconnected') {
            pc.close();
            delete peersRef.current[peerId];
            socketRef.current?.emit('request-reconnect', { targetId: peerId });
          }
        }, 3000);
      }
    };

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current);
      });
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        socket.emit('ice-candidate', { targetId: peerId, candidate: event.candidate });
      }
    };

    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      if (remoteStream) {
        setRemoteStreams((prev) => ({ ...prev, [peerId]: remoteStream }));
      }
    };

    pc.onconnectionstatechange = () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) {
        setRemoteStreams((prev) => {
          const copy = { ...prev };
          delete copy[peerId];
          return copy;
        });
      }
    };

    return pc;
  };

  useEffect(() => {
    socket.connect();

    socket.on('rooms-update', (serverRooms) => {
      if (Array.isArray(serverRooms)) setRooms(serverRooms);
    });

    socket.on('room-joined', (room) => {
      setActiveRoom(room);
      setMessages([]);
      playChime('join');
    });

    socket.on('room-updated', (updatedRoom) => {
      setActiveRoom(updatedRoom);
    });

    socket.on('room-error', (errMsg) => {
      showToast(errMsg);
    });

    socket.on('user-joined', async ({ peerId }) => {
      playChime('join');
      const pc = createPeerConnection(peerId);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit('webrtc-offer', { targetId: peerId, offer });
    });

    socket.on('webrtc-offer', async ({ senderId, offer }) => {
      const pc = createPeerConnection(senderId);
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      socket.emit('webrtc-answer', { targetId: senderId, answer });
    });
    socket.on('peer-reconnect', async ({ fromId }) => {
      if (!fromId) return;

      if (peersRef.current[fromId]) {
        peersRef.current[fromId].close();
        delete peersRef.current[fromId];
      }

      const pc = createPeerConnection(fromId);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit('webrtc-offer', { targetId: fromId, offer });
    });

    socket.on('webrtc-answer', async ({ senderId, answer }) => {
      const pc = peersRef.current[senderId];
      if (pc) {
        await pc.setRemoteDescription(new RTCSessionDescription(answer));
      }
    });

    socket.on('ice-candidate', async ({ senderId, candidate }) => {
      const pc = peersRef.current[senderId];
      if (pc && candidate) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          // Ignore stale ICE candidates
        }
      }
    });

    socket.on('user-left', ({ peerId }) => {
      playChime('leave');
      if (peersRef.current[peerId]) {
        peersRef.current[peerId].close();
        delete peersRef.current[peerId];
      }
      setRemoteStreams((prev) => {
        const copy = { ...prev };
        delete copy[peerId];
        return copy;
      });
    });

    socket.on('chat-message', (msg) => setMessages((prev) => [...prev, msg]));

    socket.on('kicked', () => {
      closeAllPeers();
      stopLocalAudio();
      setActiveRoom(null);
      playChime('leave');
      showToast('You were removed by the room host.');
    });

    const params = new URLSearchParams(window.location.search);
    const inviteRoomId = params.get('room');
    if (inviteRoomId) {
      socket.once('connect', () => {
        startLocalAudio().then(() => {
          socket.emit('join-room', { roomId: inviteRoomId, username, avatar });
        });
      });
    }

    return () => {
      socket.off('rooms-update');
      socket.off('room-joined');
      socket.off('room-updated');
      socket.off('room-error');
      socket.off('user-joined');
      socket.off('webrtc-offer');
      socket.off('peer-reconnect');
      socket.off('webrtc-answer');
      socket.off('ice-candidate');
      socket.off('user-left');
      socket.off('chat-message');
      socket.off('kicked');
      closeAllPeers();
      socket.disconnect();
    };
  }, []);

  const startLocalAudio = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      localStreamRef.current = stream;

      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      let holdTimeout = null;
      let lastSpeaking = false;

      const checkVolume = () => {
        if (!localStreamRef.current) return;
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        const trackEnabled = localStreamRef.current.getAudioTracks()[0]?.enabled;

        if (avg > 18 && trackEnabled) {
          setIsSpeakingMe(true);
          if (!lastSpeaking && activeRoomRef.current) {
            lastSpeaking = true;
            socket.emit('speaking-state', { roomId: activeRoomRef.current.id, isSpeaking: true });
          }
          clearTimeout(holdTimeout);
          holdTimeout = setTimeout(() => {
            setIsSpeakingMe(false);
            lastSpeaking = false;
            if (activeRoomRef.current) {
              socket.emit('speaking-state', { roomId: activeRoomRef.current.id, isSpeaking: false });
            }
          }, 300);
        }
        requestAnimationFrame(checkVolume);
      };
      checkVolume();
    } catch {
      showToast('Mic unavailable — entered in listen-only mode.');
    }
  };

  const stopLocalAudio = () => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }
    setIsSpeakingMe(false);
  };

  const handleAvatarUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setAvatar(reader.result);
      showToast('Avatar updated.');
    };
    reader.readAsDataURL(file);
  };

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    if (!socket.connected) {
      showToast('Connecting to server... make sure node server.js is running.');
      return;
    }

    await startLocalAudio();
    socket.emit('create-room', {
      topic: newTopic.trim() || `${newLang} Lounge`,
      language: newLang,
      level: newLevel,
      maxUsers: Number(newMaxUsers),
      username,
      avatar,
    });

    setNewTopic('');
    setIsModalOpen(false);
  };

  const handleJoinRoom = async (roomId) => {
    if (!socket.connected) {
      showToast('Connecting to server... make sure node server.js is running.');
      return;
    }

    await startLocalAudio();
    socket.emit('join-room', { roomId, username, avatar });
  };

  const handleLeaveRoom = () => {
    if (socket.connected && activeRoom) {
      socket.emit('leave-room', activeRoom.id);
    }
    closeAllPeers();
    stopLocalAudio();
    playChime('leave');
    setActiveRoom(null);
    setIsMuted(false);
    setIsChatOpen(false);
  };

  const toggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);

    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = !nextMuted));
    }
    if (nextMuted) setIsSpeakingMe(false);

    if (socket.connected && activeRoom) {
      socket.emit('toggle-mute', { roomId: activeRoom.id, isMuted: nextMuted });
    }
  };

  const toggleLock = () => {
    if (!activeRoom) return;
    socket.emit('toggle-lock', activeRoom.id);
    showToast(activeRoom.isLocked ? 'Room unlocked' : 'Room locked');
  };

  const handleKickUser = (targetId) => {
    if (!activeRoom) return;
    socket.emit('kick-user', { roomId: activeRoom.id, targetId });
    showToast('Participant removed.');
  };

  const copyInviteLink = () => {
    navigator.clipboard.writeText(`${window.location.origin}/?room=${activeRoom.id}`);
    showToast('Invite link copied to clipboard.');
  };

  const sendMessage = (e) => {
    e.preventDefault();
    if (!chatInput.trim() || !activeRoom) return;
    socket.emit('chat-message', {
      roomId: activeRoom.id,
      sender: username,
      text: chatInput.trim(),
    });
    setChatInput('');
  };

  const getAvatarSrc = (userObj) =>
    userObj.avatar ||
    `https://api.dicebear.com/9.x/notionists/svg?seed=${encodeURIComponent(userObj.name)}&backgroundColor=16161a`;

  const filteredRooms =
    selectedLang === 'All' ? rooms : rooms.filter((r) => r.language === selectedLang);

  const myId = socket.id;
  const isHostMe = activeRoom?.users.find((u) => u.id === myId)?.isHost;
  const totalOnline = rooms.reduce((acc, r) => acc + r.users.length, 0);

  return (
    <div className="min-h-screen flex flex-col bg-[#08080a] text-[#edece8] relative selection:bg-amber-400/20">
      {Object.entries(remoteStreams).map(([peerId, stream]) => (
        <RemoteAudio key={peerId} stream={stream} />
      ))}

      <div className="noise-overlay" />

      <div
        className="pointer-events-none fixed top-0 left-1/2 -translate-x-1/2 w-[780px] h-[340px] opacity-25 blur-[130px]"
        style={{
          background: 'radial-gradient(circle, rgba(212,168,83,0.28) 0%, rgba(8,8,10,0) 75%)',
        }}
      />

      <header className="sticky top-0 z-30 bg-[#08080a]/75 backdrop-blur-xl border-b border-white/[0.06]">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <button
            onClick={() => activeRoom && handleLeaveRoom()}
            className="flex items-center gap-3 text-left group cursor-pointer"
          >
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-300" />
            </span>
            <span className="font-editorial text-2xl tracking-tight text-[#f5f4f0] font-semibold">
              ChatABit<span className="text-amber-300 italic">.</span>
            </span>
            <span className="hidden md:inline-block font-mono-code text-[11px] uppercase tracking-[0.2em] text-zinc-500 pl-2 border-l border-white/10">
              {totalOnline} live voices
            </span>
          </button>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-full bg-white/[0.03] border border-white/[0.08] focus-within:border-amber-300/40 transition-colors">
              <button
                onClick={() => fileInputRef.current?.click()}
                title="Change Avatar"
                className="relative group w-7 h-7 rounded-full overflow-hidden bg-zinc-900 shrink-0 cursor-pointer"
              >
                <img
                  src={getAvatarSrc({ name: username, avatar })}
                  alt="You"
                  className="w-full h-full object-cover"
                />
                <span className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                  <Camera className="w-3 h-3 text-amber-200" />
                </span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleAvatarUpload}
                className="hidden"
              />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                aria-label="Your display name"
                className="w-24 sm:w-32 bg-transparent text-xs font-medium text-zinc-200 focus:outline-none"
              />
            </div>

            {!activeRoom && (
              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => setIsModalOpen(true)}
                className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#edece8] hover:bg-white text-[#08080a] text-xs font-semibold tracking-wide transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Host Room</span>
              </motion.button>
            )}
          </div>
        </div>
      </header>

      <AnimatePresence mode="wait">
        {!activeRoom ? (
          <motion.main
            key="lobby"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
            className="flex-1 max-w-6xl w-full mx-auto px-5 sm:px-8 pt-12 pb-20"
          >
            <div className="max-w-2xl mb-12">
              <motion.p
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.05, ease: EASE_OUT_EXPO }}
                className="font-mono-code text-[11px] uppercase tracking-[0.25em] text-amber-300/80 mb-3"
              >
                ( Live Audio Lounges )
              </motion.p>
              <motion.h1
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.65, delay: 0.1, ease: EASE_OUT_EXPO }}
                className="font-editorial text-4xl sm:text-6xl leading-[1.06] tracking-tight text-[#f5f4f0] font-normal"
              >
                Where quiet minds meet in{' '}
                <span className="italic text-amber-200/95">real-time voice.</span>
              </motion.h1>
            </div>

            <div className="flex items-center justify-between gap-4 pb-6 mb-8 border-b border-white/[0.06] overflow-x-auto">
              <div className="flex items-center gap-1.5">
                {LANGUAGES.map((lang) => {
                  const active = selectedLang === lang;
                  return (
                    <button
                      key={lang}
                      onClick={() => setSelectedLang(lang)}
                      className={`relative px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${active ? 'text-[#08080a]' : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="activeLangPill"
                          transition={SPRING_SNAPPY}
                          className="absolute inset-0 rounded-full bg-[#edece8]"
                        />
                      )}
                      <span className="relative z-10">{lang}</span>
                    </button>
                  );
                })}
              </div>

              <span className="hidden sm:inline font-mono-code text-[11px] text-zinc-500">
                {filteredRooms.length} {filteredRooms.length === 1 ? 'ROOM' : 'ROOMS'} ACTIVE
              </span>
            </div>

            {filteredRooms.length === 0 ? (
              <div className="text-center py-20 rounded-3xl border border-white/[0.06] bg-[#0e0e12]/60">
                <p className="font-editorial text-3xl text-zinc-300 mb-2">No active lounges yet.</p>
                <p className="text-xs text-zinc-500 mb-6">
                  Click <span className="text-zinc-300">Host Room</span> to open the first live voice session.
                </p>
                <button
                  onClick={() => setIsModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#edece8] text-[#08080a] text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Host Room</span>
                </button>
              </div>
            ) : (
              <motion.div layout className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                <AnimatePresence>
                  {filteredRooms.map((room, index) => {
                    const isFull = room.users.length >= room.maxUsers;
                    return (
                      <motion.article
                        layout
                        key={room.id}
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.96 }}
                        transition={{ duration: 0.45, delay: index * 0.06, ease: EASE_OUT_EXPO }}
                        whileHover={{ y: -4 }}
                        className="group relative flex flex-col justify-between p-6 rounded-2xl bg-[#0e0e12] border border-white/[0.07] hover:border-amber-300/30 transition-colors duration-300"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-5">
                            <div className="flex items-center gap-2 font-mono-code text-[11px] uppercase tracking-wider text-zinc-400">
                              <span className="text-amber-300/90">{room.language}</span>
                              <span className="text-zinc-700">/</span>
                              <span>{room.level}</span>
                            </div>

                            <div className="flex items-center gap-1.5 font-mono-code text-[11px] text-zinc-500 tabular-nums">
                              {room.isLocked && <Lock className="w-3 h-3 text-amber-400" />}
                              <span>
                                {String(room.users.length).padStart(2, '0')} —{' '}
                                {String(room.maxUsers).padStart(2, '0')}
                              </span>
                            </div>
                          </div>

                          <h2 className="font-editorial text-2xl leading-snug text-[#f3f2ee] group-hover:text-white transition-colors mb-6">
                            {room.topic}
                          </h2>
                        </div>

                        <div className="flex items-center justify-between pt-4 border-t border-white/[0.05]">
                          <div className="flex items-center -space-x-2">
                            {room.users.slice(0, 4).map((u) => (
                              <div key={u.id} className="relative">
                                <img
                                  src={getAvatarSrc(u)}
                                  alt={u.name}
                                  title={u.name}
                                  className={`w-8 h-8 rounded-full object-cover bg-zinc-900 ring-2 ${u.isSpeaking && !u.isMuted
                                    ? 'ring-amber-300/80'
                                    : 'ring-[#0e0e12]'
                                    }`}
                                />
                              </div>
                            ))}
                          </div>

                          <button
                            disabled={isFull || room.isLocked}
                            onClick={() => handleJoinRoom(room.id)}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-200 group-hover:text-amber-200 disabled:text-zinc-600 transition-colors cursor-pointer disabled:cursor-not-allowed"
                          >
                            <span>{room.isLocked ? 'Locked' : isFull ? 'Full' : 'Enter Room'}</span>
                            {!room.isLocked && !isFull && (
                              <ArrowUpRight className="w-3.5 h-3.5 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                            )}
                          </button>
                        </div>
                      </motion.article>
                    );
                  })}
                </AnimatePresence>
              </motion.div>
            )}
          </motion.main>
        ) : (
          <motion.div
            key="room"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
            className="flex-1 flex overflow-hidden"
          >
            <div className="flex-1 flex flex-col justify-between px-5 sm:px-8 py-8 overflow-y-auto">
              <div className="max-w-4xl w-full mx-auto flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-white/[0.06]">
                <div>
                  <div className="flex items-center gap-2 font-mono-code text-[11px] uppercase tracking-[0.2em] text-amber-300/80 mb-2">
                    <span>{activeRoom.language}</span>
                    <span className="text-zinc-600">•</span>
                    <span className="text-zinc-400">{activeRoom.level}</span>
                  </div>
                  <h2 className="font-editorial text-3xl sm:text-4xl text-[#f5f4f0] leading-tight">
                    {activeRoom.topic}
                  </h2>
                </div>

                <div className="flex items-center gap-2">
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    onClick={copyInviteLink}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] text-xs font-medium text-zinc-300 transition cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Invite</span>
                  </motion.button>
                  {isHostMe && (
                    <motion.button
                      whileTap={{ scale: 0.96 }}
                      onClick={toggleLock}
                      title={activeRoom.isLocked ? 'Unlock Room' : 'Lock Room'}
                      className="p-2 rounded-full bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] text-zinc-300 transition cursor-pointer"
                    >
                      {activeRoom.isLocked ? (
                        <Lock className="w-3.5 h-3.5 text-amber-300" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5" />
                      )}
                    </motion.button>
                  )}
                </div>
              </div>

              <motion.div
                layout
                className="max-w-4xl w-full mx-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 my-auto py-8"
              >
                <AnimatePresence>
                  {activeRoom.users.map((u) => {
                    const isMe = u.id === myId;
                    const speaking = (isMe ? isSpeakingMe : u.isSpeaking) && !u.isMuted;

                    return (
                      <motion.div
                        layout
                        key={u.id}
                        initial={{ opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.88 }}
                        transition={SPRING_SNAPPY}
                        className={`relative flex flex-col items-center justify-center p-6 rounded-2xl border transition-colors duration-300 ${speaking
                          ? 'bg-[#121217] border-amber-300/40'
                          : 'bg-[#0e0e12] border-white/[0.06]'
                          }`}
                      >
                        {isHostMe && !isMe && (
                          <button
                            onClick={() => handleKickUser(u.id)}
                            title="Remove participant"
                            className="absolute top-3 right-3 p-1.5 rounded-full text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                          >
                            <UserX className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <div className="relative w-16 h-16 sm:w-20 sm:h-20 mb-4 flex items-center justify-center">
                          <AnimatePresence>
                            {speaking && (
                              <motion.span
                                initial={{ opacity: 0, scale: 0.92 }}
                                animate={{
                                  opacity: [0.45, 0.85, 0.45],
                                  scale: [1, 1.1, 1],
                                }}
                                exit={{ opacity: 0, scale: 0.95 }}
                                transition={{
                                  duration: 1.6,
                                  repeat: Infinity,
                                  ease: 'easeInOut',
                                }}
                                className="absolute -inset-1.5 rounded-full border border-amber-300/70 shadow-[0_0_24px_rgba(252,211,77,0.28)] pointer-events-none"
                              />
                            )}
                          </AnimatePresence>

                          <img
                            src={getAvatarSrc(isMe ? { name: username, avatar } : u)}
                            alt={u.name}
                            className="w-full h-full rounded-full object-cover bg-zinc-900 border border-white/10"
                          />

                          {u.isHost && (
                            <span
                              title="Host"
                              className="absolute -top-1 -left-1 w-6 h-6 rounded-full bg-amber-300 text-[#08080a] flex items-center justify-center shadow"
                            >
                              <Crown className="w-3 h-3 fill-current" />
                            </span>
                          )}

                          {u.isMuted && (
                            <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-zinc-900 border border-white/10 text-rose-400 flex items-center justify-center">
                              <MicOff className="w-3 h-3" />
                            </span>
                          )}
                        </div>

                        <p className="text-sm font-medium text-zinc-100 truncate max-w-[130px]">
                          {isMe ? username : u.name}
                        </p>
                        <span className="font-mono-code text-[10px] uppercase tracking-widest text-zinc-500 mt-1 flex items-center gap-1">
                          {speaking ? (
                            <>
                              <Volume2 className="w-2.5 h-2.5 text-amber-300" />
                              <span className="text-amber-300/90">Speaking</span>
                            </>
                          ) : u.isMuted ? (
                            'Muted'
                          ) : isMe ? (
                            'You'
                          ) : (
                            'Listening'
                          )}
                        </span>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </motion.div>

              <div className="sticky bottom-3 max-w-sm w-full mx-auto px-3 py-2.5 rounded-full bg-[#111115]/85 backdrop-blur-2xl border border-white/[0.09] shadow-2xl flex items-center justify-between gap-2">
                <motion.button
                  whileTap={{ scale: 0.92 }}
                  onClick={toggleMute}
                  className={`flex items-center gap-2 px-4 py-2.5 rounded-full text-xs font-medium transition cursor-pointer ${isMuted
                    ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                    : 'bg-white/[0.06] text-zinc-100 hover:bg-white/[0.1]'
                    }`}
                >
                  {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 text-amber-300" />}
                  <span>{isMuted ? 'Unmute' : 'Mic On'}</span>
                </motion.button>

                <motion.button
                  whileTap={{ scale: 0.92 }}
                  onClick={() => setIsChatOpen((prev) => !prev)}
                  className="lg:hidden p-2.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 transition cursor-pointer"
                  title="Chat"
                >
                  <MessageSquare className="w-4 h-4" />
                </motion.button>

                <motion.button
                  whileTap={{ scale: 0.94 }}
                  onClick={handleLeaveRoom}
                  className="flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-rose-500/90 hover:bg-rose-500 text-xs font-semibold text-white transition cursor-pointer"
                >
                  <PhoneOff className="w-3.5 h-3.5" />
                  <span>Leave</span>
                </motion.button>
              </div>
            </div>

            <aside
              className={`fixed inset-y-0 right-0 z-40 w-80 sm:w-96 bg-[#0b0b0e]/95 backdrop-blur-2xl border-l border-white/[0.06] flex flex-col transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] lg:static lg:translate-x-0 ${isChatOpen ? 'translate-x-0' : 'translate-x-full'
                }`}
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.06]">
                <span className="font-mono-code text-[11px] uppercase tracking-[0.2em] text-zinc-400">
                  Room Transcript
                </span>
                <button
                  onClick={() => setIsChatOpen(false)}
                  className="lg:hidden p-1 text-zinc-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {messages.length === 0 && (
                  <p className="font-editorial italic text-lg text-zinc-500 text-center mt-12">
                    Quiet for now — leave a note.
                  </p>
                )}
                {messages.map((msg, idx) => (
                  <motion.div
                    key={idx}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.25 }}
                    className="text-sm leading-relaxed"
                  >
                    <span className="font-mono-code text-[11px] text-amber-300/90 mr-2">
                      {msg.sender}
                    </span>
                    <span className="text-zinc-300 break-words">{msg.text}</span>
                  </motion.div>
                ))}
                <div ref={chatBottomRef} />
              </div>

              <form onSubmit={sendMessage} className="p-4 border-t border-white/[0.06] flex gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Write a message..."
                  className="flex-1 bg-white/[0.03] border border-white/[0.08] rounded-full px-4 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-amber-300/40"
                />
                <motion.button
                  whileTap={{ scale: 0.92 }}
                  type="submit"
                  className="p-2.5 rounded-full bg-[#edece8] hover:bg-white text-[#08080a] transition cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                </motion.button>
              </form>
            </aside>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
              className="w-full max-w-md rounded-3xl bg-[#0e0e12] border border-white/10 p-7 shadow-2xl"
            >
              <div className="flex items-center justify-between mb-6">
                <div>
                  <p className="font-mono-code text-[10px] uppercase tracking-[0.2em] text-amber-300/80 mb-1">
                    New Session
                  </p>
                  <h2 className="font-editorial text-2xl text-white">Open a Voice Room</h2>
                </div>
                <button
                  onClick={() => setIsModalOpen(false)}
                  className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/5 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleCreateRoom} className="space-y-4">
                <div>
                  <label className="block font-mono-code text-[11px] uppercase tracking-wider text-zinc-400 mb-2">
                    Topic
                  </label>
                  <input
                    type="text"
                    value={newTopic}
                    onChange={(e) => setNewTopic(e.target.value)}
                    placeholder="e.g., Late Night Systems & Music"
                    className="w-full bg-[#08080a] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-amber-300/50"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-mono-code text-[11px] uppercase tracking-wider text-zinc-400 mb-2">
                      Language
                    </label>
                    <select
                      value={newLang}
                      onChange={(e) => setNewLang(e.target.value)}
                      className="w-full bg-[#08080a] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-amber-300/50"
                    >
                      <option>English</option>
                      <option>Hindi</option>
                      <option>Spanish</option>
                      <option>Japanese</option>
                      <option>French</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-mono-code text-[11px] uppercase tracking-wider text-zinc-400 mb-2">
                      Proficiency
                    </label>
                    <select
                      value={newLevel}
                      onChange={(e) => setNewLevel(e.target.value)}
                      className="w-full bg-[#08080a] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-amber-300/50"
                    >
                      <option>Any Level</option>
                      <option>Beginner</option>
                      <option>Intermediate</option>
                      <option>Advanced</option>
                    </select>
                  </div>
                </div>

                <div>
                  <div className="flex justify-between font-mono-code text-[11px] uppercase tracking-wider text-zinc-400 mb-2">
                    <span>Capacity</span>
                    <span className="text-amber-300">{newMaxUsers} Seats</span>
                  </div>
                  <input
                    type="range"
                    min="2"
                    max="12"
                    value={newMaxUsers}
                    onChange={(e) => setNewMaxUsers(e.target.value)}
                    className="w-full accent-amber-300"
                  />
                </div>

                <motion.button
                  whileTap={{ scale: 0.98 }}
                  type="submit"
                  className="w-full py-3 rounded-full bg-[#edece8] hover:bg-white text-xs font-semibold uppercase tracking-widest text-[#08080a] transition mt-3 cursor-pointer"
                >
                  Launch Room
                </motion.button>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
            className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#141419] border border-white/15 font-mono-code text-[11px] text-zinc-200 shadow-2xl"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function RemoteAudio({ stream }) {
  const audioRef = useRef(null);
  useEffect(() => {
    const el = audioRef.current;
    if (el && stream) {
      el.srcObject = stream;
      el.play().catch((err) => console.warn('Audio autoplay blocked:', err));
    }
  }, [stream]);
  return <audio ref={audioRef} autoPlay playsInline />;
}


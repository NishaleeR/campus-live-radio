(function () {
  'use strict';

  const { el, clearEl, formatDuration, formatTimestamp, toast, showAlert, bindSidebarToggle } = window.RadioUI;

  let socket = null;
  let audioEngine = null;
  let publisher = null;
  let broadcastState = null;
  let elapsedTimer = null;
  let lastSpeakEmit = 0;
  let lastSyncEmit = 0;

  const els = {
    adminName: document.getElementById('admin-name'),
    statusBadge: document.getElementById('live-status-badge'),
    statusText: document.getElementById('live-status-text'),
    lkStatus: document.getElementById('lk-status'),
    rjNameKpi: document.getElementById('kpi-rj'),
    listenersKpi: document.getElementById('kpi-listeners'),
    durationKpi: document.getElementById('kpi-duration'),
    songKpi: document.getElementById('kpi-song'),
    goLiveBtn: document.getElementById('go-live-btn'),
    endBtn: document.getElementById('end-broadcast-btn'),
    resumeAudioBtn: document.getElementById('resume-audio-btn'),
    micAlert: document.getElementById('mic-alert'),
    tabAlert: document.getElementById('tab-alert'),
    modeButtons: document.querySelectorAll('[data-mode]'),
    micMuteBtn: document.getElementById('mic-mute-btn'),
    retryMicBtn: document.getElementById('retry-mic-btn'),
    ecToggle: document.getElementById('ec-toggle'),
    nsToggle: document.getElementById('ns-toggle'),
    micVol: document.getElementById('mic-vol'),
    micVolLbl: document.getElementById('mic-vol-lbl'),
    musicVol: document.getElementById('music-vol'),
    musicVolLbl: document.getElementById('music-vol-lbl'),
    masterVol: document.getElementById('master-vol'),
    masterVolLbl: document.getElementById('master-vol-lbl'),
    monitorVol: document.getElementById('monitor-vol'),
    monitorVolLbl: document.getElementById('monitor-vol-lbl'),
    micMeter: document.getElementById('mic-meter'),
    musicMeter: document.getElementById('music-meter'),
    masterMeter: document.getElementById('master-meter'),
    deckAudio: document.getElementById('deck-audio'),
    deckArtwork: document.getElementById('deck-artwork'),
    deckTitle: document.getElementById('deck-title'),
    deckArtist: document.getElementById('deck-artist'),
    deckTime: document.getElementById('deck-time'),
    deckSeek: document.getElementById('deck-seek'),
    playBtn: document.getElementById('deck-play-btn'),
    pauseBtn: document.getElementById('deck-pause-btn'),
    skipBtn: document.getElementById('deck-skip-btn'),
    queueList: document.getElementById('admin-queue-list'),
    annForm: document.getElementById('announcement-form'),
    annInput: document.getElementById('announcement-input'),
    annList: document.getElementById('admin-announcement-list'),
  };

  function updateElapsedTimer() {
    if (elapsedTimer) clearInterval(elapsedTimer);
    if (!broadcastState || broadcastState.status !== 'live' || !broadcastState.startedAt) {
      els.durationKpi.textContent = '0:00';
      return;
    }
    const tick = () => {
      const sec = Math.max(0, (Date.now() - new Date(broadcastState.startedAt).getTime()) / 1000);
      els.durationKpi.textContent = formatDuration(sec);
    };
    tick();
    elapsedTimer = setInterval(tick, 1000);
  }

  function renderModeButtons(mode) {
    els.modeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
  }

  function renderQueue(songs, activeSongId) {
    clearEl(els.queueList);
    if (!songs || songs.length === 0) {
      els.queueList.append(
        el('p', { className: 'subtle', text: 'Playlist is empty. Add songs from Music Library or Playlist page.' })
      );
      return;
    }
    for (const song of songs) {
      const isCurrent = activeSongId && song.id === activeSongId;
      const row = el('div', { className: `list-item${isCurrent ? ' active-song' : ''}` }, [
        el('img', {
          className: 'list-item-thumb',
          src: song.albumArtwork || '/assets/default-artwork.svg',
          alt: song.title,
        }),
        el('div', { className: 'list-item-body' }, [
          el('div', { className: 'list-item-title', text: song.title }),
          el('div', { className: 'list-item-sub', text: `${song.artist} · ${formatDuration(song.duration)}` }),
        ]),
        el('button', {
          type: 'button',
          className: isCurrent ? 'btn btn-sm btn-primary' : 'btn btn-sm',
          text: isCurrent ? 'Playing' : 'Play',
          onClick: () => selectSong(song),
        }),
      ]);
      els.queueList.append(row);
    }
  }

  function renderAnnouncements(items) {
    clearEl(els.annList);
    if (!items || items.length === 0) {
      els.annList.append(el('p', { className: 'subtle', text: 'No announcements sent in this broadcast.' }));
      return;
    }
    for (const ann of items) {
      els.annList.append(
        el('div', { className: 'announcement-item' }, [
          el('p', { text: ann.message }),
          el('div', { className: 'subtle', text: formatTimestamp(ann.createdAt) }),
        ])
      );
    }
  }

  function renderState(state) {
    broadcastState = state;
    const isLive = state.status === 'live';

    els.statusBadge.className = isLive ? 'badge badge-live' : 'badge badge-off';
    els.statusText.textContent = isLive ? 'ON AIR' : 'OFF AIR';
    els.rjNameKpi.textContent = state.rjName || els.adminName.textContent || '—';
    els.listenersKpi.textContent = String(state.listenerCount ?? 0);

    const activeSong = isLive ? state.currentSong : state.playlistCurrentSong;
    els.songKpi.textContent = activeSong ? activeSong.title : 'No Track';
    els.deckTitle.textContent = activeSong ? activeSong.title : 'Select a song from queue';
    els.deckArtist.textContent = activeSong ? activeSong.artist : '—';
    els.deckArtwork.src = activeSong?.albumArtwork || '/assets/default-artwork.svg';

    els.goLiveBtn.classList.toggle('hidden', isLive);
    els.endBtn.classList.toggle('hidden', !isLive);

    // Show Resume Audio button if broadcast is live on server (e.g. after RJ page refresh)
    // but this tab isn't actively publishing to LiveKit yet.
    const needsResume = isLive && (!publisher || !publisher.isLive());
    els.resumeAudioBtn.classList.toggle('hidden', !needsResume);

    renderModeButtons(state.mode || 'music_only');
    renderQueue(state.queue || [], activeSong?.id || null);
    renderAnnouncements(state.announcements || []);
    updateElapsedTimer();

    // Load deck source without resetting playback if already pointing at this track
    if (activeSong && activeSong.audioFileUrl) {
      const targetSrc = new URL(activeSong.audioFileUrl, window.location.origin).href;
      if (els.deckAudio.src !== targetSrc) {
        els.deckAudio.src = activeSong.audioFileUrl;
        if (state.playback && state.playback.songId === activeSong.id && state.playback.positionSec > 1) {
          els.deckAudio.currentTime = state.playback.positionSec;
        }
      }
    }
  }

  async function ensureAudioInitialized({ requestMic = true } = {}) {
    await audioEngine.init();
    await audioEngine.requestWakeLock();
    if (requestMic && !audioEngine.micAvailable) {
      const res = await audioEngine.enableMicrophone();
      if (!res.ok) {
        showAlert(els.micAlert, res.error, 'warn');
        els.retryMicBtn.classList.remove('hidden');
      } else {
        showAlert(els.micAlert, '');
        els.retryMicBtn.classList.add('hidden');
      }
    }
    return audioEngine.getMixedTrack();
  }

  async function connectPublisher() {
    const mixedTrack = await ensureAudioInitialized({ requestMic: true });
    const tokenData = await window.RadioAPI.post('/api/livekit/token');
    await publisher.connectAndPublish({
      url: tokenData.url,
      token: tokenData.token,
      mixedTrack,
    });
    els.resumeAudioBtn.classList.add('hidden');
  }

  async function handleGoLive() {
    els.goLiveBtn.disabled = true;
    try {
      // Unlock Web Audio & request mic inside click gesture BEFORE/WITH starting broadcast
      await ensureAudioInitialized({ requestMic: true });
      const state = await window.RadioAPI.post('/api/broadcast/start');
      renderState(state);

      // Connect & publish single mixed track to LiveKit Cloud
      try {
        await connectPublisher();
        toast('You are ON AIR!', 'success');
      } catch (lkErr) {
        els.lkStatus.textContent = `Audio Error: ${lkErr.message}`;
        showAlert(
          els.micAlert,
          `Broadcast state is LIVE, but LiveKit audio publishing failed: ${lkErr.message}. Configure LIVEKIT_* in .env and click "Resume Live Audio".`,
          'warn'
        );
        els.resumeAudioBtn.classList.remove('hidden');
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      els.goLiveBtn.disabled = false;
    }
  }

  async function handleResumeAudio() {
    els.resumeAudioBtn.disabled = true;
    try {
      await connectPublisher();
      toast('Live audio stream reconnected.', 'success');
      showAlert(els.micAlert, '');
    } catch (err) {
      toast(err.message, 'error');
      showAlert(els.micAlert, `Could not reconnect LiveKit audio: ${err.message}`, 'warn');
    } finally {
      els.resumeAudioBtn.disabled = false;
    }
  }

  async function handleEndBroadcast() {
    if (!window.confirm('End the live broadcast for all listeners?')) return;
    els.endBtn.disabled = true;
    try {
      els.deckAudio.pause();
      if (publisher) await publisher.disconnect();
      audioEngine.releaseWakeLock();
      const state = await window.RadioAPI.post('/api/broadcast/end');
      renderState(state);
      toast('Broadcast ended. Listeners now see OFF AIR.', 'info');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      els.endBtn.disabled = false;
    }
  }

  async function selectSong(song) {
    try {
      await audioEngine.init();
      els.deckAudio.src = song.audioFileUrl;
      await els.deckAudio.play();
      await window.RadioAPI.post('/api/broadcast/playback', {
        action: 'select',
        songId: song.id,
        positionSec: 0,
      });
      if (audioEngine.mode === 'mic_only') {
        await setMode('mic_music');
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function handlePlay() {
    try {
      await audioEngine.init();
      if (!els.deckAudio.src && broadcastState?.queue?.[0]) {
        await selectSong(broadcastState.queue[0]);
        return;
      }
      if (!els.deckAudio.src) {
        toast('Add songs to the playlist first.', 'error');
        return;
      }
      await els.deckAudio.play();
      await window.RadioAPI.post('/api/broadcast/playback', {
        action: els.deckAudio.currentTime > 1 ? 'resume' : 'play',
        positionSec: els.deckAudio.currentTime || 0,
      });
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function handlePause() {
    els.deckAudio.pause();
    try {
      await window.RadioAPI.post('/api/broadcast/playback', {
        action: 'pause',
        positionSec: els.deckAudio.currentTime || 0,
      });
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function handleSkip() {
    try {
      const state = await window.RadioAPI.post('/api/broadcast/playback', { action: 'skip' });
      renderState(state);
      if (state.currentSong || state.playlistCurrentSong) {
        await audioEngine.init();
        els.deckAudio.src = (state.currentSong || state.playlistCurrentSong).audioFileUrl;
        await els.deckAudio.play();
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function setMode(mode) {
    if (mode !== 'music_only' && !audioEngine.micAvailable) {
      const res = await audioEngine.enableMicrophone();
      if (!res.ok) {
        showAlert(els.micAlert, res.error, 'warn');
        els.retryMicBtn.classList.remove('hidden');
        return;
      }
    }
    audioEngine.setMode(mode);
    renderModeButtons(mode);
    if (socket && socket.connected) {
      socket.emit('admin:set-mode', { mode, micMuted: audioEngine.micMuted });
    } else {
      window.RadioAPI.post('/api/broadcast/mode', { mode, micMuted: audioEngine.micMuted }).catch(() => {});
    }
  }

  async function init() {
    const user = await window.RadioAuth.requireSession('admin');
    if (!user) return;
    window.RadioAuth.wireLogoutButtons();
    bindSidebarToggle();
    els.adminName.textContent = user.name;
    els.rjNameKpi.textContent = user.name;

    audioEngine = new window.RadioAudioEngine(els.deckAudio);
    publisher = new window.LiveKitRadioPublisher();

    publisher.onStatus(({ state, detail }) => {
      els.lkStatus.textContent = detail || state;
      const isLive = broadcastState && broadcastState.status === 'live';
      els.resumeAudioBtn.classList.toggle('hidden', !isLive || publisher.isLive());
    });

    audioEngine.onMeters(({ micLevel, musicLevel, masterLevel, speaking }) => {
      els.micMeter.style.width = `${Math.round(micLevel * 100)}%`;
      els.musicMeter.style.width = `${Math.round(musicLevel * 100)}%`;
      els.masterMeter.style.width = `${Math.round(masterLevel * 100)}%`;

      const now = Date.now();
      if (socket && socket.connected && broadcastState?.status === 'live' && now - lastSpeakEmit > 160) {
        lastSpeakEmit = now;
        socket.emit('rj:speaking', { speaking, level: micLevel });
      }
    });

    audioEngine.onMicStateChange((info) => {
      els.micMuteBtn.textContent = info.muted ? 'Unmute Mic' : 'Mute Mic';
      renderModeButtons(info.mode);
      if (!info.available && info.error) {
        showAlert(els.micAlert, info.error, 'warn');
        els.retryMicBtn.classList.remove('hidden');
      } else if (info.available) {
        showAlert(els.micAlert, '');
        els.retryMicBtn.classList.add('hidden');
      }
    });

    audioEngine.onVisibilityWarning(({ hidden }) => {
      if (hidden && broadcastState?.status === 'live') {
        showAlert(
          els.tabAlert,
          'Tab is backgrounded. Keep this window open so your browser does not throttle the live mixer.',
          'warn'
        );
      } else {
        showAlert(els.tabAlert, '');
      }
    });

    // Transport & audio deck events
    els.deckAudio.addEventListener('timeupdate', () => {
      const cur = els.deckAudio.currentTime || 0;
      const dur = els.deckAudio.duration || 0;
      els.deckTime.textContent = `${formatDuration(cur)} / ${formatDuration(dur)}`;
      if (dur > 0) els.deckSeek.value = String(Math.round((cur / dur) * 100));

      const now = Date.now();
      if (socket && socket.connected && broadcastState?.status === 'live' && now - lastSyncEmit > 2500) {
        lastSyncEmit = now;
        socket.emit('admin:playback-state', {
          playing: !els.deckAudio.paused,
          songId: broadcastState.currentSong?.id || null,
          positionSec: cur,
          duration: dur,
        });
      }
    });

    els.deckAudio.addEventListener('ended', () => {
      if (broadcastState?.queue?.length > 1) {
        handleSkip();
      }
    });

    els.deckSeek.addEventListener('input', () => {
      const dur = els.deckAudio.duration || 0;
      if (dur > 0) {
        els.deckAudio.currentTime = (Number(els.deckSeek.value) / 100) * dur;
      }
    });

    // Button listeners
    els.goLiveBtn.addEventListener('click', handleGoLive);
    els.endBtn.addEventListener('click', handleEndBroadcast);
    els.resumeAudioBtn.addEventListener('click', handleResumeAudio);
    els.playBtn.addEventListener('click', handlePlay);
    els.pauseBtn.addEventListener('click', handlePause);
    els.skipBtn.addEventListener('click', handleSkip);

    els.modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => setMode(btn.dataset.mode));
    });

    els.micMuteBtn.addEventListener('click', () => {
      const next = audioEngine.setMicMuted(!audioEngine.micMuted);
      els.micMuteBtn.textContent = next ? 'Unmute Mic' : 'Mute Mic';
      if (socket && socket.connected) {
        socket.emit('admin:set-mode', { mode: audioEngine.mode, micMuted: next });
      }
    });

    els.retryMicBtn.addEventListener('click', async () => {
      await audioEngine.init();
      const res = await audioEngine.enableMicrophone();
      if (res.ok) toast('Microphone connected!', 'success');
      else toast(res.error, 'error');
    });

    els.ecToggle.addEventListener('change', async () => {
      await audioEngine.setMicProcessing({ echoCancellation: els.ecToggle.checked });
      toast(`Echo cancellation ${els.ecToggle.checked ? 'enabled' : 'disabled'}`, 'info');
    });

    els.nsToggle.addEventListener('change', async () => {
      await audioEngine.setMicProcessing({ noiseSuppression: els.nsToggle.checked });
      toast(`Noise suppression ${els.nsToggle.checked ? 'enabled' : 'disabled'}`, 'info');
    });

    // Volume sliders
    els.micVol.addEventListener('input', () => {
      audioEngine.setMicVolume(Number(els.micVol.value) / 100);
      els.micVolLbl.textContent = `${els.micVol.value}%`;
    });
    els.musicVol.addEventListener('input', () => {
      audioEngine.setMusicVolume(Number(els.musicVol.value) / 100);
      els.musicVolLbl.textContent = `${els.musicVol.value}%`;
    });
    els.masterVol.addEventListener('input', () => {
      audioEngine.setMasterVolume(Number(els.masterVol.value) / 100);
      els.masterVolLbl.textContent = `${els.masterVol.value}%`;
    });
    els.monitorVol.addEventListener('input', () => {
      audioEngine.setLocalMonitorVolume(Number(els.monitorVol.value) / 100);
      els.monitorVolLbl.textContent = `${els.monitorVol.value}%`;
    });

    // Announcements
    els.annForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const message = els.annInput.value.trim();
      if (!message) return;
      try {
        await window.RadioAPI.post('/api/announcements', { message });
        els.annInput.value = '';
        toast('Announcement sent to listeners!', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    socket = window.connectRadioSocket({
      onState: (state) => renderState(state),
      onListenerCount: ({ count }) => {
        els.listenersKpi.textContent = String(count);
        if (broadcastState) broadcastState.listenerCount = count;
      },
      onAnnouncement: (ann) => {
        if (broadcastState) {
          broadcastState.announcements = [ann, ...(broadcastState.announcements || [])].slice(0, 25);
          renderAnnouncements(broadcastState.announcements);
        }
      },
      onAdminError: (err) => toast(err.message || 'Admin socket error', 'error'),
    });
  }

  init();
})();

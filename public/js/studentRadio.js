(function () {
  'use strict';

  const { el, clearEl, formatDuration, formatTimestamp, toast } = window.RadioUI;
  const OFFLINE_MESSAGE = 'THE RADIO IS CURRENTLY OFF AIR';

  let currentState = null;
  let subscriber = null;
  let socket = null;
  let isListeningIntent = false;
  let elapsedTimer = null;

  const els = {
    userChip: document.getElementById('user-chip'),
    onairBadge: document.getElementById('onair-badge'),
    onairText: document.getElementById('onair-text'),
    listenerCount: document.getElementById('listener-count'),
    liveDuration: document.getElementById('live-duration'),
    liveSection: document.getElementById('live-section'),
    offlineSection: document.getElementById('offline-section'),
    offlineHeading: document.getElementById('offline-heading'),
    rjReconnectBanner: document.getElementById('rj-reconnect-banner'),
    artwork: document.getElementById('now-artwork'),
    title: document.getElementById('now-title'),
    artist: document.getElementById('now-artist'),
    rjName: document.getElementById('rj-name'),
    rjSpeaking: document.getElementById('rj-speaking-pill'),
    streamStatus: document.getElementById('stream-status'),
    listenBtn: document.getElementById('listen-btn'),
    muteBtn: document.getElementById('mute-btn'),
    volumeSlider: document.getElementById('volume-slider'),
    volumeLabel: document.getElementById('volume-label'),
    vizRow: document.getElementById('viz-row'),
    upcomingList: document.getElementById('upcoming-list'),
    recentList: document.getElementById('recent-list'),
    announcementList: document.getElementById('announcement-list'),
    audioEl: document.getElementById('radio-audio'),
  };

  function buildVisualizer() {
    if (!els.vizRow) return [];
    clearEl(els.vizRow);
    const bars = [];
    for (let i = 0; i < 24; i += 1) {
      const bar = el('span', { className: 'viz-bar' });
      els.vizRow.append(bar);
      bars.push(bar);
    }
    return bars;
  }

  const vizBars = buildVisualizer();

  function updateVisualizer(level = 0) {
    const active = subscriber && subscriber.connected && level > 0.01;
    for (let i = 0; i < vizBars.length; i += 1) {
      const bar = vizBars[i];
      if (!active) {
        bar.style.height = '6px';
        bar.style.opacity = '0.3';
      } else {
        const wave = 0.55 + 0.45 * Math.sin(Date.now() / 160 + i * 0.55);
        const h = Math.max(6, Math.round(6 + level * wave * 30));
        bar.style.height = `${h}px`;
        bar.style.opacity = String(0.45 + level * 0.55);
      }
    }
  }

  function renderSongList(container, items, emptyText, isRecent = false) {
    clearEl(container);
    if (!items || items.length === 0) {
      container.append(el('p', { className: 'subtle', text: emptyText }));
      return;
    }
    for (const song of items) {
      const row = el('div', { className: 'list-item' }, [
        el('img', {
          className: 'list-item-thumb',
          src: song.albumArtwork || '/assets/default-artwork.svg',
          alt: song.title || 'Track artwork',
        }),
        el('div', { className: 'list-item-body' }, [
          el('div', { className: 'list-item-title', text: song.title || 'Untitled Track' }),
          el('div', {
            className: 'list-item-sub',
            text: isRecent
              ? `${song.artist || 'Unknown Artist'} · ${formatTimestamp(song.playedAt)}`
              : song.artist || 'Unknown Artist',
          }),
        ]),
        el('span', { className: 'subtle mono', text: formatDuration(song.duration) }),
      ]);
      container.append(row);
    }
  }

  function renderAnnouncements(items) {
    clearEl(els.announcementList);
    if (!items || items.length === 0) {
      els.announcementList.append(el('p', { className: 'subtle', text: 'No announcements yet.' }));
      return;
    }
    for (const ann of items) {
      els.announcementList.append(
        el('div', { className: 'announcement-item' }, [
          el('p', { text: ann.message }),
          el('div', {
            className: 'subtle',
            text: `${ann.rjName || 'RJ'} · ${formatTimestamp(ann.createdAt)}`,
          }),
        ])
      );
    }
  }

  function updateElapsedTimer() {
    if (elapsedTimer) clearInterval(elapsedTimer);
    if (!currentState || currentState.status !== 'live' || !currentState.startedAt) {
      els.liveDuration.textContent = '0:00';
      return;
    }
    const tick = () => {
      const sec = Math.max(0, (Date.now() - new Date(currentState.startedAt).getTime()) / 1000);
      els.liveDuration.textContent = formatDuration(sec);
    };
    tick();
    elapsedTimer = setInterval(tick, 1000);
  }

  function setSpeakingUI(speaking) {
    if (!els.rjSpeaking) return;
    const show = Boolean(currentState && currentState.status === 'live' && speaking);
    els.rjSpeaking.classList.toggle('hidden', !show);
  }

  function renderState(state) {
    currentState = state;
    const isLive = state && state.status === 'live';

    els.listenerCount.textContent = String(state?.listenerCount ?? 0);

    if (isLive) {
      els.onairBadge.className = 'badge badge-live';
      els.onairText.textContent = 'ON AIR';
      els.liveSection.classList.remove('hidden');
      els.offlineSection.classList.add('hidden');
      els.rjReconnectBanner.classList.toggle('hidden', state.rjConnected !== false);

      const song = state.currentSong;
      els.artwork.src = song?.albumArtwork || '/assets/default-artwork.svg';
      els.title.textContent = song?.title || 'Live Broadcast';
      els.artist.textContent = song?.artist || (state.mode === 'mic_only' ? 'RJ Mic Live' : 'Campus Live Radio');
      els.rjName.textContent = `RJ: ${state.rjName || 'Campus RJ'}`;
      setSpeakingUI(state.rjSpeaking);

      renderSongList(els.upcomingList, state.upcoming, 'No upcoming songs queued.');
      renderSongList(els.recentList, state.recentlyPlayed, 'No songs played yet.', true);
      renderAnnouncements(state.announcements);
      updateElapsedTimer();
    } else {
      els.onairBadge.className = 'badge badge-off';
      els.onairText.textContent = 'OFF AIR';
      els.liveSection.classList.add('hidden');
      els.offlineSection.classList.remove('hidden');
      els.offlineHeading.textContent = state?.offlineMessage || OFFLINE_MESSAGE;
      els.rjReconnectBanner.classList.add('hidden');
      setSpeakingUI(false);
      updateVisualizer(0);
      renderSongList(els.upcomingList, [], 'Queue appears when live.');
      renderSongList(els.recentList, [], 'Recent tracks appear when live.', true);
      renderAnnouncements([]);
      updateElapsedTimer();

      if (isListeningIntent) {
        stopListening();
      }
    }
  }

  async function startListening() {
    if (!currentState || currentState.status !== 'live') {
      toast(OFFLINE_MESSAGE, 'error');
      return;
    }
    isListeningIntent = true;
    els.listenBtn.disabled = true;
    els.listenBtn.textContent = 'Connecting…';
    els.streamStatus.textContent = 'Requesting stream access…';

    try {
      const tokenData = await window.RadioAPI.post('/api/livekit/token');
      await subscriber.connectAndListen({ url: tokenData.url, token: tokenData.token });
      els.listenBtn.textContent = 'Pause';
    } catch (err) {
      isListeningIntent = false;
      els.listenBtn.textContent = 'Listen Live';
      els.streamStatus.textContent = err.message;
      toast(err.message, 'error');
    } finally {
      els.listenBtn.disabled = false;
    }
  }

  async function stopListening() {
    isListeningIntent = false;
    if (subscriber) await subscriber.disconnect();
    els.listenBtn.textContent = 'Listen Live';
    els.streamStatus.textContent = 'Paused';
    updateVisualizer(0);
  }

  async function init() {
    const user = await window.RadioAuth.requireSession();
    if (!user) return;

    window.RadioAuth.wireLogoutButtons();
    if (els.userChip) els.userChip.textContent = user.name;

    // Show admin link only if an admin views the student radio page
    const adminNavLink = document.getElementById('admin-nav-link');
    if (adminNavLink && user.role === 'admin') {
      adminNavLink.classList.remove('hidden');
    }

    subscriber = new window.LiveKitRadioSubscriber(els.audioEl);
    subscriber.onStatus(({ state, detail }) => {
      els.streamStatus.textContent = detail || state;
      if (state === 'listening') {
        els.listenBtn.textContent = 'Pause';
      } else if (state === 'disconnected' && !isListeningIntent) {
        els.listenBtn.textContent = 'Listen Live';
      }
    });
    subscriber.onLevel(({ level }) => updateVisualizer(level));

    // Read-only debug handle for verifying incoming audio levels in browser tests
    window.__radioDebug = {
      getAudioStats: () => subscriber.getAudioStats(),
      getState: () => currentState,
    };

    els.listenBtn.addEventListener('click', () => {
      if (isListeningIntent) stopListening();
      else startListening();
    });

    els.volumeSlider.addEventListener('input', () => {
      const vol = Number(els.volumeSlider.value) / 100;
      subscriber.setVolume(vol);
      els.volumeLabel.textContent = `${els.volumeSlider.value}%`;
    });

    els.muteBtn.addEventListener('click', () => {
      const next = !subscriber.muted;
      subscriber.setMuted(next);
      els.muteBtn.textContent = next ? 'Unmute' : 'Mute';
    });

    socket = window.connectRadioSocket({
      onState: (state) => renderState(state),
      onListenerCount: ({ count }) => {
        els.listenerCount.textContent = String(count);
        if (currentState) currentState.listenerCount = count;
      },
      onRjSpeaking: ({ speaking }) => setSpeakingUI(speaking),
      onRjConnection: ({ connected }) => {
        if (currentState && currentState.status === 'live') {
          currentState.rjConnected = connected;
          els.rjReconnectBanner.classList.toggle('hidden', connected);
        }
      },
      onAnnouncement: (ann) => {
        if (currentState) {
          currentState.announcements = [ann, ...(currentState.announcements || [])].slice(0, 25);
          renderAnnouncements(currentState.announcements);
        }
        toast(`Announcement: ${ann.message}`, 'info');
      },
      onEnded: (payload) => {
        stopListening();
        toast(payload?.offlineMessage || OFFLINE_MESSAGE, 'info');
        if (currentState) {
          currentState.status = 'offline';
          renderState(currentState);
        }
      },
    });
  }

  init();
})();

(function () {
  'use strict';

  const { el, clearEl, formatDuration, toast, bindSidebarToggle } = window.RadioUI;

  const els = {
    adminName: document.getElementById('admin-name'),
    playlistList: document.getElementById('playlist-list'),
    libraryList: document.getElementById('available-library-list'),
  };

  let playlistSongs = [];
  let currentSongId = null;
  let librarySongs = [];
  let draggedIndex = null;

  async function refresh() {
    try {
      const [plData, libData] = await Promise.all([
        window.RadioAPI.get('/api/playlist'),
        window.RadioAPI.get('/api/songs'),
      ]);
      playlistSongs = plData.playlist.songs || [];
      currentSongId = plData.playlist.currentSong?.id || null;
      librarySongs = libData.songs || [];
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function persistOrder() {
    const songIds = playlistSongs.map((s) => s.id);
    const data = await window.RadioAPI.put('/api/playlist/reorder', { songIds });
    playlistSongs = data.playlist.songs || [];
    currentSongId = data.playlist.currentSong?.id || null;
    render();
    toast('Playlist order saved', 'success');
  }

  function moveItem(from, to) {
    if (to < 0 || to >= playlistSongs.length || from === to) return;
    const [moved] = playlistSongs.splice(from, 1);
    playlistSongs.splice(to, 0, moved);
    persistOrder().catch((err) => toast(err.message, 'error'));
  }

  function render() {
    clearEl(els.playlistList);
    if (playlistSongs.length === 0) {
      els.playlistList.append(el('p', { className: 'subtle', text: 'Your playlist is empty. Add songs from the right panel.' }));
    } else {
      playlistSongs.forEach((song, idx) => {
        const isCurrent = currentSongId === song.id;
        const row = el(
          'div',
          {
            className: `playlist-row${isCurrent ? ' active-song' : ''}`,
            draggable: 'true',
            onDragstart: () => {
              draggedIndex = idx;
              row.classList.add('dragging');
            },
            onDragend: () => {
              draggedIndex = null;
              row.classList.remove('dragging');
            },
            onDragover: (e) => e.preventDefault(),
            onDrop: (e) => {
              e.preventDefault();
              if (draggedIndex !== null && draggedIndex !== idx) {
                moveItem(draggedIndex, idx);
              }
            },
          },
          [
            el('span', { className: 'subtle mono', text: String(idx + 1).padStart(2, '0') }),
            el('img', {
              className: 'list-item-thumb',
              src: song.albumArtwork || '/assets/default-artwork.svg',
              alt: song.title,
            }),
            el('div', { className: 'list-item-body' }, [
              el('div', { className: 'list-item-title', text: song.title }),
              el('div', { className: 'list-item-sub', text: `${song.artist} · ${formatDuration(song.duration)}` }),
            ]),
            el('div', { className: 'action-group' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-sm btn-ghost',
                text: '↑',
                disabled: idx === 0,
                onClick: () => moveItem(idx, idx - 1),
              }),
              el('button', {
                type: 'button',
                className: 'btn btn-sm btn-ghost',
                text: '↓',
                disabled: idx === playlistSongs.length - 1,
                onClick: () => moveItem(idx, idx + 1),
              }),
              el('button', {
                type: 'button',
                className: isCurrent ? 'btn btn-sm btn-primary' : 'btn btn-sm',
                text: isCurrent ? 'Current' : 'Set Current',
                onClick: async () => {
                  try {
                    await window.RadioAPI.post('/api/playlist/current', { songId: song.id });
                    toast(`"${song.title}" set as current song`, 'success');
                    await refresh();
                  } catch (err) {
                    toast(err.message, 'error');
                  }
                },
              }),
              el('button', {
                type: 'button',
                className: 'btn btn-sm btn-danger',
                text: 'Remove',
                onClick: async () => {
                  try {
                    await window.RadioAPI.del(`/api/playlist/items/${song.id}`);
                    await refresh();
                  } catch (err) {
                    toast(err.message, 'error');
                  }
                },
              }),
            ]),
          ]
        );
        els.playlistList.append(row);
      });
    }

    const inPlaylist = new Set(playlistSongs.map((s) => s.id));
    clearEl(els.libraryList);
    if (librarySongs.length === 0) {
      els.libraryList.append(el('p', { className: 'subtle', text: 'No tracks in library yet.' }));
    } else {
      for (const song of librarySongs) {
        const added = inPlaylist.has(song.id);
        els.libraryList.append(
          el('div', { className: 'list-item' }, [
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
              className: added ? 'btn btn-sm btn-ghost' : 'btn btn-sm btn-primary',
              text: added ? 'In Queue' : 'Add',
              disabled: added,
              onClick: async () => {
                try {
                  await window.RadioAPI.post('/api/playlist/items', { songIds: [song.id] });
                  toast(`Added "${song.title}"`, 'success');
                  await refresh();
                } catch (err) {
                  toast(err.message, 'error');
                }
              },
            }),
          ])
        );
      }
    }
  }

  async function init() {
    const user = await window.RadioAuth.requireSession('admin');
    if (!user) return;
    window.RadioAuth.wireLogoutButtons();
    bindSidebarToggle();
    els.adminName.textContent = user.name;
    await refresh();
  }

  init();
})();

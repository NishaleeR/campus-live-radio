(function () {
  'use strict';

  const { el, clearEl, formatDuration, formatBytes, toast, showAlert, bindSidebarToggle } = window.RadioUI;

  const els = {
    adminName: document.getElementById('admin-name'),
    uploadForm: document.getElementById('upload-form'),
    uploadAlert: document.getElementById('upload-alert'),
    uploadBtn: document.getElementById('upload-btn'),
    searchInput: document.getElementById('search-input'),
    tableBody: document.getElementById('library-body'),
    editModal: document.getElementById('edit-modal'),
    editForm: document.getElementById('edit-form'),
    editId: document.getElementById('edit-id'),
    editTitle: document.getElementById('edit-title'),
    editArtist: document.getElementById('edit-artist'),
    editArtwork: document.getElementById('edit-artwork'),
    editAudio: document.getElementById('edit-audio'),
    closeModalBtn: document.getElementById('close-modal-btn'),
    previewAudio: document.getElementById('preview-audio'),
  };

  let allSongs = [];

  async function loadSongs(q = '') {
    try {
      const qs = q ? `?q=${encodeURIComponent(q)}` : '';
      const data = await window.RadioAPI.get(`/api/songs${qs}`);
      allSongs = data.songs || [];
      renderSongs(allSongs);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function renderSongs(songs) {
    clearEl(els.tableBody);
    if (songs.length === 0) {
      els.tableBody.append(
        el('tr', {}, [
          el('td', { colSpan: '5', className: 'subtle', text: 'No tracks uploaded yet. Upload your first audio file above.' }),
        ])
      );
      return;
    }

    for (const song of songs) {
      const tr = el('tr', {}, [
        el('td', {}, [
          el('div', { className: 'song-cell' }, [
            el('img', { src: song.albumArtwork || '/assets/default-artwork.svg', alt: song.title }),
            el('div', {}, [
              el('div', { style: 'font-weight:700', text: song.title }),
              el('div', { className: 'subtle', text: song.artist }),
            ]),
          ]),
        ]),
        el('td', { className: 'mono', text: formatDuration(song.duration) }),
        el('td', { className: 'subtle', text: formatBytes(song.fileSize) }),
        el('td', {}, [
          el('button', {
            type: 'button',
            className: 'btn btn-sm btn-ghost',
            text: 'Preview',
            onClick: () => {
              els.previewAudio.src = song.audioFileUrl;
              els.previewAudio.play().catch(() => {});
            },
          }),
        ]),
        el('td', {}, [
          el('div', { className: 'action-group' }, [
            el('button', {
              type: 'button',
              className: 'btn btn-sm',
              text: '+ Queue',
              onClick: async () => {
                try {
                  await window.RadioAPI.post('/api/playlist/items', { songIds: [song.id] });
                  toast(`Added "${song.title}" to playlist`, 'success');
                } catch (err) {
                  toast(err.message, 'error');
                }
              },
            }),
            el('button', {
              type: 'button',
              className: 'btn btn-sm btn-ghost',
              text: 'Edit',
              onClick: () => openEditModal(song),
            }),
            el('button', {
              type: 'button',
              className: 'btn btn-sm btn-danger',
              text: 'Delete',
              onClick: () => handleDelete(song),
            }),
          ]),
        ]),
      ]);
      els.tableBody.append(tr);
    }
  }

  function openEditModal(song) {
    els.editId.value = song.id;
    els.editTitle.value = song.title;
    els.editArtist.value = song.artist;
    els.editArtwork.value = '';
    els.editAudio.value = '';
    els.editModal.classList.remove('hidden');
  }

  function closeModal() {
    els.editModal.classList.add('hidden');
  }

  async function handleDelete(song) {
    if (!window.confirm(`Delete "${song.title}" permanently from the library and playlist?`)) return;
    try {
      await window.RadioAPI.del(`/api/songs/${song.id}`);
      toast(`Deleted "${song.title}"`, 'info');
      await loadSongs(els.searchInput.value.trim());
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function init() {
    const user = await window.RadioAuth.requireSession('admin');
    if (!user) return;
    window.RadioAuth.wireLogoutButtons();
    bindSidebarToggle();
    els.adminName.textContent = user.name;

    await loadSongs();

    els.uploadForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showAlert(els.uploadAlert, '');
      const formData = new FormData(els.uploadForm);
      const audioFile = formData.get('audio');
      if (!audioFile || !audioFile.size) {
        showAlert(els.uploadAlert, 'Please choose an audio file to upload.');
        return;
      }
      els.uploadBtn.disabled = true;
      els.uploadBtn.textContent = 'Uploading…';
      try {
        await window.RadioAPI.request('/api/songs', { method: 'POST', body: formData });
        els.uploadForm.reset();
        toast('Track uploaded successfully!', 'success');
        await loadSongs(els.searchInput.value.trim());
      } catch (err) {
        showAlert(els.uploadAlert, err.message);
      } finally {
        els.uploadBtn.disabled = false;
        els.uploadBtn.textContent = 'Upload Track';
      }
    });

    let searchTimer = null;
    els.searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => loadSongs(els.searchInput.value.trim()), 200);
    });

    els.closeModalBtn.addEventListener('click', closeModal);
    els.editModal.addEventListener('click', (e) => {
      if (e.target === els.editModal) closeModal();
    });

    els.editForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = els.editId.value;
      const formData = new FormData();
      formData.append('title', els.editTitle.value.trim());
      formData.append('artist', els.editArtist.value.trim());
      if (els.editArtwork.files[0]) formData.append('artwork', els.editArtwork.files[0]);
      if (els.editAudio.files[0]) formData.append('audio', els.editAudio.files[0]);
      try {
        await window.RadioAPI.request(`/api/songs/${id}`, { method: 'PATCH', body: formData });
        closeModal();
        toast('Track updated!', 'success');
        await loadSongs(els.searchInput.value.trim());
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  init();
})();

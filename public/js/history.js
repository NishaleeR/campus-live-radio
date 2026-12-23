(function () {
  'use strict';

  const { el, clearEl, formatDuration, formatTimestamp, toast, bindSidebarToggle } = window.RadioUI;

  const els = {
    adminName: document.getElementById('admin-name'),
    tbody: document.getElementById('history-body'),
    detailCard: document.getElementById('history-detail'),
    detailTitle: document.getElementById('detail-title'),
    detailMeta: document.getElementById('detail-meta'),
    detailSongs: document.getElementById('detail-songs'),
    detailAnnouncements: document.getElementById('detail-announcements'),
  };

  async function showDetail(id) {
    try {
      const data = await window.RadioAPI.get(`/api/history/${id}`);
      const b = data.broadcast;
      els.detailCard.classList.remove('hidden');
      els.detailTitle.textContent = `${b.rjName} · ${b.status.toUpperCase()}`;
      els.detailMeta.textContent = `Started ${formatTimestamp(b.startedAt)} · Duration ${formatDuration(b.durationSec)} · Peak Listeners: ${b.peakListeners}`;

      clearEl(els.detailSongs);
      if (!b.songsPlayed.length) {
        els.detailSongs.append(el('p', { className: 'subtle', text: 'No songs recorded.' }));
      } else {
        for (const s of b.songsPlayed) {
          els.detailSongs.append(
            el('div', { className: 'list-item' }, [
              el('img', { className: 'list-item-thumb', src: s.albumArtwork || '/assets/default-artwork.svg', alt: s.title }),
              el('div', { className: 'list-item-body' }, [
                el('div', { className: 'list-item-title', text: s.title }),
                el('div', { className: 'list-item-sub', text: `${s.artist} · ${formatTimestamp(s.playedAt)}` }),
              ]),
              el('span', { className: 'subtle mono', text: formatDuration(s.duration) }),
            ])
          );
        }
      }

      clearEl(els.detailAnnouncements);
      if (!b.announcements.length) {
        els.detailAnnouncements.append(el('p', { className: 'subtle', text: 'No announcements sent.' }));
      } else {
        for (const a of b.announcements) {
          els.detailAnnouncements.append(
            el('div', { className: 'announcement-item' }, [
              el('p', { text: a.message }),
              el('div', { className: 'subtle', text: formatTimestamp(a.createdAt) }),
            ])
          );
        }
      }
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

    try {
      const data = await window.RadioAPI.get('/api/history');
      const rows = data.broadcasts || [];
      clearEl(els.tbody);
      if (rows.length === 0) {
        els.tbody.append(
          el('tr', {}, [
            el('td', { colSpan: '6', className: 'subtle', text: 'No broadcasts recorded yet.' }),
          ])
        );
        return;
      }

      for (const b of rows) {
        els.tbody.append(
          el('tr', {}, [
            el('td', { style: 'font-weight:700', text: b.rjName }),
            el('td', {}, [
              el('span', {
                className: b.status === 'live' ? 'badge badge-live' : 'badge badge-off',
                text: b.status === 'live' ? 'ON AIR' : 'Ended',
              }),
            ]),
            el('td', { text: formatTimestamp(b.startedAt) }),
            el('td', { className: 'mono', text: formatDuration(b.durationSec) }),
            el('td', { className: 'mono', text: String(b.peakListeners) }),
            el('td', {}, [
              el('button', {
                type: 'button',
                className: 'btn btn-sm btn-ghost',
                text: `Details (${b.songsCount} songs)`,
                onClick: () => showDetail(b.id),
              }),
            ]),
          ])
        );
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  init();
})();

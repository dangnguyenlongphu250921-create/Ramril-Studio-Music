/* ==========================================================================
   RAMRIL MUSIC — Listening History View
   Synced by songId so rename / artist edits / category moves always reflect.
   ========================================================================== */

(function (global) {
  'use strict';

  function formatPlayedAt(timestamp) {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    const now = new Date();
    const sameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();

    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');

    if (sameDay) {
      return `Hôm nay ${hh}:${mm}`;
    }

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday =
      date.getFullYear() === yesterday.getFullYear() &&
      date.getMonth() === yesterday.getMonth() &&
      date.getDate() === yesterday.getDate();

    if (isYesterday) {
      return `Hôm qua ${hh}:${mm}`;
    }

    const dd = String(date.getDate()).padStart(2, '0');
    const mo = String(date.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mo}/${date.getFullYear()} ${hh}:${mm}`;
  }

  function createHistoryModule(deps) {
    const historyListEl = document.getElementById('historyList');
    const historyEmptyEl = document.getElementById('historyEmptyState');
    const historyCountEl = document.getElementById('historyCountLabel');

    let records = [];

    async function load() {
      records = await global.RamrilStorage.getAllHistory();
      render();
      return records;
    }

    function setRecords(nextRecords) {
      records = Array.isArray(nextRecords)
        ? [...nextRecords].sort((a, b) => (b.playedAt || 0) - (a.playedAt || 0))
        : [];
      render();
    }

    function prepend(record) {
      if (!record) return;
      records.unshift(record);
      render();
    }

    function removeBySongId(songId) {
      records = records.filter((item) => item.songId !== songId);
      render();
    }

    function render() {
      const songsMap = deps.getSongsMap();
      const currentSongId = deps.getCurrentSongId();

      // Only show entries whose song still exists in the library
      const validRecords = records.filter((entry) => songsMap.has(entry.songId));

      historyCountEl.textContent = `${validRecords.length} lượt phát gần đây`;
      historyListEl.innerHTML = '';

      if (validRecords.length === 0) {
        historyEmptyEl.classList.remove('hidden');
        return;
      }

      historyEmptyEl.classList.add('hidden');
      const frag = document.createDocumentFragment();

      for (const entry of validRecords) {
        const song = songsMap.get(entry.songId);
        if (!song) continue;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'history-item';
        if (song.id === currentSongId) {
          btn.classList.add('is-current');
        }

        const info = document.createElement('div');
        info.className = 'history-info';

        const title = document.createElement('div');
        title.className = 'history-title';
        title.textContent = song.name;

        const artist = document.createElement('div');
        artist.className = 'history-artist';
        artist.textContent = song.artist && song.artist.trim() ? song.artist.trim() : 'Unknown Artist';

        info.appendChild(title);
        info.appendChild(artist);

        const time = document.createElement('span');
        time.className = 'history-time';
        time.textContent = formatPlayedAt(entry.playedAt);

        btn.appendChild(info);
        btn.appendChild(time);

        btn.addEventListener('click', () => {
          deps.onPlayFromHistory(song.id);
        });

        frag.appendChild(btn);
      }

      historyListEl.appendChild(frag);
    }

    return {
      load,
      setRecords,
      prepend,
      removeBySongId,
      render,
      getRecords: () => records
    };
  }

  global.RamrilHistory = {
    createHistoryModule
  };
})(window);

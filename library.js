/* ==========================================================================
   RAMRIL MUSIC — Music Library Module
   - Strictly two categories: 'frequent' (Nghe nhiều) & 'less_used' (Ít dùng)
   - Import validation & duplicate warning
   - Search by title / artist (case-insensitive, instant)
   - Song card rendering & per-song settings actions
   ========================================================================== */

(function (global) {
  'use strict';

  const ALLOWED_EXTENSIONS = new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac', 'opus', 'webm']);
  const EXT_TO_MIME = {
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
    opus: 'audio/opus',
    webm: 'audio/webm'
  };

  function getFileExtension(filename) {
    const idx = String(filename || '').lastIndexOf('.');
    if (idx === -1) return '';
    return filename.slice(idx + 1).toLowerCase();
  }

  function stripExtension(filename) {
    const clean = String(filename || '').trim();
    const idx = clean.lastIndexOf('.');
    if (idx <= 0) return clean || 'Untitled Song';
    return clean.slice(0, idx).trim() || clean;
  }

  function createSongId() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return `song_${global.crypto.randomUUID()}`;
    }
    return `song_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  function createPlaceholderArtSvg() {
    return (
      '<svg viewBox="0 0 36 36" width="28" height="28" fill="none" aria-hidden="true">' +
      '<circle cx="18" cy="18" r="14" stroke="#C6A35D" stroke-width="1.3" opacity="0.85"/>' +
      '<path d="M20 11v10.5a3.2 3.2 0 1 1-1.7-2.8V11l6.4-1.8v2.9L20 13.4" fill="#E9D8A7"/>' +
      '</svg>'
    );
  }

  function createMoreIconSvg() {
    return (
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">' +
      '<circle cx="12" cy="5.5" r="1.7"/>' +
      '<circle cx="12" cy="12" r="1.7"/>' +
      '<circle cx="12" cy="18.5" r="1.7"/>' +
      '</svg>'
    );
  }

  function detectAudioMimeType(file) {
    if (file.type && file.type.startsWith('audio/')) {
      return file.type;
    }
    const ext = getFileExtension(file.name);
    return EXT_TO_MIME[ext] || '';
  }

  function canBrowserPlay(mimeType, filename) {
    const ext = getFileExtension(filename);
    const probe = document.createElement('audio');
    if (mimeType) {
      const res = probe.canPlayType(mimeType);
      if (res === 'probably' || res === 'maybe') {
        return true;
      }
    }
    // Check common fallback MIME aliases for M4A / MP3 / FLAC
    if (ext === 'm4a') {
      return (
        probe.canPlayType('audio/mp4') !== '' ||
        probe.canPlayType('audio/x-m4a') !== '' ||
        probe.canPlayType('audio/aac') !== ''
      );
    }
    if (ext === 'mp3') {
      return probe.canPlayType('audio/mpeg') !== '';
    }
    if (ext === 'flac') {
      return probe.canPlayType('audio/flac') !== '' || probe.canPlayType('audio/x-flac') !== '';
    }
    if (ext === 'wav') {
      return probe.canPlayType('audio/wav') !== '' || probe.canPlayType('audio/wave') !== '';
    }
    if (ext === 'ogg' || ext === 'opus') {
      return probe.canPlayType('audio/ogg') !== '' || probe.canPlayType('audio/opus') !== '';
    }
    return false;
  }

  function createLibraryModule(deps) {
    const songListEl = document.getElementById('songList');
    const emptyStateEl = document.getElementById('emptyState');
    const emptyTitleEl = document.getElementById('emptyTitle');
    const emptySubtitleEl = document.getElementById('emptySubtitle');
    const emptyImportBtn = document.getElementById('emptyImportBtn');

    const tabFrequentBtn = document.getElementById('tabFrequent');
    const tabLessUsedBtn = document.getElementById('tabLessUsed');
    const countFrequentEl = document.getElementById('countFrequent');
    const countLessUsedEl = document.getElementById('countLessUsed');

    const searchInput = document.getElementById('searchInput');
    const clearSearchBtn = document.getElementById('clearSearchBtn');

    let songs = [];
    let activeCategory = 'less_used';
    let searchQuery = '';

    async function load() {
      songs = await global.RamrilStorage.getAllSongMeta();
      sortSongs();
      render();
      return songs;
    }

    function sortSongs() {
      songs.sort((a, b) => (b.importedAt || 0) - (a.importedAt || 0));
    }

    function setSongs(nextSongs) {
      songs = Array.isArray(nextSongs) ? [...nextSongs] : [];
      sortSongs();
      render();
    }

    function getSongs() {
      return songs;
    }

    function getSongsMap() {
      const map = new Map();
      for (const s of songs) {
        map.set(s.id, s);
      }
      return map;
    }

    function getSongMetaById(id) {
      return songs.find((s) => s.id === id) || null;
    }

    function getSongsInCategory(category) {
      return songs.filter((s) => s.category === category);
    }

    function getActiveCategory() {
      return activeCategory;
    }

    function setActiveCategory(category, persist) {
      const normalized = category === 'frequent' ? 'frequent' : 'less_used';
      activeCategory = normalized;

      const isFrequent = activeCategory === 'frequent';
      tabFrequentBtn.classList.toggle('active', isFrequent);
      tabFrequentBtn.setAttribute('aria-selected', String(isFrequent));
      tabLessUsedBtn.classList.toggle('active', !isFrequent);
      tabLessUsedBtn.setAttribute('aria-selected', String(!isFrequent));

      if (persist) {
        global.RamrilStorage.saveSetting('lastCategory', activeCategory).catch(() => {});
      }

      render();
    }

    function updateCounts() {
      let frequentCount = 0;
      let lessUsedCount = 0;
      for (const s of songs) {
        if (s.category === 'frequent') {
          frequentCount++;
        } else {
          lessUsedCount++;
        }
      }
      countFrequentEl.textContent = String(frequentCount);
      countLessUsedEl.textContent = String(lessUsedCount);
    }

    function getFilteredSongs() {
      const q = searchQuery.trim().toLowerCase();
      return songs.filter((song) => {
        if (song.category !== activeCategory) return false;
        if (!q) return true;
        const nameMatch = String(song.name || '').toLowerCase().includes(q);
        const artistText = song.artist && song.artist.trim() ? song.artist.trim() : 'Unknown Artist';
        const artistMatch = artistText.toLowerCase().includes(q);
        return nameMatch || artistMatch;
      });
    }

    function render() {
      updateCounts();
      const filtered = getFilteredSongs();
      const totalInLibrary = songs.length;
      const totalInCategory = getSongsInCategory(activeCategory).length;
      const currentSongId = deps.getCurrentSongId();
      const isPlaying = deps.isPlaying();

      songListEl.innerHTML = '';

      if (filtered.length === 0) {
        emptyStateEl.classList.remove('hidden');
        if (searchQuery.trim() !== '') {
          emptyTitleEl.textContent = 'Không tìm thấy bài hát';
          emptySubtitleEl.textContent = 'Thử nhập từ khóa khác hoặc chuyển sang danh mục còn lại.';
          emptyImportBtn.classList.add('hidden');
        } else if (totalInLibrary === 0) {
          emptyTitleEl.textContent = 'Your library is empty';
          emptySubtitleEl.textContent = 'Chọn file âm thanh từ thiết bị để thêm vào thư viện cá nhân.';
          emptyImportBtn.classList.remove('hidden');
        } else if (totalInCategory === 0) {
          emptyTitleEl.textContent =
            activeCategory === 'frequent' ? 'Chưa có bài hát trong Nghe nhiều' : 'Chưa có bài hát trong Ít dùng';
          emptySubtitleEl.textContent =
            activeCategory === 'frequent'
              ? 'Bạn có thể chuyển bài hát từ mục Ít dùng sang Nghe nhiều trong phần tùy chỉnh của từng bài.'
              : 'Bạn có thể import thêm nhạc mới hoặc chuyển bài từ mục Nghe nhiều sang Ít dùng.';
          emptyImportBtn.classList.toggle('hidden', activeCategory === 'frequent');
        }
        return;
      }

      emptyStateEl.classList.add('hidden');
      const frag = document.createDocumentFragment();

      for (const song of filtered) {
        const card = document.createElement('article');
        card.className = 'song-card';
        card.dataset.songId = song.id;

        const isCurrent = song.id === currentSongId;
        if (isCurrent) {
          card.classList.add('is-current');
          if (isPlaying) {
            card.classList.add('is-playing');
          }
        }

        const mainBtn = document.createElement('button');
        mainBtn.type = 'button';
        mainBtn.className = 'song-card-main';
        mainBtn.setAttribute('aria-label', `Phát bài ${song.name}`);

        const art = document.createElement('div');
        art.className = 'song-art';
        art.innerHTML = createPlaceholderArtSvg();

        const info = document.createElement('div');
        info.className = 'song-info';

        const title = document.createElement('div');
        title.className = 'song-title';
        title.textContent = song.name;

        const metaRow = document.createElement('div');
        metaRow.className = 'song-meta-row';

        const artist = document.createElement('span');
        artist.className = 'song-artist';
        artist.textContent = song.artist && song.artist.trim() ? song.artist.trim() : 'Unknown Artist';

        const dot = document.createElement('span');
        dot.className = 'meta-dot';
        dot.textContent = '•';

        const plays = document.createElement('span');
        plays.className = 'song-plays';
        const playCount = Number(song.playCount) || 0;
        plays.textContent = `${playCount} lượt phát`;

        metaRow.appendChild(artist);
        metaRow.appendChild(dot);
        metaRow.appendChild(plays);

        info.appendChild(title);
        info.appendChild(metaRow);

        if (isCurrent) {
          const badge = document.createElement('div');
          badge.className = 'playing-badge';
          badge.innerHTML =
            '<span class="playing-bars" aria-hidden="true"><span></span><span></span><span></span></span>' +
            `<span>${isPlaying ? 'Đang phát' : 'Đã tạm dừng'}</span>`;
          info.appendChild(badge);
        }

        mainBtn.appendChild(art);
        mainBtn.appendChild(info);

        mainBtn.addEventListener('click', () => {
          deps.onSelectSong(song.id);
        });

        const settingsBtn = document.createElement('button');
        settingsBtn.type = 'button';
        settingsBtn.className = 'song-settings-btn';
        settingsBtn.setAttribute('aria-label', `Tùy chỉnh bài ${song.name}`);
        settingsBtn.innerHTML = createMoreIconSvg();
        settingsBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          deps.onOpenSongSettings(song.id);
        });

        card.appendChild(mainBtn);
        card.appendChild(settingsBtn);
        frag.appendChild(card);
      }

      songListEl.appendChild(frag);
    }

    function bindEvents() {
      tabFrequentBtn.addEventListener('click', () => setActiveCategory('frequent', true));
      tabLessUsedBtn.addEventListener('click', () => setActiveCategory('less_used', true));

      searchInput.addEventListener('input', () => {
        searchQuery = searchInput.value;
        clearSearchBtn.classList.toggle('hidden', searchQuery.length === 0);
        render();
      });

      clearSearchBtn.addEventListener('click', () => {
        searchQuery = '';
        searchInput.value = '';
        clearSearchBtn.classList.add('hidden');
        searchInput.focus();
        render();
      });
    }

    function findDuplicateSong(file) {
      return songs.find(
        (s) =>
          String(s.filename || '').toLowerCase() === String(file.name || '').toLowerCase() &&
          Number(s.size) === Number(file.size)
      );
    }

    async function importFiles(fileList) {
      const files = Array.from(fileList || []);
      if (files.length === 0) return;

      let importedCount = 0;
      const failed = [];

      for (const file of files) {
        if (!file || !file.name) {
          failed.push('File không hợp lệ');
          continue;
        }

        if (file.size <= 0) {
          failed.push(`${file.name} (file rỗng)`);
          continue;
        }

        const ext = getFileExtension(file.name);
        const mimeType = detectAudioMimeType(file);
        const looksAudio = mimeType.startsWith('audio/') || ALLOWED_EXTENSIONS.has(ext);

        if (!looksAudio) {
          failed.push(`${file.name} (không phải file âm thanh được hỗ trợ)`);
          continue;
        }

        if (!canBrowserPlay(mimeType, file.name)) {
          failed.push(`${file.name} (trình duyệt không hỗ trợ phát định dạng .${ext || '?'})`);
          continue;
        }

        const duplicate = findDuplicateSong(file);
        if (duplicate) {
          const keepImporting = await deps.confirmDuplicate(file, duplicate);
          if (!keepImporting) {
            continue;
          }
        }

        const record = {
          id: createSongId(),
          name: stripExtension(file.name),
          artist: '',
          category: 'less_used', // New imports ALWAYS go to Ít dùng
          filename: file.name,
          mimeType: mimeType || 'audio/mpeg',
          size: file.size,
          blob: file,
          playCount: 0,
          importedAt: Date.now(),
          lastPlayedAt: null
        };

        try {
          const meta = await global.RamrilStorage.addSong(record);
          songs.unshift(meta);
          importedCount++;
        } catch (err) {
          if (global.RamrilStorage.isQuotaError(err)) {
            deps.showToast('Không đủ dung lượng bộ nhớ trên thiết bị để import thêm file.', 'error');
            failed.push(`${file.name} (hết dung lượng)`);
            break;
          }
          failed.push(`${file.name} (${err.message || 'lỗi lưu dữ liệu'})`);
        }
      }

      sortSongs();
      render();

      if (importedCount > 0) {
        deps.showToast(`Import thành công ${importedCount} bài hát vào mục Ít dùng.`);
      }
      if (failed.length > 0) {
        const msg =
          failed.length === 1
            ? `Không thể import: ${failed[0]}`
            : `Có ${failed.length} file import thất bại: ${failed.slice(0, 2).join(', ')}${failed.length > 2 ? '...' : ''}`;
        deps.showToast(msg, 'warn');
      }
    }

    async function renameSong(songId, newName) {
      const trimmed = String(newName || '').trim();
      if (!trimmed) {
        throw new Error('Tên bài hát không được để trống.');
      }
      const updated = await global.RamrilStorage.updateSongMeta(songId, { name: trimmed });
      const idx = songs.findIndex((s) => s.id === songId);
      if (idx !== -1) {
        songs[idx] = updated;
      }
      render();
      return updated;
    }

    async function updateArtist(songId, newArtist) {
      const trimmed = String(newArtist || '').trim();
      const updated = await global.RamrilStorage.updateSongMeta(songId, { artist: trimmed });
      const idx = songs.findIndex((s) => s.id === songId);
      if (idx !== -1) {
        songs[idx] = updated;
      }
      render();
      return updated;
    }

    async function moveSongCategory(songId, targetCategory) {
      const normalized = targetCategory === 'frequent' ? 'frequent' : 'less_used';
      const updated = await global.RamrilStorage.updateSongMeta(songId, { category: normalized });
      const idx = songs.findIndex((s) => s.id === songId);
      if (idx !== -1) {
        songs[idx] = updated;
      }
      render();
      return updated;
    }

    function applyPlayCountUpdate(updatedSongMeta) {
      if (!updatedSongMeta) return;
      const idx = songs.findIndex((s) => s.id === updatedSongMeta.id);
      if (idx !== -1) {
        songs[idx] = updatedSongMeta;
        render();
      }
    }

    async function deleteSong(songId) {
      await global.RamrilStorage.deleteSongWithHistory(songId);
      songs = songs.filter((s) => s.id !== songId);
      render();
    }

    bindEvents();

    return {
      load,
      setSongs,
      getSongs,
      getSongsMap,
      getSongMetaById,
      getSongsInCategory,
      getActiveCategory,
      setActiveCategory,
      render,
      importFiles,
      renameSong,
      updateArtist,
      moveSongCategory,
      applyPlayCountUpdate,
      deleteSong
    };
  }

  global.RamrilLibrary = {
    createLibraryModule
  };
})(window);

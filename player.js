/* ==========================================================================
   RAMRIL MUSIC — Audio Player Module
   - Manages Object URL lifecycle safely (revoke old URL on track switch/delete)
   - Shuffle with history stack for Previous & non-repeating random Next
   - Repeat modes: 'off' | 'all' | 'one' (persisted)
   - 5 independent playback speed buttons: 1x, 1.25x, 1.5x, 1.75x, 2x
   - Play count recorded once per real playback session start (never on
     select-only, pause, resume, or Repeat One loop)
   ========================================================================== */

(function (global) {
  'use strict';

  const SPEED_VALUES = [1, 1.25, 1.5, 1.75, 2];
  const REPEAT_CYCLE = ['off', 'all', 'one'];

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) {
      return '--:--';
    }
    const total = Math.floor(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const mm = hrs > 0 ? String(mins).padStart(2, '0') : String(mins);
    const ss = String(secs).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function createPlayerModule(deps) {
    const audio = document.getElementById('audioPlayer');
    const playerDisc = document.getElementById('playerDisc');
    const playerTitleEl = document.getElementById('playerTitle');
    const playerArtistEl = document.getElementById('playerArtist');

    const prevBtn = document.getElementById('prevBtn');
    const playPauseBtn = document.getElementById('playPauseBtn');
    const nextBtn = document.getElementById('nextBtn');
    const shuffleBtn = document.getElementById('shuffleBtn');
    const repeatBtn = document.getElementById('repeatBtn');
    const repeatOneBadge = document.getElementById('repeatOneBadge');

    const playIcon = document.getElementById('playIcon');
    const pauseIcon = document.getElementById('pauseIcon');

    const seekBar = document.getElementById('seekBar');
    const currentTimeLabel = document.getElementById('currentTimeLabel');
    const durationLabel = document.getElementById('durationLabel');

    const speedButtons = Array.from(document.querySelectorAll('.speed-btn'));

    let currentSongId = null;
    let currentObjectUrl = null;
    let isSeeking = false;
    let endedLock = false;

    let shuffleEnabled = false;
    let repeatMode = 'off';
    let playbackSpeed = 1;

    // Track play-start recording per loaded session
    let sessionPlayCountRecorded = false;
    let activeQueueCategory = 'less_used';
    let shuffleHistory = [];
    let recentShuffleIds = [];

    function revokeCurrentUrl() {
      if (currentObjectUrl) {
        try {
          URL.revokeObjectURL(currentObjectUrl);
        } catch (_) {
          // Ignore revoke errors
        }
        currentObjectUrl = null;
      }
    }

    function applyPlaybackSpeed(speed, persist) {
      const normalized = SPEED_VALUES.includes(Number(speed)) ? Number(speed) : 1;
      playbackSpeed = normalized;
      audio.playbackRate = playbackSpeed;
      audio.defaultPlaybackRate = playbackSpeed;

      for (const btn of speedButtons) {
        const val = Number(btn.dataset.speed);
        const isActive = val === playbackSpeed;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
      }

      if (persist) {
        global.RamrilStorage.saveSetting('playbackSpeed', playbackSpeed).catch(() => {});
      }
    }

    function updateShuffleUI() {
      shuffleBtn.classList.toggle('active', shuffleEnabled);
      shuffleBtn.setAttribute('aria-pressed', String(shuffleEnabled));
      shuffleBtn.setAttribute(
        'aria-label',
        shuffleEnabled ? 'Phát ngẫu nhiên: Bật' : 'Phát ngẫu nhiên: Tắt'
      );
    }

    function updateRepeatUI() {
      repeatBtn.classList.toggle('active', repeatMode !== 'off');
      repeatOneBadge.classList.toggle('hidden', repeatMode !== 'one');
      const labels = {
        off: 'Chế độ lặp: Tắt',
        all: 'Chế độ lặp: Lặp tất cả',
        one: 'Chế độ lặp: Lặp một bài'
      };
      repeatBtn.setAttribute('aria-label', labels[repeatMode] || labels.off);
      repeatBtn.setAttribute('title', labels[repeatMode] || labels.off);
    }

    function updateTransportUI() {
      const hasSong = Boolean(currentSongId);
      const playing = hasSong && !audio.paused && !audio.ended;

      prevBtn.disabled = !hasSong;
      playPauseBtn.disabled = !hasSong;
      nextBtn.disabled = !hasSong;
      seekBar.disabled = !hasSong || !Number.isFinite(audio.duration) || audio.duration <= 0;

      playIcon.classList.toggle('hidden', playing);
      pauseIcon.classList.toggle('hidden', !playing);
      playPauseBtn.setAttribute('aria-label', playing ? 'Tạm dừng' : 'Phát nhạc');
      playerDisc.classList.toggle('is-playing', playing);

      if (!hasSong) {
        playerTitleEl.textContent = 'No song selected';
        playerArtistEl.textContent = 'Chọn một bài hát để bắt đầu';
        currentTimeLabel.textContent = '0:00';
        durationLabel.textContent = '0:00';
        seekBar.value = '0';
        seekBar.max = '0';
      }

      deps.onStateChange();
    }

    function syncCurrentSongInfo() {
      if (!currentSongId) {
        updateTransportUI();
        return;
      }
      const meta = deps.getSongMetaById(currentSongId);
      if (!meta) return;
      playerTitleEl.textContent = meta.name;
      playerArtistEl.textContent = meta.artist && meta.artist.trim() ? meta.artist.trim() : 'Unknown Artist';
    }

    function getQueueSongs() {
      // Queue follows the active library category where playback was triggered
      const list = deps.getSongsInCategory(activeQueueCategory);
      if (list.length > 0) {
        return list;
      }
      return deps.getAllSongs();
    }

    function pushShuffleHistory(songId) {
      if (!songId) return;
      if (shuffleHistory[shuffleHistory.length - 1] !== songId) {
        shuffleHistory.push(songId);
        if (shuffleHistory.length > 50) {
          shuffleHistory.shift();
        }
      }
      if (recentShuffleIds[recentShuffleIds.length - 1] !== songId) {
        recentShuffleIds.push(songId);
        if (recentShuffleIds.length > 10) {
          recentShuffleIds.shift();
        }
      }
    }

    function pickNextShuffleSong(queue) {
      if (queue.length === 0) return null;
      if (queue.length === 1) return queue[0];

      // Avoid immediate repeat of current song, and avoid recent 2-song ping-pong
      let candidates = queue.filter((s) => s.id !== currentSongId);
      if (candidates.length > 1 && recentShuffleIds.length > 0) {
        const avoidCount = Math.min(candidates.length - 1, Math.min(recentShuffleIds.length, 3));
        const avoidSet = new Set(recentShuffleIds.slice(-avoidCount));
        const filtered = candidates.filter((s) => !avoidSet.has(s.id));
        if (filtered.length > 0) {
          candidates = filtered;
        }
      }

      const idx = Math.floor(Math.random() * candidates.length);
      return candidates[idx];
    }

    async function loadAndPlay(songId, options) {
      const opts = options || {};
      const recordHistory = opts.recordHistory !== false;
      const pushPrev = opts.pushPrev !== false;
      const categoryOverride = opts.category || null;

      const meta = deps.getSongMetaById(songId);
      if (!meta) {
        deps.showToast('Không tìm thấy bài hát trong thư viện.', 'warn');
        return false;
      }

      if (categoryOverride) {
        activeQueueCategory = categoryOverride;
      } else if (meta.category) {
        activeQueueCategory = meta.category;
      }

      const previousSongId = currentSongId;

      // Load Blob directly from IndexedDB on demand
      let blob;
      try {
        blob = await global.RamrilStorage.getSongBlob(songId);
      } catch (err) {
        deps.showToast('Không thể đọc dữ liệu âm thanh từ bộ nhớ.', 'error');
        return false;
      }

      if (!blob) {
        deps.showToast('File âm thanh của bài hát này không còn tồn tại.', 'error');
        return false;
      }

      // If same song is already loaded & paused, resume instead of reloading
      if (currentSongId === songId && currentObjectUrl && !opts.forceReload) {
        try {
          audio.playbackRate = playbackSpeed;
          await audio.play();
          updateTransportUI();
          return true;
        } catch (err) {
          deps.showToast('Không thể phát bài hát này.', 'error');
          return false;
        }
      }

      if (pushPrev && previousSongId && previousSongId !== songId) {
        pushShuffleHistory(previousSongId);
      }

      // Reset audio element and revoke old Object URL safely
      endedLock = false;
      sessionPlayCountRecorded = false;
      audio.pause();
      revokeCurrentUrl();

      currentSongId = songId;
      currentObjectUrl = URL.createObjectURL(blob);
      audio.src = currentObjectUrl;
      audio.currentTime = 0;
      audio.playbackRate = playbackSpeed;

      seekBar.value = '0';
      seekBar.max = '0';
      currentTimeLabel.textContent = '0:00';
      durationLabel.textContent = '--:--';

      syncCurrentSongInfo();
      updateTransportUI();

      try {
        await audio.play();
        audio.playbackRate = playbackSpeed;

        if (recordHistory && !sessionPlayCountRecorded) {
          sessionPlayCountRecorded = true;
          try {
            const res = await global.RamrilStorage.recordPlayStart(songId);
            if (res && res.song) {
              deps.onPlayRecorded(res.song, res.history);
            }
          } catch (_) {
            // Do not interrupt playback if history write fails
          }
        }

        updateTransportUI();
        return true;
      } catch (err) {
        deps.showToast('Không thể phát định dạng file này trên thiết bị hiện tại.', 'error');
        updateTransportUI();
        return false;
      }
    }

    async function togglePlayPause() {
      if (!currentSongId) {
        deps.showToast('Hãy chọn một bài hát trước khi phát.', 'warn');
        return;
      }

      if (audio.paused || audio.ended) {
        try {
          audio.playbackRate = playbackSpeed;
          await audio.play();
          updateTransportUI();
        } catch (_) {
          deps.showToast('Không thể tiếp tục phát bài hát.', 'error');
        }
      } else {
        audio.pause();
        updateTransportUI();
      }
    }

    async function playNext(fromEnded) {
      if (!currentSongId) return;

      const queue = getQueueSongs();
      if (queue.length === 0) return;

      if (fromEnded && repeatMode === 'one') {
        try {
          audio.currentTime = 0;
          audio.playbackRate = playbackSpeed;
          await audio.play();
          updateTransportUI();
        } catch (_) {
          updateTransportUI();
        }
        return;
      }

      let nextSong = null;

      if (shuffleEnabled) {
        if (fromEnded && repeatMode === 'off' && queue.length === 1) {
          audio.pause();
          updateTransportUI();
          return;
        }
        nextSong = pickNextShuffleSong(queue);
      } else {
        const idx = queue.findIndex((s) => s.id === currentSongId);
        if (idx === -1) {
          nextSong = queue[0];
        } else if (idx < queue.length - 1) {
          nextSong = queue[idx + 1];
        } else if (repeatMode === 'all' || !fromEnded) {
          nextSong = queue[0];
        } else {
          // Repeat Off and reached end of list
          audio.pause();
          audio.currentTime = 0;
          updateTransportUI();
          return;
        }
      }

      if (nextSong) {
        await loadAndPlay(nextSong.id, {
          recordHistory: true,
          pushPrev: true,
          forceReload: nextSong.id === currentSongId,
          category: activeQueueCategory
        });
      }
    }

    async function playPrevious() {
      if (!currentSongId) return;

      if (audio.currentTime > 3) {
        audio.currentTime = 0;
        currentTimeLabel.textContent = '0:00';
        seekBar.value = '0';
        return;
      }

      const queue = getQueueSongs();
      if (queue.length === 0) return;

      if (shuffleEnabled && shuffleHistory.length > 0) {
        while (shuffleHistory.length > 0) {
          const prevId = shuffleHistory.pop();
          if (deps.getSongMetaById(prevId) && prevId !== currentSongId) {
            await loadAndPlay(prevId, {
              recordHistory: true,
              pushPrev: false,
              category: activeQueueCategory
            });
            return;
          }
        }
      }

      const idx = queue.findIndex((s) => s.id === currentSongId);
      let prevSong;
      if (idx === -1) {
        prevSong = queue[0];
      } else if (idx > 0) {
        prevSong = queue[idx - 1];
      } else {
        prevSong = queue[queue.length - 1];
      }

      if (prevSong) {
        await loadAndPlay(prevSong.id, {
          recordHistory: true,
          pushPrev: false,
          forceReload: prevSong.id === currentSongId,
          category: activeQueueCategory
        });
      }
    }

    function stopAndClear() {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      revokeCurrentUrl();
      currentSongId = null;
      sessionPlayCountRecorded = false;
      endedLock = false;
      updateTransportUI();
    }

    function handleSongDeleted(songId) {
      shuffleHistory = shuffleHistory.filter((id) => id !== songId);
      recentShuffleIds = recentShuffleIds.filter((id) => id !== songId);
      if (currentSongId === songId) {
        stopAndClear();
      }
    }

    function handleCategoryMoved(songId, newCategory) {
      // Do NOT stop playback when the active song moves categories
      if (currentSongId === songId) {
        activeQueueCategory = newCategory;
      }
    }

    function initSettings(settings) {
      shuffleEnabled = Boolean(settings.shuffleEnabled);
      repeatMode = REPEAT_CYCLE.includes(settings.repeatMode) ? settings.repeatMode : 'off';
      playbackSpeed = SPEED_VALUES.includes(Number(settings.playbackSpeed))
        ? Number(settings.playbackSpeed)
        : 1;

      updateShuffleUI();
      updateRepeatUI();
      applyPlaybackSpeed(playbackSpeed, false);
      updateTransportUI();
    }

    function bindEvents() {
      playPauseBtn.addEventListener('click', togglePlayPause);
      nextBtn.addEventListener('click', () => playNext(false));
      prevBtn.addEventListener('click', playPrevious);

      shuffleBtn.addEventListener('click', () => {
        shuffleEnabled = !shuffleEnabled;
        updateShuffleUI();
        global.RamrilStorage.saveSetting('shuffleEnabled', shuffleEnabled).catch(() => {});
        deps.showToast(shuffleEnabled ? 'Đã bật phát ngẫu nhiên.' : 'Đã tắt phát ngẫu nhiên.');
      });

      repeatBtn.addEventListener('click', () => {
        const nextIdx = (REPEAT_CYCLE.indexOf(repeatMode) + 1) % REPEAT_CYCLE.length;
        repeatMode = REPEAT_CYCLE[nextIdx];
        updateRepeatUI();
        global.RamrilStorage.saveSetting('repeatMode', repeatMode).catch(() => {});
        const msgMap = {
          off: 'Chế độ lặp: Tắt',
          all: 'Chế độ lặp: Lặp tất cả',
          one: 'Chế độ lặp: Lặp một bài'
        };
        deps.showToast(msgMap[repeatMode]);
      });

      for (const btn of speedButtons) {
        btn.addEventListener('click', () => {
          const speed = Number(btn.dataset.speed);
          applyPlaybackSpeed(speed, true);
        });
      }

      // Seek bar handling
      seekBar.addEventListener('input', () => {
        isSeeking = true;
        const val = Number(seekBar.value);
        currentTimeLabel.textContent = formatTime(val);
      });

      seekBar.addEventListener('change', () => {
        const duration = audio.duration;
        if (Number.isFinite(duration) && duration > 0) {
          const target = Math.max(0, Math.min(duration, Number(seekBar.value) || 0));
          audio.currentTime = target;
        }
        isSeeking = false;
      });

      // Audio element lifecycle
      audio.addEventListener('loadedmetadata', () => {
        const duration = audio.duration;
        audio.playbackRate = playbackSpeed;
        if (Number.isFinite(duration) && duration > 0) {
          seekBar.max = String(duration);
          seekBar.disabled = false;
          durationLabel.textContent = formatTime(duration);
        } else {
          seekBar.max = '0';
          seekBar.disabled = true;
          durationLabel.textContent = '--:--';
        }
      });

      audio.addEventListener('durationchange', () => {
        const duration = audio.duration;
        if (Number.isFinite(duration) && duration > 0) {
          seekBar.max = String(duration);
          seekBar.disabled = !currentSongId;
          durationLabel.textContent = formatTime(duration);
        }
      });

      audio.addEventListener('timeupdate', () => {
        if (isSeeking) return;
        const cur = audio.currentTime || 0;
        currentTimeLabel.textContent = formatTime(cur);
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          seekBar.value = String(Math.min(cur, audio.duration));
        }
      });

      audio.addEventListener('play', () => {
        audio.playbackRate = playbackSpeed;
        endedLock = false;
        updateTransportUI();
      });

      audio.addEventListener('pause', () => {
        updateTransportUI();
      });

      audio.addEventListener('ended', async () => {
        if (endedLock) return;
        endedLock = true;
        try {
          await playNext(true);
        } finally {
          endedLock = false;
        }
      });

      audio.addEventListener('error', () => {
        if (!currentSongId) return;
        deps.showToast('Lỗi giải mã âm thanh. File có thể bị hỏng hoặc không tương thích.', 'error');
        updateTransportUI();
      });

      // Cleanup URL on page unload
      global.addEventListener('pagehide', revokeCurrentUrl);
    }

    bindEvents();

    return {
      initSettings,
      loadAndPlay,
      togglePlayPause,
      playNext,
      playPrevious,
      stopAndClear,
      handleSongDeleted,
      handleCategoryMoved,
      syncCurrentSongInfo,
      getCurrentSongId: () => currentSongId,
      isPlaying: () => Boolean(currentSongId && !audio.paused && !audio.ended),
      getState: () => ({
        shuffleEnabled,
        repeatMode,
        playbackSpeed
      })
    };
  }

  global.RamrilPlayer = {
    createPlayerModule
  };
})(window);

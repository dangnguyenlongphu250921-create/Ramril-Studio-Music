/* ==========================================================================
   RAMRIL MUSIC — Main Application Controller
   ========================================================================== */

(function () {
  'use strict';

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }
    if (bytes < 1024 * 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function showToast(message, type) {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = 'toast';
    if (type === 'warn') toast.classList.add('warn');
    if (type === 'error') toast.classList.add('error');
    toast.textContent = message;
    container.appendChild(toast);

    requestAnimationFrame(() => {
      toast.classList.add('show');
    });

    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => {
        toast.remove();
      }, 220);
    }, 3000);
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  function bootstrap() {
    const libraryView = document.getElementById('libraryView');
    const historyView = document.getElementById('historyView');
    const brandBtn = document.getElementById('brandBtn');
    const openHistoryBtn = document.getElementById('openHistoryBtn');
    const closeHistoryBtn = document.getElementById('closeHistoryBtn');
    const openSettingsBtn = document.getElementById('openSettingsBtn');

    const importMusicBtn = document.getElementById('importMusicBtn');
    const emptyImportBtn = document.getElementById('emptyImportBtn');
    const fileInput = document.getElementById('fileInput');

    // Song Settings Menu elements
    const songSettingsSubtitle = document.getElementById('songSettingsSubtitle');
    const actionRenameBtn = document.getElementById('actionRenameBtn');
    const actionEditArtistBtn = document.getElementById('actionEditArtistBtn');
    const actionMoveCategoryBtn = document.getElementById('actionMoveCategoryBtn');
    const actionMoveCategoryLabel = document.getElementById('actionMoveCategoryLabel');
    const actionDeleteBtn = document.getElementById('actionDeleteBtn');

    // Edit Field Modal
    const editFieldTitle = document.getElementById('editFieldTitle');
    const editFieldLabel = document.getElementById('editFieldLabel');
    const editFieldInput = document.getElementById('editFieldInput');
    const editFieldError = document.getElementById('editFieldError');
    const editFieldHint = document.getElementById('editFieldHint');
    const editFieldForm = document.getElementById('editFieldForm');

    // Delete Confirm Modal
    const deleteSongName = document.getElementById('deleteSongName');
    const deleteSongArtist = document.getElementById('deleteSongArtist');
    const confirmDeleteSongBtn = document.getElementById('confirmDeleteSongBtn');

    // Settings / Storage / Backup elements
    const storageSongCount = document.getElementById('storageSongCount');
    const storageUsageText = document.getElementById('storageUsageText');
    const storageBarFill = document.getElementById('storageBarFill');
    const persistStatusText = document.getElementById('persistStatusText');
    const requestPersistBtn = document.getElementById('requestPersistBtn');

    const createBackupBtn = document.getElementById('createBackupBtn');
    const restoreBackupBtn = document.getElementById('restoreBackupBtn');
    const restoreFileInput = document.getElementById('restoreFileInput');
    const backupProgressBox = document.getElementById('backupProgressBox');
    const backupProgressLabel = document.getElementById('backupProgressLabel');
    const backupProgressFill = document.getElementById('backupProgressFill');
    const backupProgressDetail = document.getElementById('backupProgressDetail');

    // Restore Preview Modal
    const previewTotalSongs = document.getElementById('previewTotalSongs');
    const previewFrequent = document.getElementById('previewFrequent');
    const previewLessUsed = document.getElementById('previewLessUsed');
    const previewHistory = document.getElementById('previewHistory');
    const previewMetaText = document.getElementById('previewMetaText');
    const previewErrorsBox = document.getElementById('previewErrorsBox');
    const confirmMergeRestoreBtn = document.getElementById('confirmMergeRestoreBtn');
    const openReplaceConfirmBtn = document.getElementById('openReplaceConfirmBtn');
    const confirmReplaceRestoreBtn = document.getElementById('confirmReplaceRestoreBtn');

    // Duplicate Warning Modal
    const duplicateMessage = document.getElementById('duplicateMessage');
    const skipDuplicateBtn = document.getElementById('skipDuplicateBtn');
    const importDuplicateAnywayBtn = document.getElementById('importDuplicateAnywayBtn');

    let selectedSongIdForMenu = null;
    let editMode = null; // 'rename' | 'artist'
    let pendingRestoreData = null;

    let library;
    let history;
    let player;

    function showLibraryView() {
      historyView.classList.add('hidden');
      libraryView.classList.remove('hidden');
    }

    function showHistoryView() {
      libraryView.classList.add('hidden');
      historyView.classList.remove('hidden');
      history.render();
    }

    function openSongSettings(songId) {
      const song = library.getSongMetaById(songId);
      if (!song) return;
      selectedSongIdForMenu = songId;
      songSettingsSubtitle.textContent = song.name;
      actionMoveCategoryLabel.textContent =
        song.category === 'frequent' ? 'Chuyển sang Ít dùng' : 'Chuyển sang Nghe nhiều';
      openModal('songSettingsModal');
    }

    function confirmDuplicateDialog(file, existingSong) {
      return new Promise((resolve) => {
        duplicateMessage.textContent = `File "${file.name}" (${formatBytes(file.size)}) giống với bài "${existingSong.name}" đã có trong thư viện. Bạn muốn bỏ qua hay vẫn thêm bản mới?`;
        openModal('duplicateConfirmModal');

        function cleanup(result) {
          skipDuplicateBtn.removeEventListener('click', onSkip);
          importDuplicateAnywayBtn.removeEventListener('click', onImport);
          closeModal('duplicateConfirmModal');
          resolve(result);
        }

        function onSkip() {
          cleanup(false);
        }
        function onImport() {
          cleanup(true);
        }

        skipDuplicateBtn.addEventListener('click', onSkip);
        importDuplicateAnywayBtn.addEventListener('click', onImport);
      });
    }

    async function refreshStorageInfo() {
      storageSongCount.textContent = String(library.getSongs().length);
      const est = await window.RamrilStorage.getStorageEstimate();
      if (est.supported && est.quota > 0) {
        const pct = Math.min(100, Math.max(0, (est.usage / est.quota) * 100));
        storageUsageText.textContent = `${formatBytes(est.usage)} / ${formatBytes(est.quota)}`;
        storageBarFill.style.width = `${pct.toFixed(1)}%`;
      } else {
        const approxSongsBytes = library.getSongs().reduce((sum, s) => sum + (Number(s.size) || 0), 0);
        storageUsageText.textContent = `${formatBytes(approxSongsBytes)} (ước tính từ bài hát)`;
        storageBarFill.style.width = '0%';
      }

      if (est.persisted === true) {
        persistStatusText.textContent = 'Đã kích hoạt';
        persistStatusText.style.color = '#E9D8A7';
        requestPersistBtn.classList.add('hidden');
      } else if (est.persisted === false) {
        persistStatusText.textContent = 'Chưa bật';
        persistStatusText.style.color = '#B8C8D0';
        requestPersistBtn.classList.remove('hidden');
      } else {
        persistStatusText.textContent = 'Không hỗ trợ';
        persistStatusText.style.color = '#B8C8D0';
        requestPersistBtn.classList.add('hidden');
      }
    }

    function updateProgressUI(state) {
      backupProgressBox.classList.remove('hidden');
      backupProgressLabel.textContent = state.label || 'Đang xử lý...';
      const total = Math.max(1, Number(state.total) || 1);
      const cur = Math.min(total, Math.max(0, Number(state.current) || 0));
      const pct = (cur / total) * 100;
      backupProgressFill.style.width = `${pct.toFixed(1)}%`;
      backupProgressDetail.textContent = `${cur} / ${total}`;
    }

    function hideProgressUI() {
      backupProgressBox.classList.add('hidden');
      backupProgressFill.style.width = '0%';
    }

    // Create modules
    history = window.RamrilHistory.createHistoryModule({
      getSongsMap: () => library.getSongsMap(),
      getCurrentSongId: () => player.getCurrentSongId(),
      onPlayFromHistory: (songId) => {
        const song = library.getSongMetaById(songId);
        if (!song) {
          showToast('Bài hát này không còn trong thư viện.', 'warn');
          return;
        }
        player.loadAndPlay(songId, {
          recordHistory: true,
          category: song.category
        });
      }
    });

    library = window.RamrilLibrary.createLibraryModule({
      getCurrentSongId: () => (player ? player.getCurrentSongId() : null),
      isPlaying: () => (player ? player.isPlaying() : false),
      onSelectSong: (songId) => {
        player.loadAndPlay(songId, {
          recordHistory: true,
          category: library.getActiveCategory()
        });
      },
      onOpenSongSettings: openSongSettings,
      confirmDuplicate: confirmDuplicateDialog,
      showToast
    });

    player = window.RamrilPlayer.createPlayerModule({
      getSongMetaById: (id) => library.getSongMetaById(id),
      getSongsInCategory: (cat) => library.getSongsInCategory(cat),
      getAllSongs: () => library.getSongs(),
      onStateChange: () => {
        library.render();
        history.render();
      },
      onPlayRecorded: (updatedSongMeta, historyRecord) => {
        library.applyPlayCountUpdate(updatedSongMeta);
        history.prepend(historyRecord);
      },
      showToast
    });

    // Global modal close buttons & backdrop click
    for (const btn of document.querySelectorAll('[data-close]')) {
      btn.addEventListener('click', () => {
        closeModal(btn.dataset.close);
      });
    }

    for (const backdrop of document.querySelectorAll('.modal-backdrop')) {
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop && backdrop.id !== 'duplicateConfirmModal') {
          closeModal(backdrop.id);
        }
      });
    }

    // Navigation
    brandBtn.addEventListener('click', showLibraryView);
    openHistoryBtn.addEventListener('click', showHistoryView);
    closeHistoryBtn.addEventListener('click', showLibraryView);

    openSettingsBtn.addEventListener('click', async () => {
      openModal('settingsModal');
      hideProgressUI();
      await refreshStorageInfo();
    });

    // Import triggers
    function openFilePicker() {
      fileInput.value = '';
      fileInput.click();
    }

    importMusicBtn.addEventListener('click', openFilePicker);
    emptyImportBtn.addEventListener('click', openFilePicker);

    fileInput.addEventListener('change', async () => {
      if (fileInput.files && fileInput.files.length > 0) {
        await library.importFiles(fileInput.files);
        fileInput.value = '';
      }
    });

    // Song Settings Actions
    actionRenameBtn.addEventListener('click', () => {
      const song = library.getSongMetaById(selectedSongIdForMenu);
      if (!song) return;
      closeModal('songSettingsModal');
      editMode = 'rename';
      editFieldTitle.textContent = 'Đổi tên bài hát';
      editFieldLabel.textContent = 'Tên hiển thị mới';
      editFieldInput.value = song.name;
      editFieldInput.placeholder = 'Nhập tên bài hát...';
      editFieldHint.textContent = 'Chỉ thay đổi tên hiển thị trong RAMRIL MUSIC, không đổi tên file gốc.';
      editFieldError.classList.add('hidden');
      openModal('editFieldModal');
      setTimeout(() => editFieldInput.focus(), 60);
    });

    actionEditArtistBtn.addEventListener('click', () => {
      const song = library.getSongMetaById(selectedSongIdForMenu);
      if (!song) return;
      closeModal('songSettingsModal');
      editMode = 'artist';
      editFieldTitle.textContent = 'Chỉnh sửa nghệ sĩ';
      editFieldLabel.textContent = 'Tên nghệ sĩ';
      editFieldInput.value = song.artist || '';
      editFieldInput.placeholder = 'Để trống nếu chưa xác định';
      editFieldHint.textContent = 'Nếu để trống, ứng dụng sẽ hiển thị "Unknown Artist".';
      editFieldError.classList.add('hidden');
      openModal('editFieldModal');
      setTimeout(() => editFieldInput.focus(), 60);
    });

    editFieldForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!selectedSongIdForMenu) return;

      const value = editFieldInput.value.trim();

      try {
        if (editMode === 'rename') {
          if (!value) {
            editFieldError.textContent = 'Tên bài hát không được để trống.';
            editFieldError.classList.remove('hidden');
            return;
          }
          await library.renameSong(selectedSongIdForMenu, value);
          player.syncCurrentSongInfo();
          history.render();
          closeModal('editFieldModal');
          showToast('Đã đổi tên bài hát.');
        } else if (editMode === 'artist') {
          await library.updateArtist(selectedSongIdForMenu, value);
          player.syncCurrentSongInfo();
          history.render();
          closeModal('editFieldModal');
          showToast('Đã cập nhật nghệ sĩ.');
        }
      } catch (err) {
        editFieldError.textContent = err.message || 'Không thể lưu thay đổi.';
        editFieldError.classList.remove('hidden');
      }
    });

    actionMoveCategoryBtn.addEventListener('click', async () => {
      const song = library.getSongMetaById(selectedSongIdForMenu);
      if (!song) return;
      const target = song.category === 'frequent' ? 'less_used' : 'frequent';
      try {
        await library.moveSongCategory(song.id, target);
        player.handleCategoryMoved(song.id, target);
        closeModal('songSettingsModal');
        showToast(
          target === 'frequent' ? 'Đã chuyển sang mục Nghe nhiều.' : 'Đã chuyển sang mục Ít dùng.'
        );
      } catch (err) {
        showToast(err.message || 'Không thể di chuyển danh mục.', 'error');
      }
    });

    actionDeleteBtn.addEventListener('click', () => {
      const song = library.getSongMetaById(selectedSongIdForMenu);
      if (!song) return;
      closeModal('songSettingsModal');
      deleteSongName.textContent = song.name;
      deleteSongArtist.textContent =
        song.artist && song.artist.trim() ? song.artist.trim() : 'Unknown Artist';
      openModal('deleteConfirmModal');
    });

    confirmDeleteSongBtn.addEventListener('click', async () => {
      if (!selectedSongIdForMenu) return;
      const idToDelete = selectedSongIdForMenu;
      try {
        player.handleSongDeleted(idToDelete);
        await library.deleteSong(idToDelete);
        history.removeBySongId(idToDelete);
        closeModal('deleteConfirmModal');
        selectedSongIdForMenu = null;
        showToast('Đã xóa bài hát khỏi thư viện.');
      } catch (err) {
        showToast(err.message || 'Không thể xóa bài hát.', 'error');
      }
    });

    // Storage Persistence Request
    requestPersistBtn.addEventListener('click', async () => {
      const res = await window.RamrilStorage.requestPersistentStorage();
      if (!res.supported) {
        showToast('Trình duyệt không hỗ trợ Persistent Storage.', 'warn');
      } else if (res.persisted) {
        showToast('Đã bật lưu trữ bền vững cho RAMRIL MUSIC.');
      } else {
        showToast('Trình duyệt chưa cấp quyền lưu trữ bền vững.', 'warn');
      }
      await refreshStorageInfo();
    });

    // Backup
    createBackupBtn.addEventListener('click', async () => {
      createBackupBtn.disabled = true;
      restoreBackupBtn.disabled = true;
      try {
        const result = await window.RamrilBackup.createBackupZip({
          onProgress: updateProgressUI
        });
        window.RamrilBackup.triggerDownload(result.blob, result.filename);
        updateProgressUI({
          label: `Hoàn tất: ${result.filename}`,
          current: result.songCount,
          total: Math.max(1, result.songCount)
        });
        showToast(`Đã tạo backup (${result.songCount} bài hát).`);
      } catch (err) {
        showToast(`Tạo backup thất bại: ${err.message || err}`, 'error');
        hideProgressUI();
      } finally {
        createBackupBtn.disabled = false;
        restoreBackupBtn.disabled = false;
      }
    });

    // Restore Flow
    restoreBackupBtn.addEventListener('click', () => {
      restoreFileInput.value = '';
      restoreFileInput.click();
    });

    restoreFileInput.addEventListener('change', async () => {
      const file = restoreFileInput.files && restoreFileInput.files[0];
      if (!file) return;

      createBackupBtn.disabled = true;
      restoreBackupBtn.disabled = true;
      updateProgressUI({ label: 'Đang kiểm tra file ZIP backup...', current: 0, total: 1 });

      try {
        const inspected = await window.RamrilBackup.inspectBackupZip(file);
        pendingRestoreData = inspected;

        previewTotalSongs.textContent = String(inspected.summary.totalSongs);
        previewFrequent.textContent = String(inspected.summary.frequentCount);
        previewLessUsed.textContent = String(inspected.summary.lessUsedCount);
        previewHistory.textContent = String(inspected.summary.historyCount);

        const createdDate = inspected.summary.createdAt
          ? new Date(inspected.summary.createdAt).toLocaleString('vi-VN')
          : 'Không rõ';
        previewMetaText.textContent = `Ngày tạo backup: ${createdDate} • Phiên bản app: ${inspected.manifest.appVersion || '?'}`;

        if (inspected.summary.errors.length > 0) {
          previewErrorsBox.classList.remove('hidden');
          previewErrorsBox.textContent =
            `Phát hiện ${inspected.summary.errors.length} cảnh báo:\n` +
            inspected.summary.errors.slice(0, 5).join('\n');
        } else {
          previewErrorsBox.classList.add('hidden');
          previewErrorsBox.textContent = '';
        }

        confirmMergeRestoreBtn.disabled = inspected.summary.totalSongs === 0;
        openReplaceConfirmBtn.disabled = inspected.summary.totalSongs === 0;

        hideProgressUI();
        openModal('restorePreviewModal');
      } catch (err) {
        hideProgressUI();
        showToast(`Khôi phục thất bại: ${err.message || err}`, 'error');
      } finally {
        createBackupBtn.disabled = false;
        restoreBackupBtn.disabled = false;
        restoreFileInput.value = '';
      }
    });

    async function executeRestore(mode) {
      if (!pendingRestoreData) return;
      closeModal('replaceConfirmModal');
      closeModal('restorePreviewModal');
      createBackupBtn.disabled = true;
      restoreBackupBtn.disabled = true;

      try {
        if (mode === 'replace') {
          player.stopAndClear();
        }

        const result = await window.RamrilBackup.applyRestore(pendingRestoreData, mode, {
          onProgress: updateProgressUI
        });

        await reloadAllData();
        await refreshStorageInfo();
        pendingRestoreData = null;

        if (mode === 'merge') {
          showToast(
            `Khôi phục Merge thành công: thêm ${result.addedCount} bài${result.skippedCount ? `, bỏ qua ${result.skippedCount} bài trùng ID` : ''}.`
          );
        } else {
          showToast(`Khôi phục Replace thành công: ${result.addedCount} bài hát.`);
        }
      } catch (err) {
        if (window.RamrilStorage.isQuotaError(err)) {
          showToast('Khôi phục thất bại: không đủ dung lượng bộ nhớ trên thiết bị.', 'error');
        } else {
          showToast(`Khôi phục thất bại: ${err.message || err}`, 'error');
        }
      } finally {
        hideProgressUI();
        createBackupBtn.disabled = false;
        restoreBackupBtn.disabled = false;
      }
    }

    confirmMergeRestoreBtn.addEventListener('click', () => executeRestore('merge'));
    openReplaceConfirmBtn.addEventListener('click', () => {
      openModal('replaceConfirmModal');
    });
    confirmReplaceRestoreBtn.addEventListener('click', () => executeRestore('replace'));

    async function reloadAllData() {
      const settings = await window.RamrilStorage.getSettings();
      await library.load();
      await history.load();
      library.setActiveCategory(settings.lastCategory || 'less_used', false);
      player.initSettings(settings);
      player.syncCurrentSongInfo();
    }

    // Boot
    window.RamrilStorage.openDB()
      .then(() => reloadAllData())
      .catch((err) => {
        showToast(err.message || 'Không thể khởi tạo cơ sở dữ liệu.', 'error');
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})();

/* ==========================================================================
   RAMRIL MUSIC — Backup & Restore Module
   Package structure: RAMRIL_MUSIC_BACKUP.zip
     - manifest.json
     - audio/song_001.mp3, ...
     - metadata/library.json
     - metadata/history.json
     - metadata/settings.json
   ========================================================================== */

(function (global) {
  'use strict';

  const APP_NAME = 'RAMRIL MUSIC';
  const APP_VERSION = '1.0.0';
  const BACKUP_FORMAT_VERSION = 1;

  function safeExtension(filename, mimeType) {
    const clean = String(filename || '').trim();
    const idx = clean.lastIndexOf('.');
    if (idx !== -1 && idx < clean.length - 1) {
      const ext = clean.slice(idx + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (ext && ext.length <= 6) {
        return ext;
      }
    }
    if (mimeType) {
      if (mimeType.includes('mpeg')) return 'mp3';
      if (mimeType.includes('mp4') || mimeType.includes('m4a')) return 'm4a';
      if (mimeType.includes('aac')) return 'aac';
      if (mimeType.includes('wav')) return 'wav';
      if (mimeType.includes('ogg')) return 'ogg';
      if (mimeType.includes('flac')) return 'flac';
      if (mimeType.includes('webm')) return 'webm';
    }
    return 'audio';
  }

  function padIndex(n) {
    return String(n).padStart(3, '0');
  }

  async function createBackupZip(options) {
    const onProgress = options && typeof options.onProgress === 'function' ? options.onProgress : () => {};

    onProgress({ label: 'Đang đọc danh sách thư viện...', current: 0, total: 1 });
    const songMetaList = await global.RamrilStorage.getAllSongMeta();
    const historyList = await global.RamrilStorage.getAllHistory();
    const settings = await global.RamrilStorage.getSettings();

    const totalSongs = songMetaList.length;
    const libraryExport = [];
    const packagedFiles = [];
    const zipEntries = [];

    for (let i = 0; i < totalSongs; i++) {
      const meta = songMetaList[i];
      onProgress({
        label: `Đang đóng gói bài hát: ${meta.name}`,
        current: i,
        total: totalSongs + 1
      });

      const songRecord = await global.RamrilStorage.getSongById(meta.id);
      if (!songRecord || !songRecord.blob) {
        throw new Error(`Không tìm thấy dữ liệu âm thanh cho bài: ${meta.name}`);
      }

      const ext = safeExtension(meta.filename, meta.mimeType || songRecord.blob.type);
      const audioPath = `audio/song_${padIndex(i + 1)}.${ext}`;

      zipEntries.push({
        name: audioPath,
        data: songRecord.blob
      });

      packagedFiles.push(audioPath);
      libraryExport.push({
        id: meta.id,
        name: meta.name,
        artist: meta.artist || '',
        category: meta.category === 'frequent' ? 'frequent' : 'less_used',
        filename: meta.filename || `song_${padIndex(i + 1)}.${ext}`,
        mimeType: meta.mimeType || songRecord.blob.type || 'audio/mpeg',
        size: songRecord.blob.size,
        playCount: Number(meta.playCount) || 0,
        importedAt: meta.importedAt || Date.now(),
        lastPlayedAt: meta.lastPlayedAt || null,
        audioPath
      });
    }

    const manifest = {
      appName: APP_NAME,
      appVersion: APP_VERSION,
      backupFormatVersion: BACKUP_FORMAT_VERSION,
      createdAt: new Date().toISOString(),
      songCount: libraryExport.length,
      historyCount: historyList.length,
      files: [
        ...packagedFiles,
        'metadata/library.json',
        'metadata/history.json',
        'metadata/settings.json'
      ]
    };

    zipEntries.push(
      { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) },
      { name: 'metadata/library.json', data: JSON.stringify(libraryExport, null, 2) },
      { name: 'metadata/history.json', data: JSON.stringify(historyList, null, 2) },
      { name: 'metadata/settings.json', data: JSON.stringify(settings, null, 2) }
    );

    onProgress({
      label: 'Đang tạo file RAMRIL_MUSIC_BACKUP.zip...',
      current: totalSongs,
      total: totalSongs + 1
    });

    const zipBlob = await global.RamrilZip.createZip(zipEntries, {
      onProgress: (done, total) => {
        onProgress({
          label: 'Đang đóng gói file ZIP...',
          current: done,
          total
        });
      }
    });

    if (!zipBlob || zipBlob.size < 22) {
      throw new Error('Tạo file backup thất bại (file ZIP không hợp lệ).');
    }

    return {
      blob: zipBlob,
      filename: 'RAMRIL_MUSIC_BACKUP.zip',
      songCount: libraryExport.length,
      historyCount: historyList.length
    };
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {}
    }, 3000);
  }

  /**
   * Fully inspect and validate a backup ZIP before making any changes to IndexedDB.
   */
  async function inspectBackupZip(file) {
    if (!file) {
      throw new Error('Chưa chọn file backup.');
    }

    const zip = await global.RamrilZip.readZip(file);

    if (!zip.entries.has('manifest.json')) {
      throw new Error('File ZIP thiếu manifest.json — không phải bản sao lưu RAMRIL MUSIC hợp lệ.');
    }
    if (!zip.entries.has('metadata/library.json')) {
      throw new Error('File ZIP thiếu metadata/library.json.');
    }

    let manifest;
    try {
      manifest = JSON.parse(await zip.getText('manifest.json'));
    } catch (_) {
      throw new Error('File manifest.json bị lỗi định dạng JSON.');
    }

    if (!manifest || manifest.appName !== APP_NAME) {
      throw new Error('Bản sao lưu không thuộc ứng dụng RAMRIL MUSIC.');
    }

    if (
      typeof manifest.backupFormatVersion !== 'number' ||
      manifest.backupFormatVersion > BACKUP_FORMAT_VERSION
    ) {
      throw new Error('Phiên bản cấu trúc bản sao lưu không tương thích với ứng dụng hiện tại.');
    }

    let library;
    try {
      library = JSON.parse(await zip.getText('metadata/library.json'));
    } catch (_) {
      throw new Error('File metadata/library.json bị lỗi định dạng JSON.');
    }

    if (!Array.isArray(library)) {
      throw new Error('Dữ liệu thư viện trong backup không hợp lệ.');
    }

    let history = [];
    if (zip.entries.has('metadata/history.json')) {
      try {
        const parsedHistory = JSON.parse(await zip.getText('metadata/history.json'));
        if (Array.isArray(parsedHistory)) {
          history = parsedHistory;
        }
      } catch (_) {
        history = [];
      }
    }

    let settings = {};
    if (zip.entries.has('metadata/settings.json')) {
      try {
        const parsedSettings = JSON.parse(await zip.getText('metadata/settings.json'));
        if (parsedSettings && typeof parsedSettings === 'object') {
          settings = parsedSettings;
        }
      } catch (_) {
        settings = {};
      }
    }

    const validSongs = [];
    const errors = [];
    let frequentCount = 0;
    let lessUsedCount = 0;

    for (const item of library) {
      if (!item || !item.id || !item.audioPath) {
        errors.push(`Bản ghi bài hát thiếu thông tin (ID hoặc đường dẫn audio).`);
        continue;
      }
      if (!zip.entries.has(item.audioPath)) {
        errors.push(`Thiếu file âm thanh: ${item.name || item.audioPath}`);
        continue;
      }
      const entryInfo = zip.entries.get(item.audioPath);
      if (!entryInfo || entryInfo.uncompSize <= 0) {
        errors.push(`File âm thanh rỗng: ${item.name || item.audioPath}`);
        continue;
      }
      const category = item.category === 'frequent' ? 'frequent' : 'less_used';
      if (category === 'frequent') {
        frequentCount++;
      } else {
        lessUsedCount++;
      }
      validSongs.push({ ...item, category });
    }

    return {
      zip,
      manifest,
      validSongs,
      history,
      settings,
      summary: {
        totalSongs: validSongs.length,
        frequentCount,
        lessUsedCount,
        historyCount: history.length,
        createdAt: manifest.createdAt || null,
        errors
      }
    };
  }

  /**
   * Apply a validated backup with mode: 'merge' | 'replace'.
   */
  async function applyRestore(inspected, mode, options) {
    const onProgress = options && typeof options.onProgress === 'function' ? options.onProgress : () => {};
    if (!inspected || !inspected.zip) {
      throw new Error('Không có dữ liệu sao lưu đã kiểm tra.');
    }

    const existingSongs = await global.RamrilStorage.getAllSongMeta();
    const existingIds = new Set(existingSongs.map((s) => s.id));
    const existingHistory = await global.RamrilStorage.getAllHistory();
    const existingHistoryIds = new Set(existingHistory.map((h) => h.id));

    if (mode === 'replace') {
      // Pre-extract check is already done; read entries carefully before committing
      const total = inspected.validSongs.length;
      const preparedSongs = [];

      try {
        for (let i = 0; i < total; i++) {
          const item = inspected.validSongs[i];
          onProgress({
            label: `Đang chuẩn bị khôi phục: ${item.name}`,
            current: i,
            total: total + 1
          });
          const blob = await inspected.zip.getBlob(item.audioPath, item.mimeType || 'audio/mpeg');
          preparedSongs.push({
            id: item.id,
            name: String(item.name || item.filename || 'Untitled Song').trim(),
            artist: String(item.artist || '').trim(),
            category: item.category === 'frequent' ? 'frequent' : 'less_used',
            filename: item.filename || item.audioPath.split('/').pop(),
            mimeType: item.mimeType || blob.type || 'audio/mpeg',
            size: blob.size,
            blob,
            playCount: Number(item.playCount) || 0,
            importedAt: Number(item.importedAt) || Date.now(),
            lastPlayedAt: item.lastPlayedAt || null
          });
        }
      } catch (err) {
        throw new Error(`Không thể giải nén file từ bản sao lưu: ${err.message || err}`);
      }

      // Now clear & write
      onProgress({ label: 'Đang thay thế thư viện...', current: total, total: total + 1 });
      await global.RamrilStorage.clearAllStores();

      let addedCount = 0;
      for (const song of preparedSongs) {
        await global.RamrilStorage.putSong(song);
        addedCount++;
      }

      const validIdSet = new Set(preparedSongs.map((s) => s.id));
      for (const h of inspected.history) {
        if (h && h.id && h.songId && validIdSet.has(h.songId)) {
          await global.RamrilStorage.addHistoryRecord(h);
        }
      }

      const safeSettings = {
        ...global.RamrilStorage.DEFAULT_SETTINGS,
        ...(inspected.settings || {})
      };
      await global.RamrilStorage.saveSettingsBatch(safeSettings);

      return { addedCount, skippedCount: 0, mode: 'replace' };
    }

    // MERGE mode: keep existing data, add missing songs without overwriting
    let addedCount = 0;
    let skippedCount = 0;
    const total = inspected.validSongs.length;

    for (let i = 0; i < total; i++) {
      const item = inspected.validSongs[i];
      onProgress({
        label: `Đang gộp bài hát: ${item.name}`,
        current: i + 1,
        total
      });

      if (existingIds.has(item.id)) {
        skippedCount++;
        continue;
      }

      const blob = await inspected.zip.getBlob(item.audioPath, item.mimeType || 'audio/mpeg');
      await global.RamrilStorage.addSong({
        id: item.id,
        name: String(item.name || item.filename || 'Untitled Song').trim(),
        artist: String(item.artist || '').trim(),
        category: item.category === 'frequent' ? 'frequent' : 'less_used',
        filename: item.filename || item.audioPath.split('/').pop(),
        mimeType: item.mimeType || blob.type || 'audio/mpeg',
        size: blob.size,
        blob,
        playCount: Number(item.playCount) || 0,
        importedAt: Number(item.importedAt) || Date.now(),
        lastPlayedAt: item.lastPlayedAt || null
      });
      existingIds.add(item.id);
      addedCount++;
    }

    // Merge history entries that belong to existing/added songs
    for (const h of inspected.history) {
      if (h && h.id && h.songId && existingIds.has(h.songId) && !existingHistoryIds.has(h.id)) {
        await global.RamrilStorage.addHistoryRecord(h);
        existingHistoryIds.add(h.id);
      }
    }

    return { addedCount, skippedCount, mode: 'merge' };
  }

  global.RamrilBackup = {
    createBackupZip,
    triggerDownload,
    inspectBackupZip,
    applyRestore
  };
})(window);

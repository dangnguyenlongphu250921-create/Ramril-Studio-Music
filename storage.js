/* ==========================================================================
   RAMRIL MUSIC — IndexedDB Storage Layer
   Object Stores:
     - songs    (keyPath: 'id')
     - history  (keyPath: 'id')
     - settings (keyPath: 'key')
   ========================================================================== */

(function (global) {
  'use strict';

  const DB_NAME = 'ramril_music_db';
  const DB_VERSION = 1;

  const DEFAULT_SETTINGS = {
    playbackSpeed: 1,
    repeatMode: 'off',       // 'off' | 'all' | 'one'
    shuffleEnabled: false,
    lastCategory: 'less_used' // 'frequent' | 'less_used'
  };

  let dbInstance = null;

  function openDB() {
    if (dbInstance) {
      return Promise.resolve(dbInstance);
    }

    return new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error('Trình duyệt này không hỗ trợ IndexedDB để lưu trữ nhạc ngoại tuyến.'));
        return;
      }

      const request = global.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        if (!db.objectStoreNames.contains('songs')) {
          const songStore = db.createObjectStore('songs', { keyPath: 'id' });
          songStore.createIndex('category', 'category', { unique: false });
          songStore.createIndex('importedAt', 'importedAt', { unique: false });
        }

        if (!db.objectStoreNames.contains('history')) {
          const historyStore = db.createObjectStore('history', { keyPath: 'id' });
          historyStore.createIndex('songId', 'songId', { unique: false });
          historyStore.createIndex('playedAt', 'playedAt', { unique: false });
        }

        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };

      request.onsuccess = () => {
        dbInstance = request.result;
        dbInstance.onversionchange = () => {
          dbInstance.close();
          dbInstance = null;
        };
        resolve(dbInstance);
      };

      request.onerror = () => {
        reject(request.error || new Error('Không thể mở cơ sở dữ liệu IndexedDB.'));
      };

      request.onblocked = () => {
        reject(new Error('Cơ sở dữ liệu đang bị khóa bởi tab khác. Hãy đóng các tab RAMRIL MUSIC khác rồi tải lại.'));
      };
    });
  }

  function isQuotaError(err) {
    if (!err) return false;
    return (
      err.name === 'QuotaExceededError' ||
      err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err.code === 22 ||
      err.code === 1014 ||
      /quota/i.test(String(err.message || ''))
    );
  }

  function stripBlob(song) {
    if (!song) return null;
    const { blob, ...meta } = song;
    return {
      ...meta,
      size: typeof meta.size === 'number' ? meta.size : (blob ? blob.size : 0)
    };
  }

  /**
   * Retrieve all songs WITHOUT holding all audio Blobs in RAM at once.
   */
  async function getAllSongMeta() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('songs', 'readonly');
      const store = tx.objectStore('songs');
      const list = [];

      const cursorReq = store.openCursor();
      cursorReq.onsuccess = (event) => {
        const cursor = event.target.result;
        if (cursor) {
          list.push(stripBlob(cursor.value));
          cursor.continue();
        }
      };

      tx.oncomplete = () => resolve(list);
      tx.onerror = () => reject(tx.error || new Error('Không thể đọc danh sách bài hát.'));
    });
  }

  async function getSongById(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('songs', 'readonly');
      const req = tx.objectStore('songs').get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error('Không thể đọc dữ liệu bài hát.'));
    });
  }

  async function getSongBlob(id) {
    const song = await getSongById(id);
    if (!song || !song.blob) {
      return null;
    }
    return song.blob;
  }

  async function addSong(songRecord) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('songs', 'readwrite');
      tx.objectStore('songs').add(songRecord);
      tx.oncomplete = () => resolve(stripBlob(songRecord));
      tx.onerror = () => reject(tx.error || new Error('Không thể lưu bài hát vào thiết bị.'));
      tx.onabort = () => reject(tx.error || new Error('Giao dịch lưu bài hát đã bị hủy.'));
    });
  }

  async function putSong(songRecord) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('songs', 'readwrite');
      tx.objectStore('songs').put(songRecord);
      tx.oncomplete = () => resolve(stripBlob(songRecord));
      tx.onerror = () => reject(tx.error || new Error('Không thể cập nhật bài hát.'));
      tx.onabort = () => reject(tx.error || new Error('Giao dịch cập nhật bài hát đã bị hủy.'));
    });
  }

  async function updateSongMeta(id, patch) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('songs', 'readwrite');
      const store = tx.objectStore('songs');
      const req = store.get(id);
      let updatedMeta = null;

      req.onsuccess = () => {
        const current = req.result;
        if (!current) {
          tx.abort();
          reject(new Error('Không tìm thấy bài hát trong cơ sở dữ liệu.'));
          return;
        }
        const merged = {
          ...current,
          ...patch,
          id: current.id,
          blob: current.blob
        };
        updatedMeta = stripBlob(merged);
        store.put(merged);
      };

      req.onerror = () => reject(req.error || new Error('Không thể đọc bài hát để cập nhật.'));
      tx.oncomplete = () => resolve(updatedMeta);
      tx.onerror = () => reject(tx.error || new Error('Không thể lưu thay đổi bài hát.'));
    });
  }

  /**
   * Delete a song and consistently remove its history entries in one transaction.
   */
  async function deleteSongWithHistory(songId) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['songs', 'history'], 'readwrite');
      const songStore = tx.objectStore('songs');
      const historyStore = tx.objectStore('history');

      songStore.delete(songId);

      const idx = historyStore.index('songId');
      const keyReq = idx.openKeyCursor(IDBKeyRange.only(songId));
      keyReq.onsuccess = (event) => {
        const cursor = event.target.result;
        if (cursor) {
          historyStore.delete(cursor.primaryKey);
          cursor.continue();
        }
      };

      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('Không thể xóa bài hát khỏi IndexedDB.'));
    });
  }

  /**
   * Increment playCount, update lastPlayedAt, and add a history record atomically.
   */
  async function recordPlayStart(songId) {
    const db = await openDB();
    const playedAt = Date.now();
    const historyRecord = {
      id: `hist_${playedAt}_${Math.random().toString(36).slice(2, 8)}`,
      songId,
      playedAt
    };

    return new Promise((resolve, reject) => {
      const tx = db.transaction(['songs', 'history'], 'readwrite');
      const songStore = tx.objectStore('songs');
      const historyStore = tx.objectStore('history');
      let updatedMeta = null;

      const req = songStore.get(songId);
      req.onsuccess = () => {
        const song = req.result;
        if (!song) return;
        const nextCount = (Number(song.playCount) || 0) + 1;
        const updated = {
          ...song,
          playCount: nextCount,
          lastPlayedAt: playedAt
        };
        updatedMeta = stripBlob(updated);
        songStore.put(updated);
        historyStore.add(historyRecord);
      };

      tx.oncomplete = () => resolve({ song: updatedMeta, history: historyRecord });
      tx.onerror = () => reject(tx.error || new Error('Không thể ghi nhận lượt phát.'));
    });
  }

  async function getAllHistory() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('history', 'readonly');
      const req = tx.objectStore('history').getAll();
      req.onsuccess = () => {
        const items = Array.isArray(req.result) ? req.result : [];
        items.sort((a, b) => (b.playedAt || 0) - (a.playedAt || 0));
        resolve(items);
      };
      req.onerror = () => reject(req.error || new Error('Không thể đọc lịch sử nghe.'));
    });
  }

  async function addHistoryRecord(record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('history', 'readwrite');
      tx.objectStore('history').put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error || new Error('Không thể lưu bản ghi lịch sử.'));
    });
  }

  async function getSettings() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('settings', 'readonly');
      const req = tx.objectStore('settings').getAll();
      req.onsuccess = () => {
        const result = { ...DEFAULT_SETTINGS };
        const rows = Array.isArray(req.result) ? req.result : [];
        for (const row of rows) {
          if (row && typeof row.key === 'string') {
            result[row.key] = row.value;
          }
        }
        resolve(result);
      };
      req.onerror = () => reject(req.error || new Error('Không thể đọc cài đặt.'));
    });
  }

  async function saveSetting(key, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('settings', 'readwrite');
      tx.objectStore('settings').put({ key, value });
      tx.oncomplete = () => resolve(value);
      tx.onerror = () => reject(tx.error || new Error('Không thể lưu cài đặt.'));
    });
  }

  async function saveSettingsBatch(settingsObj) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('settings', 'readwrite');
      const store = tx.objectStore('settings');
      for (const [key, value] of Object.entries(settingsObj || {})) {
        store.put({ key, value });
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('Không thể lưu nhóm cài đặt.'));
    });
  }

  async function clearAllStores() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['songs', 'history', 'settings'], 'readwrite');
      tx.objectStore('songs').clear();
      tx.objectStore('history').clear();
      tx.objectStore('settings').clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('Không thể làm sạch dữ liệu cũ.'));
    });
  }

  async function getStorageEstimate() {
    const result = {
      supported: false,
      usage: 0,
      quota: 0,
      persisted: null
    };

    try {
      if (navigator.storage && typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        result.supported = true;
        result.usage = Number(est.usage) || 0;
        result.quota = Number(est.quota) || 0;
      }
      if (navigator.storage && typeof navigator.storage.persisted === 'function') {
        result.persisted = await navigator.storage.persisted();
      }
    } catch (_) {
      // Non-fatal
    }

    return result;
  }

  async function requestPersistentStorage() {
    if (!navigator.storage || typeof navigator.storage.persist !== 'function') {
      return { supported: false, persisted: false };
    }
    try {
      const persisted = await navigator.storage.persist();
      return { supported: true, persisted };
    } catch (_) {
      return { supported: true, persisted: false };
    }
  }

  global.RamrilStorage = {
    DB_NAME,
    DB_VERSION,
    DEFAULT_SETTINGS,
    openDB,
    isQuotaError,
    getAllSongMeta,
    getSongById,
    getSongBlob,
    addSong,
    putSong,
    updateSongMeta,
    deleteSongWithHistory,
    recordPlayStart,
    getAllHistory,
    addHistoryRecord,
    getSettings,
    saveSetting,
    saveSettingsBatch,
    clearAllStores,
    getStorageEstimate,
    requestPersistentStorage
  };
})(window);

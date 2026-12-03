/*
 * KONSELON V6.0 — FIREBASE REALTIME DATABASE BACKEND
 * SMK NASHIRUL HUDA
 * Deploy: Google Apps Script | Database: Firebase Realtime Database
 */

const CFG = {
  APP_NAME: 'KonselON',
  SCHOOL: 'SMK Nashirul Huda',

  FIREBASE_URL: 'https://konselon-nh-firebase-default-rtdb.asia-southeast1.firebasedatabase.app',
  FIREBASE_SECRET: 'FCRon8yuZHjMg97NOlYwCLpVCdvFJPsCs5Jfjf5e',

  // Opsional: hanya dipakai jika Anda menjalankan migrateSheetsToFirebase()
  LEGACY_SPREADSHEET_ID: '1bn-MoQfeAjN-mXX5C8ohv5wRJunm1gPAcN5jTWFZ27g',

  DEFAULT_TEACHER_CODE: 'BK2026',
  SESSION_TTL: 21600,
  MAX_MESSAGE: 2000,
  CATEGORIES: [
    { id: 'belajar', name: 'Kesulitan Belajar', icon: '📚' },
    { id: 'pribadi', name: 'Masalah Pribadi', icon: '💜' },
    { id: 'pelanggaran', name: 'Laporan Pelanggaran', icon: '🛡️' },
    { id: 'saran', name: 'Kotak Saran', icon: '💬' }
  ]
};

// ========================================
// WEB APP
// ========================================
function doGet(e) {
  const mode =
    e && e.parameter && e.parameter.mode === 'guru'
      ? 'guru'
      : 'siswa';
  const page = HtmlService.createTemplateFromFile('Index');
  page.appMode = mode;
  page.webAppUrl = ScriptApp.getService().getUrl() || '';
  return page.evaluate()
    .setTitle('KonselON | SMK Nashirul Huda')
    .setFaviconUrl('https://w7.pngwing.com/pngs/83/988/png-transparent-conversation-computer-icons-dialogue-online-chat-conversation-miscellaneous-english-speech-balloon-thumbnail.png')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ========================================
// FIREBASE REST HELPER
// ========================================
function fbUrl_(path, queryParams = '') {
  const base = String(CFG.FIREBASE_URL || '').replace(/\/+$/, '');
  const cleanPath = String(path || '').replace(/^\/+|\/+$/g, '');
  const auth = CFG.FIREBASE_SECRET
    ? 'auth=' + encodeURIComponent(CFG.FIREBASE_SECRET)
    : '';
  const query = [auth, queryParams].filter(Boolean).join('&');
  return base + '/' + cleanPath + '.json' + (query ? '?' + query : '');
}

function fbRequest_(method, path, payload, queryParams = '') {
  const options = {
    method: method,
    contentType: 'application/json',
    muteHttpExceptions: true
  };
  if (payload !== undefined) {
    options.payload = JSON.stringify(payload);
  }
  const res = UrlFetchApp.fetch(fbUrl_(path, queryParams), options);
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('Firebase error (' + code + '): ' + text);
  }
  return text ? JSON.parse(text) : null;
}

function fbGet_(path, queryParams = '') {
  return fbRequest_('get', path, undefined, queryParams);
}

function fbSet_(path, data) {
  return fbRequest_('put', path, data);
}

function fbPatch_(path, data) {
  return fbRequest_('patch', path, data);
}

// ========================================
// UTILITIES
// ========================================
function id_() {
  return Utilities.getUuid();
}

function iso_(value) {
  if (!value) return '';
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? '' : value.toISOString();
  }
  const date = new Date(value);
  return isNaN(date.getTime()) ? '' : date.toISOString();
}

function hash_(value, salt) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(salt) + '::' + String(value),
    Utilities.Charset.UTF_8
  );
  return bytes.map(b =>
    ('0' + (b & 255).toString(16)).slice(-2)
  ).join('');
}

function result_(callback) {
  try {
    return {
      success: true,
      data: callback()
    };
  } catch (error) {
    console.error(error);
    return {
      success: false,
      error: error.message || 'Terjadi kesalahan.'
    };
  }
}

// ========================================
// SETTINGS & KODE GURU BK
// ========================================
function getSettings_(forceRefresh = false) {
  const cache = CacheService.getScriptCache();
  if (!forceRefresh) {
    const cached = cache.get('konselon_fb_settings');
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch (e) {}
    }
  }
  const data = fbGet_('Settings') || {};
  cache.put('konselon_fb_settings', JSON.stringify(data), 180);
  return data;
}

function getSetting_(key, fallback = '') {
  const settings = getSettings_(false);
  return settings[key] !== undefined && settings[key] !== null
    ? String(settings[key])
    : String(fallback);
}

function setSetting_(key, value) {
  fbPatch_('Settings', { [key]: String(value) });
  CacheService.getScriptCache().remove('konselon_fb_settings');
}

function getTeacherCode_() {
  const code = String(getSetting_('teacherCode', '')).trim();
  return code || CFG.DEFAULT_TEACHER_CODE;
}

function settingTrue_(value) {
  return ['TRUE', '1', 'YES', 'ON'].includes(
    String(value ?? '').trim().toUpperCase()
  );
}

function teacherAvailable_() {
  return settingTrue_(getSetting_('teacherOnline', 'FALSE'));
}

function teacherOnline_() {
  if (!teacherAvailable_()) return false;
  const last = Number(PropertiesService.getScriptProperties()
    .getProperty('TEACHER_LAST_SEEN') || 0);
  const age = Date.now() - last;
  return last > 0 && age >= 0 && age <= 75000;
}

function touchTeacher_(token) {
  if (!teacherAvailable_()) return;
  const props = PropertiesService.getScriptProperties();
  const last = Number(props.getProperty('TEACHER_LAST_SEEN') || 0);
  if (Date.now() - last < 15000) return;
  props.setProperties({
    TEACHER_LAST_SEEN: String(Date.now()),
    TEACHER_ACTIVE_SESSION: hash_(token, 'KONSELON_PRESENCE_V1')
  });
}

function clearTeacherPresence_(token) {
  const props = PropertiesService.getScriptProperties();
  if (!token || props.getProperty('TEACHER_ACTIVE_SESSION') ===
      hash_(token, 'KONSELON_PRESENCE_V1')) {
    props.deleteProperty('TEACHER_LAST_SEEN');
    props.deleteProperty('TEACHER_ACTIVE_SESSION');
  }
}

function audit_(actorId, action, targetId) {
  const logId = id_();
  fbSet_('AuditLogs/' + logId, {
    id: logId,
    createdAt: new Date().toISOString(),
    actorId: String(actorId),
    action: String(action),
    targetId: String(targetId)
  });
}

// ========================================
// INSTALASI & TES KONEKSI FIREBASE
// ========================================
function installKonselON() {
  const current = fbGet_('Settings') || {};
  const updates = {};
  if (!current.schoolName) updates.schoolName = CFG.SCHOOL;
  if (!current.teacherOnline) updates.teacherOnline = 'FALSE';
  if (current.whatsappNumber === undefined) updates.whatsappNumber = '';
  if (!current.teacherCode) updates.teacherCode = CFG.DEFAULT_TEACHER_CODE;

  if (Object.keys(updates).length > 0) {
    fbPatch_('Settings', updates);
  }
  CacheService.getScriptCache().remove('konselon_fb_settings');
  const msg = 'FIREBASE SIAP DIGUNAKAN (Kode Guru BK: ' + getTeacherCode_() + ')';
  console.log(msg);
  return msg;
}

function testDatabase() {
  const response = result_(() => {
    const settings = getSettings_(true);
    const users = fbGet_('Users') || {};
    const chats = fbGet_('Chats') || {};
    return {
      connected: true,
      database: 'Firebase Realtime Database',
      url: CFG.FIREBASE_URL,
      totalUsers: Object.keys(users).length,
      totalChats: Object.keys(chats).length,
      teacherCodeActive: settings.teacherCode || CFG.DEFAULT_TEACHER_CODE
    };
  });
  console.log(JSON.stringify(response, null, 2));
  return response;
}

// ========================================
// PUBLIK
// ========================================
function publicData() {
  return result_(() => {
    const settings = getSettings_(false);
    const available = settingTrue_(settings.teacherOnline || 'FALSE');
    let online = false;
    if (available) {
      const last = Number(PropertiesService.getScriptProperties()
        .getProperty('TEACHER_LAST_SEEN') || 0);
      const age = Date.now() - last;
      online = last > 0 && age >= 0 && age <= 75000;
    }
    return {
      schoolName: settings.schoolName || CFG.SCHOOL,
      categories: CFG.CATEGORIES,
      teacherOnline: online,
      teacherAvailable: available,
      whatsappNumber: settings.whatsappNumber || ''
    };
  });
}

// ========================================
// SESSION
// ========================================
function createSession_(user) {
  const token = id_() + id_();
  CacheService.getScriptCache().put(
    'session_' + token,
    JSON.stringify(user),
    CFG.SESSION_TTL
  );
  return token;
}

function requireSession_(token, role) {
  if (!token) {
    throw new Error('Silakan login.');
  }
  const raw = CacheService.getScriptCache().get('session_' + token);
  if (!raw) {
    throw new Error('Sesi berakhir. Silakan login kembali.');
  }
  const user = JSON.parse(raw);
  if (role && user.role !== role) {
    throw new Error('Akses ditolak.');
  }
  if (user.role === 'student') {
    const record = fbGet_('Users/' + user.id);
    if (
      !record ||
      String(record.status || 'active').trim().toLowerCase() !== 'active' ||
      String(record.passwordVersion || '1') !== String(user.version)
    ) {
      throw new Error('Sesi akun siswa tidak berlaku.');
    }
  }
  return user;
}

function checkSession(token) {
  return result_(() => ({
    user: requireSession_(token)
  }));
}

function logout(token) {
  return result_(() => {
    if (token) {
      try {
        const user = requireSession_(token);
        if (user.role === 'teacher') clearTeacherPresence_(token);
      } catch (e) {}
      CacheService.getScriptCache().remove('session_' + token);
    }
    return true;
  });
}

// ========================================
// PEMBATASAN PERCOBAAN LOGIN
// ========================================
function loginKey_(type, username) {
  const raw = type + ':' + String(username || '').toLowerCase();
  return 'login_' + hash_(raw, 'KonselON');
}

function checkLoginLimit_(key) {
  const count = Number(CacheService.getScriptCache().get(key) || 0);
  if (count >= 5) {
    throw new Error('Terlalu banyak percobaan login. Coba lagi dalam 15 menit.');
  }
}

function failedLogin_(key) {
  const cache = CacheService.getScriptCache();
  const count = Number(cache.get(key) || 0);
  cache.put(key, String(count + 1), 900);
}

function clearLogin_(key) {
  CacheService.getScriptCache().remove(key);
}

// ========================================
// REGISTRASI & LOGIN SISWA
// ========================================
function registerStudent(username, password) {
  return result_(() => {
    username = String(username || '').trim();
    password = String(password || '');

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
      throw new Error('Username harus 3-24 karakter (huruf, angka, underscore).');
    }
    if (password.length < 6) {
      throw new Error('Password minimal 6 karakter.');
    }

    const lower = username.toLowerCase();
    const usersObj = fbGet_('Users') || {};
    const exists = Object.values(usersObj).some(x =>
      x && (
        String(x.usernameLower || '').trim().toLowerCase() === lower ||
        String(x.username || '').trim().toLowerCase() === lower
      )
    );

    if (exists) {
      throw new Error('Username sudah dipakai.');
    }

    const userId = id_();
    const salt = id_();

    fbSet_('Users/' + userId, {
      id: userId,
      username: username,
      usernameLower: lower,
      passwordHash: hash_(password, salt),
      salt: salt,
      role: 'student',
      status: 'active',
      createdAt: new Date().toISOString(),
      passwordVersion: id_()
    });

    audit_(userId, 'REGISTER_STUDENT', userId);

    return {
      username,
      message: 'Registrasi berhasil.'
    };
  });
}

function loginStudent(username, password) {
  return result_(() => {
    const cleanUsername = String(username || '').trim();
    const lower = cleanUsername.toLowerCase();
    const rawPassword = String(password || '');

    if (!lower || !rawPassword) {
      throw new Error('Username dan password wajib diisi.');
    }

    const key = loginKey_('student', lower);
    checkLoginLimit_(key);

    const usersObj = fbGet_('Users') || {};
    const user = Object.values(usersObj).find(x =>
      x &&
      (
        String(x.usernameLower || '').trim().toLowerCase() === lower ||
        String(x.username || '').trim().toLowerCase() === lower
      ) &&
      String(x.role || 'student').trim().toLowerCase() === 'student'
    );

    const storedHash = String(user ? (user.passwordHash || '') : '').trim();
    const userSalt = String(user ? (user.salt || '') : '').trim();

    const isPasswordValid = Boolean(user && storedHash) && (
      (userSalt && hash_(rawPassword, userSalt) === storedHash) ||
      (!userSalt && rawPassword === storedHash)
    );

    if (!isPasswordValid) {
      failedLogin_(key);
      throw new Error('Username atau password salah.');
    }

    if (String(user.status || 'active').trim().toLowerCase() !== 'active') {
      throw new Error('Akun tidak aktif.');
    }

    clearLogin_(key);

    const data = {
      id: String(user.id),
      username: String(user.username || cleanUsername),
      role: 'student',
      version: String(user.passwordVersion || '1')
    };

    audit_(data.id, 'LOGIN_STUDENT', data.id);

    return {
      user: data,
      token: createSession_(data)
    };
  });
}

// ========================================
// LOGIN GURU BK
// ========================================
function loginTeacher(password) {
  return result_(() => {
    const cleanInput = String(password || '').trim();
    if (!cleanInput) {
      throw new Error('Kode masuk Guru BK wajib diisi.');
    }

    const key = loginKey_('teacher', 'guru');
    checkLoginLimit_(key);

    let isValid = cleanInput === getTeacherCode_();
    let teacherId = 'TEACHER';
    let teacherName = 'Guru BK';

    if (!isValid) {
      const usersObj = fbGet_('Users') || {};
      const teacherRow = Object.values(usersObj).find(x =>
        x &&
        String(x.role || '').trim().toLowerCase() === 'teacher' &&
        String(x.status || 'active').trim().toLowerCase() === 'active'
      );
      if (teacherRow) {
        teacherId = String(teacherRow.id || 'TEACHER');
        teacherName = String(teacherRow.username || 'Guru BK');
        const stored = String(teacherRow.passwordHash || '').trim();
        const salt = String(teacherRow.salt || '').trim();
        if (stored) {
          isValid = salt
            ? hash_(cleanInput, salt) === stored
            : cleanInput === stored;
        }
      }
    }

    if (!isValid) {
      failedLogin_(key);
      throw new Error('Kode masuk Guru BK salah.');
    }

    clearLogin_(key);

    const user = {
      id: teacherId,
      username: teacherName,
      role: 'teacher',
      version: '1'
    };

    audit_(teacherId, 'LOGIN_TEACHER', teacherId);

    const token = createSession_(user);
    touchTeacher_(token);
    return { user, token };
  });
}

// ========================================
// CHAT HELPERS
// ========================================
function getChat_(chatId) {
  const chat = fbGet_('Chats/' + String(chatId));
  if (!chat || String(chat.status) !== 'active') {
    throw new Error('Percakapan tidak ditemukan.');
  }
  return chat;
}

function chatAccess_(token, chatId) {
  const user = requireSession_(token);
  const chat = getChat_(chatId);
  if (user.role === 'student' && String(chat.studentId) !== user.id) {
    throw new Error('Akses ditolak.');
  }
  return { user, chat };
}

function category_(id) {
  return CFG.CATEGORIES.find(x => x.id === id);
}

// ========================================
// BUAT CHAT SISWA
// ========================================
function createStudentChat(token, category) {
  return result_(() => {
    const user = requireSession_(token, 'student');
    if (!category_(category)) {
      throw new Error('Kategori tidak valid.');
    }

    const chatsObj = fbGet_('Chats') || {};
    const existing = Object.values(chatsObj).find(c =>
      c &&
      String(c.studentId) === user.id &&
      String(c.category) === category &&
      String(c.status) === 'active'
    );

    if (existing) {
      return { id: String(existing.id) };
    }

    const id = id_();
    const now = new Date().toISOString();
    fbSet_('Chats/' + id, {
      id: id,
      studentId: user.id,
      studentName: user.username,
      category: category,
      createdAt: now,
      updatedAt: now,
      lastMessage: '',
      lastSenderRole: '',
      status: 'active'
    });

    audit_(user.id, 'CREATE_CHAT', id);
    return { id };
  });
}

// ========================================
// DAFTAR CHAT
// ========================================
function listChats(token) {
  return result_(() => {
    const user = requireSession_(token);
    const chatsObj = fbGet_('Chats') || {};
    const chatsRaw = Object.values(chatsObj).filter(c =>
      c &&
      String(c.status) === 'active' &&
      (user.role === 'teacher' || String(c.studentId) === user.id)
    );

    if (!chatsRaw.length) return [];

    const messagesObj = fbGet_('Messages') || {};
    const readKey = user.role === 'teacher' ? 'readByTeacher' : 'readByStudent';

    return chatsRaw
      .map(c => {
        const cId = String(c.id);
        const chatMsgs = messagesObj[cId] ? Object.values(messagesObj[cId]) : [];
        let unread = 0;
        for (let i = 0; i < chatMsgs.length; i++) {
          const m = chatMsgs[i];
          if (
            m &&
            !m.deletedAt &&
            String(m.senderRole) !== user.role &&
            String(m[readKey]).toUpperCase() !== 'TRUE'
          ) {
            unread++;
          }
        }
        return {
          id: cId,
          studentId: String(c.studentId),
          username: String(c.studentName || 'Siswa'),
          category: String(c.category),
          updatedAt: iso_(c.updatedAt),
          lastMessage: String(c.lastMessage || ''),
          unread: unread
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  });
}

// ========================================
// MEMBACA PESAN
// ========================================
function listMessages(token, chatId) {
  return result_(() => {
    chatAccess_(token, chatId);
    const msgsObj = fbGet_('Messages/' + String(chatId)) || {};
    return Object.values(msgsObj)
      .filter(m => m && !m.deletedAt)
      .sort((a, b) => iso_(a.createdAt).localeCompare(iso_(b.createdAt)))
      .map(m => ({
        id: String(m.id),
        senderRole: String(m.senderRole),
        message: String(m.message),
        createdAt: iso_(m.createdAt)
      }));
  });
}

// ========================================
// KIRIM PESAN
// ========================================
function sendMessage(token, chatId, message) {
  return result_(() => {
    const { user } = chatAccess_(token, chatId);
    message = String(message || '').trim();
    if (!message) {
      throw new Error('Pesan tidak boleh kosong.');
    }
    if (message.length > CFG.MAX_MESSAGE) {
      throw new Error('Pesan maksimal 2000 karakter.');
    }

    const id = id_();
    const now = new Date().toISOString();
    const cId = String(chatId);

    fbSet_('Messages/' + cId + '/' + id, {
      id: id,
      chatId: cId,
      senderId: user.id,
      senderRole: user.role,
      message: message,
      createdAt: now,
      readByStudent: user.role === 'student' ? 'TRUE' : 'FALSE',
      readByTeacher: user.role === 'teacher' ? 'TRUE' : 'FALSE',
      deletedAt: ''
    });

    fbPatch_('Chats/' + cId, {
      updatedAt: now,
      lastMessage: message.slice(0, 120),
      lastSenderRole: user.role
    });

    return {
      id: id,
      createdAt: now
    };
  });
}

// ========================================
// TANDA PESAN DIBACA
// ========================================
function markRead(token, chatId) {
  return result_(() => {
    const { user } = chatAccess_(token, chatId);
    const cId = String(chatId);
    const fieldName = user.role === 'teacher' ? 'readByTeacher' : 'readByStudent';
    const msgsObj = fbGet_('Messages/' + cId) || {};
    const patchPayload = {};

    Object.keys(msgsObj).forEach(mId => {
      const m = msgsObj[mId];
      if (
        m &&
        !m.deletedAt &&
        String(m.senderRole) !== user.role &&
        String(m[fieldName]).toUpperCase() !== 'TRUE'
      ) {
        patchPayload[mId + '/' + fieldName] = 'TRUE';
      }
    });

    if (Object.keys(patchPayload).length > 0) {
      fbPatch_('Messages/' + cId, patchPayload);
    }
    return true;
  });
}

// ========================================
// DASHBOARD GURU BK
// ========================================
function teacherDashboard(token) {
  return result_(() => {
    requireSession_(token, 'teacher');
    touchTeacher_(token);
    const response = listChats(token);
    if (!response.success) {
      throw new Error(response.error);
    }
    const chats = response.data;
    const counts = {};
    let unreadTotal = 0;
    const studentSet = new Set();

    chats.forEach(c => {
      counts[c.category] = (counts[c.category] || 0) + 1;
      unreadTotal += c.unread;
      studentSet.add(c.studentId);
    });

    const perCategory = CFG.CATEGORIES.map(category => ({
      id: category.id,
      name: category.name,
      icon: category.icon,
      total: counts[category.id] || 0
    }));

    return {
      totalChats: chats.length,
      unread: unreadTotal,
      students: studentSet.size,
      online: teacherOnline_(),
      perCategory
    };
  });
}

// ========================================
// HAPUS PESAN
// ========================================
function deleteMessage(token, messageId) {
  return result_(() => {
    const user = requireSession_(token, 'teacher');
    const allMsgs = fbGet_('Messages') || {};
    let foundChatId = null;
    let foundMsg = null;

    Object.keys(allMsgs).forEach(cId => {
      if (allMsgs[cId] && allMsgs[cId][messageId] && !allMsgs[cId][messageId].deletedAt) {
        foundChatId = cId;
        foundMsg = allMsgs[cId][messageId];
      }
    });

    if (!foundMsg || !foundChatId) {
      throw new Error('Pesan tidak ditemukan.');
    }

    const now = new Date().toISOString();
    fbPatch_('Messages/' + foundChatId + '/' + messageId, {
      deletedAt: now
    });

    const chatMsgs = Object.values(allMsgs[foundChatId] || {})
      .filter(x => x && String(x.id) !== String(messageId) && !x.deletedAt)
      .sort((a, b) => iso_(a.createdAt).localeCompare(iso_(b.createdAt)));

    const last = chatMsgs.length ? chatMsgs[chatMsgs.length - 1] : null;
    fbPatch_('Chats/' + foundChatId, {
      updatedAt: last ? last.createdAt : now,
      lastMessage: last ? String(last.message).slice(0, 120) : '',
      lastSenderRole: last ? last.senderRole : ''
    });

    audit_(user.id, 'DELETE_MESSAGE', messageId);
    return {
      message: 'Pesan dihapus dari tampilan.'
    };
  });
}

// ========================================
// HAPUS / ARSIP CHAT
// ========================================
function deleteChat(token, chatId) {
  return result_(() => {
    const user = requireSession_(token, 'teacher');
    const cId = String(chatId);
    getChat_(cId);
    fbPatch_('Chats/' + cId, { status: 'deleted' });
    audit_(user.id, 'DELETE_CHAT', cId);
    return {
      message: 'Chat dihapus dari tampilan.'
    };
  });
}

// ========================================
// PENGATURAN GURU BK
// ========================================
function saveTeacherSettings(token, data) {
  return result_(() => {
    const user = requireSession_(token, 'teacher');
    const dataObj = data || {};
    let whatsapp = String(dataObj.whatsapp || '').replace(/\D/g, '');
    if (whatsapp.startsWith('0')) {
      whatsapp = '62' + whatsapp.slice(1);
    }
    if (whatsapp && !/^62\d{8,13}$/.test(whatsapp)) {
      throw new Error('Nomor WA harus format Indonesia, contoh 628123456789.');
    }
    const online = dataObj.online === true;
    fbPatch_('Settings', {
      whatsappNumber: whatsapp,
      teacherOnline: online ? 'TRUE' : 'FALSE'
    });
    CacheService.getScriptCache().remove('konselon_fb_settings');
    if (online) touchTeacher_(token);
    else clearTeacherPresence_(null);
    audit_(user.id, 'UPDATE_SETTINGS', 'TEACHER');
    return {
      whatsapp,
      online,
      message: 'Pengaturan disimpan.'
    };
  });
}

// ========================================
// UBAH KODE MASUK / PASSWORD
// ========================================
function changePassword(token, oldPassword, newPassword) {
  return result_(() => {
    const user = requireSession_(token);
    const cleanOld = String(oldPassword || '').trim();
    const cleanNew = String(newPassword || '').trim();

    if (!cleanNew) {
      throw new Error('Kode/Password baru wajib diisi.');
    }
    if (cleanNew === cleanOld) {
      throw new Error('Kode/Password baru harus berbeda.');
    }

    if (user.role === 'teacher') {
      if (cleanNew.length < 4) {
        throw new Error('Kode masuk Guru BK minimal 4 karakter.');
      }
      if (cleanOld !== getTeacherCode_()) {
        throw new Error('Kode masuk lama salah.');
      }
      setSetting_('teacherCode', cleanNew);
    } else {
      if (cleanNew.length < 6) {
        throw new Error('Password baru minimal 6 karakter.');
      }
      const record = fbGet_('Users/' + user.id);
      const storedHash = String(record ? (record.passwordHash || '') : '').trim();
      const userSalt = String(record ? (record.salt || '') : '').trim();

      const isOldValid = Boolean(record && storedHash) && (
        (userSalt && hash_(cleanOld, userSalt) === storedHash) ||
        (!userSalt && cleanOld === storedHash)
      );

      if (!isOldValid) {
        throw new Error('Password lama salah.');
      }

      const salt = id_();
      fbPatch_('Users/' + user.id, {
        passwordHash: hash_(cleanNew, salt),
        salt: salt,
        passwordVersion: id_()
      });
    }

    audit_(user.id, 'CHANGE_PASSWORD', user.id);
    return {
      message: 'Berhasil diubah. Silakan login ulang.'
    };
  });
}

// ========================================
// OPSIONAL: MIGRASI DATA LAMA DARI SHEETS KE FIREBASE
// ========================================
function migrateSheetsToFirebase() {
  const ss = SpreadsheetApp.openById(CFG.LEGACY_SPREADSHEET_ID);
  const readSheet = name => {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.getLastRow() <= 1) return [];
    const vals = sh.getDataRange().getValues();
    const headers = vals[0];
    return vals.slice(1).map(r => {
      const o = {};
      headers.forEach((h, i) => o[h] = r[i]);
      return o;
    });
  };

  const users = {};
  readSheet('Users').forEach(u => {
    if (!u.id) return;
    users[String(u.id)] = {
      id: String(u.id),
      username: String(u.username || ''),
      usernameLower: String(u.usernameLower || '').toLowerCase(),
      passwordHash: String(u.passwordHash || ''),
      salt: String(u.salt || ''),
      role: String(u.role || 'student'),
      status: String(u.status || 'active'),
      createdAt: iso_(u.createdAt),
      passwordVersion: String(u.passwordVersion || '1')
    };
  });

  const chats = {};
  readSheet('Chats').forEach(c => {
    if (!c.id) return;
    const u = users[String(c.studentId)];
    chats[String(c.id)] = {
      id: String(c.id),
      studentId: String(c.studentId),
      studentName: u ? u.username : 'Siswa',
      category: String(c.category),
      createdAt: iso_(c.createdAt),
      updatedAt: iso_(c.updatedAt),
      lastMessage: String(c.lastMessage || ''),
      lastSenderRole: String(c.lastSenderRole || ''),
      status: String(c.status || 'active')
    };
  });

  const messages = {};
  readSheet('Messages').forEach(m => {
    if (!m.id || !m.chatId) return;
    const cId = String(m.chatId);
    if (!messages[cId]) messages[cId] = {};
    messages[cId][String(m.id)] = {
      id: String(m.id),
      chatId: cId,
      senderId: String(m.senderId || ''),
      senderRole: String(m.senderRole || ''),
      message: String(m.message || ''),
      createdAt: iso_(m.createdAt),
      readByStudent: String(m.readByStudent || 'FALSE'),
      readByTeacher: String(m.readByTeacher || 'FALSE'),
      deletedAt: iso_(m.deletedAt)
    };
  });

  const settings = {};
  readSheet('Settings').forEach(s => {
    if (s.key) settings[String(s.key)] = String(s.value ?? '');
  });

  fbPatch_('Users', users);
  fbPatch_('Chats', chats);
  fbPatch_('Messages', messages);
  fbPatch_('Settings', settings);
  return 'MIGRASI SELESAI: ' + Object.keys(users).length + ' akun, ' + Object.keys(chats).length + ' chat dipindahkan.';
}
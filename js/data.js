// ============================================================
//  Данные: подключение, вход, загрузка, интервальное повторение, баллы
// ============================================================
const S = {
  sb: null, demo: false, me: null,
  classes: [], classId: null, allPeople: [], allLessons: [],
  people: [], lessons: [], cards: [], questions: [], progress: {}, attempts: [], hw: [], diary: [], att: [], posts: [],
  board: {}, checkins: {},            // board[uid] = {total, week}; checkins[uid] = Set(days)
  tProg: [], tCards: {}, tTests: [],  // только для учителя
};
const INTERVALS = [0, 1, 3, 7, 14, 30];     // дни до следующего показа по «коробкам» 0..5
const LEARNED_BOX = 2;                      // слово «выучено», когда 2 раза подряд верно в разные дни
const NEW_PER_DAY = 8;
// Уровень турецкого: множитель баллов за учёбу (слова, тренировка, тесты). Должен совпадать с google/Code.gs
const LEVEL_INFO = {
  beginner: { ru: "Начинающий", mult: 2, rank: 0 },
  intermediate: { ru: "Средний", mult: 1.5, rank: 1 },
  advanced: { ru: "Продвинутый", mult: 1, rank: 2 },
};
const levelOf = (p) => LEVEL_INFO[p?.level] || LEVEL_INFO.intermediate;
function parseLevel(s) {
  const x = String(s || "").trim().toLowerCase();
  if (!x) return "intermediate";
  if (/^(н|b|нач)/.test(x)) return "beginner";
  if (/^(п|a|прод)/.test(x)) return "advanced";
  if (/^(с|i|m)/.test(x)) return "intermediate";
  return null;
}

async function q(p) { const { data, error } = await p; if (error) throw error; return data; }
const isTeacher = () => S.me?.role === "teacher";
const isObserver = () => S.me?.role === "observer";
const isStaff = () => isTeacher() || isObserver();
const classById = (id) => S.classes.find((c) => c.id === id);
const curClass = () => classById(S.classId);
const person = (uid) => S.people.find((p) => p.uid === uid);
const fullName = (p) => (p ? `${p.first_name} ${p.last_name}` : "—");
const lessonById = (id) => S.lessons.find((l) => l.id === id);
const cardById = (id) => S.cards.find((c) => c.id === id);
const lessonCards = (lid) => S.cards.filter((c) => c.lesson_id === lid && c.status === "approved");
const lessonQuestions = (lid) => S.questions.filter((x) => x.lesson_id === lid && x.status === "approved");

function errMsg(e) {
  const m = String(e?.message || e || "");
  if (/Invalid login/i.test(m)) return "Неверный код или пароль";
  if (/unauthorized/i.test(m)) return "Сессия истекла — войдите снова";
  if (/already registered/i.test(m)) return "Этот код уже зарегистрирован — войдите по коду и паролю";
  if (/invalid_code/.test(m)) return "Код не найден или уже занят";
  if (/row-level security|forbidden|permission/i.test(m)) return "Недостаточно прав для этого действия";
  if (/explanation/i.test(m) && /check|constraint|Объяснение/i.test(m)) return "Объяснение обязательно (минимум 3 символа)";
  if (/duplicate key/i.test(m)) return "Такая запись уже существует";
  if (/Failed to fetch|NetworkError|network/i.test(m)) return "Нет соединения с сервером";
  return m || "Что-то пошло не так";
}

function initClient() {
  const c = window.CONFIG || {};
  if (c.API_URL) { S.sb = createGasClient(c.API_URL); S.demo = false; return; }
  // сервер не подключён: клиент-заглушка, вход невозможен
  const err = { data: null, error: { message: "Сервер не подключён: впишите адрес в config.js" } };
  const chain = { select() { return this; }, eq() { return this; }, order() { return this; }, then: (res) => Promise.resolve(err).then(res) };
  S.sb = { from: () => chain, rpc: async () => err, auth: { signInWithPassword: async () => err, signUp: async () => err, signOut: async () => ({ error: null }), getSession: async () => ({ data: { session: null } }) } };
  S.demo = true;
}

const codeToEmail = (code) => `${String(code).trim().toLowerCase()}@tutors.lemalar.app`;

async function doLogin(code, password) {
  const { error } = await S.sb.auth.signInWithPassword({ email: codeToEmail(code), password });
  if (error) throw error;
  await afterAuth();
}
async function doRegister(code, password) {
  const info = await q(S.sb.rpc("check_invite", { p_code: code }));
  if (!info || !info.length) throw new Error("invalid_code");
  if (info[0].claimed) throw new Error("already registered");
  const { error } = await S.sb.auth.signUp({ email: codeToEmail(code), password });
  if (error) throw error;
  await q(S.sb.rpc("claim_invite", { p_code: code }));
  await afterAuth();
}
async function doLogout() { snapClear(); await S.sb.auth.signOut(); S.me = null; location.hash = "#/"; render(); }

// ---------- загрузка данных ----------
// Всё нужное для экрана просим одним пакетом (клиент склеивает одновременные запросы в один HTTP-запрос),
// а последнюю загрузку храним на телефоне: при следующем открытии экран показывается сразу, свежие данные подгружаются в фоне.
const SNAP_KEY = "lemalar_snap_v1";
function snapLoad(uid) { try { const x = JSON.parse(localStorage.getItem(SNAP_KEY) || "null"); return x && x.uid === uid && x.raw && x.raw.me ? x : null; } catch { return null; } }
function snapSave(raw) { if (S.preview || S.demo || !S.me) return; try { localStorage.setItem(SNAP_KEY, JSON.stringify({ uid: S.me.uid, at: Date.now(), raw })); } catch {} }
function snapClear() { try { localStorage.removeItem(SNAP_KEY); } catch {} }
window.addEventListener("lemalar-unauthorized", snapClear);
// Копия из текущего состояния — чтобы сохранённые данные включали ответы, сделанные после последней загрузки
function stateRaw() {
  const checks = []; Object.keys(S.checkins).forEach((u) => S.checkins[u].forEach((day) => checks.push({ user_id: u, day })));
  return { me: S.me, cid: S.classId, classes: S.classes, people: S.allPeople, lessons: S.allLessons, cards: S.cards, questions: S.questions,
    progress: Object.values(S.progress), board: Object.values(S.board), checks, attempts: S.attempts, hw: S.hw, diary: S.diary, att: S.att, posts: S.posts,
    stats: isStaff() ? [Object.values(S.tProg), Object.values(S.tCards), S.tTests] : null };
}
let snapTimer = null;
function snapSaveSoon() { if (!S.me || S.preview || S.demo || !S.loadedAt) return; clearTimeout(snapTimer); snapTimer = setTimeout(() => { try { snapSave(stateRaw()); } catch (e) { console.warn(e); } }, 1000); }
window.addEventListener("lemalar-write", snapSaveSoon);
window.addEventListener("pagehide", () => { if (snapTimer) { clearTimeout(snapTimer); try { snapSave(stateRaw()); } catch {} } });

let touchTimer = null;
function touchLater() {   // «был в сети» — отдельным запросом и позже, чтобы запись не задерживала загрузку
  clearTimeout(touchTimer); touchTimer = setTimeout(() => { if (S.me && !S.preview) S.sb.rpc("touch").then(() => {}); }, 2500);
}

async function afterAuth() {
  const { data } = await S.sb.auth.getSession();
  const uid = data.session?.user?.id;
  if (!uid) { S.me = null; return; }
  await loadAll({ uid });
  touchLater();
}
// Показ из сохранённой копии (без сети). Возвращает true, если копия есть и экран можно рисовать сразу.
function showFromSnapshot(uid) {
  const snap = snapLoad(uid); if (!snap) return false;
  try { applyAll(snap.raw); S.fromSnap = snap.at; S.loadedAt = 0; return true; } catch (e) { console.warn(e); snapClear(); return false; }
}

function pickClassId(classes) {
  let id = null; try { id = localStorage.getItem("lemalar_class"); } catch {}
  return classes.find((c) => c.id === id) ? id : (classes[0] || {}).id || null;
}
// opts.uid — загрузка при входе: свой профиль приходит в том же пакете
async function loadAll(opts = {}) {
  const raw = await fetchAll(opts);
  applyAll(raw);
  if (!opts.noSave) snapSave(raw);
  S.fromSnap = 0; S.loadedAt = Date.now();
  return raw;
}
async function fetchAll(opts = {}) {
  const sb = S.sb, uid = opts.uid || S.me.uid, prevMe = opts.uid ? null : S.me;
  // роль и класс знаем из прошлой загрузки (или из текущего профиля), чтобы не ждать отдельный запрос
  const guessMe = prevMe || snapLoad(uid)?.raw.me || null;
  const guessStaff = guessMe ? guessMe.role === "teacher" || guessMe.role === "observer" : false;
  const guessCid = guessMe ? (guessMe.role === "teacher" ? (S.classId || (() => { try { return localStorage.getItem("lemalar_class"); } catch { return null; } })()) : guessMe.class_id) : null;
  const meP = prevMe ? Promise.resolve(prevMe) : q(sb.from("profiles").select("*").eq("auth_id", uid).maybeSingle());
  const stats = () => Promise.all([q(sb.rpc("progress_summary")), q(sb.rpc("card_stats")), q(sb.rpc("test_summary"))]);
  const parts = Promise.all([
    q(sb.from("classes").select("*").order("name", { ascending: true })),
    q(sb.from("people").select("*")),
    q(sb.from("lessons").select("*").order("num", { ascending: true })),
    q(sb.from("cards").select("*").order("created_at", { ascending: true })),
    q(sb.from("questions").select("*").order("created_at", { ascending: true })),
    q(sb.from("progress").select("*").eq("user_id", uid)),
    q(sb.rpc("leaderboard", { p_class: guessCid })),
    q(sb.rpc("checkins", { p_days: 60, p_class: guessCid })),
    q(sb.from("attempts").select("*").eq("user_id", uid)),
    q(sb.from("homework_answers").select("*")),      // ученику сервер отдаёт только его ответы
    q(sb.from("diary").select("*").eq("user_id", uid).order("day", { ascending: false })),
    q(sb.from("attendance").select("*")),            // то же самое
    q(sb.from("posts").select("*").order("created_at", { ascending: true })),
  ]);
  const statsP = guessStaff ? stats() : null;
  const me = await meP;
  if (!me) { S.me = null; throw new Error("Аккаунт не привязан к списку группы. Обратитесь к учителю."); }
  const [classes, people, lessons, cards, questions, progress, board, checks, attempts, hw, diary, att, posts] = await parts;
  const staff = me.role === "teacher" || me.role === "observer";
  const cid = me.role === "teacher" ? (classes.find((c) => c.id === S.classId) ? S.classId : pickClassId(classes)) : me.class_id;
  const raw = { me, cid, classes, people, lessons, cards, questions, progress, board, checks, attempts, hw, diary, att, posts, stats: null };
  if (staff) raw.stats = await (statsP || stats());
  // ученику сервер сам считает рейтинг по его классу; учителю — переспрашиваем, если угадали класс неверно
  if (me.role === "teacher" && cid !== guessCid) [raw.board, raw.checks] = await Promise.all([q(sb.rpc("leaderboard", { p_class: cid })), q(sb.rpc("checkins", { p_days: 60, p_class: cid }))]);
  return raw;
}
function applyAll(raw) {
  const { me, cid, classes, people, lessons, cards, questions, progress, board, checks, attempts, hw, diary, att, posts } = raw;
  if (!S.preview) S.me = me;
  S.classes = classes; S.classId = cid;
  const staff = isStaff(), uid = S.me.uid;
  // всё, что показываем, относится к выбранному классу (у учителя это переключатель, у остальных — свой класс)
  const mine = (p) => p.role === "teacher" || (p.role !== "observer" && p.class_id === cid);
  const lessonsC = lessons.filter((l) => l.class_id === cid), lids = new Set(lessonsC.map((l) => l.id)), members = new Set(people.filter((p) => p.role === "student" && p.class_id === cid).map((p) => p.uid));
  S.allPeople = people; S.allLessons = lessons;
  S.people = people.filter(mine); S.lessons = lessonsC;
  S.cards = cards.filter((c) => lids.has(c.lesson_id)); S.questions = questions.filter((x) => lids.has(x.lesson_id));
  S.progress = byKey(progress, "card_id"); S.attempts = attempts;
  S.hw = staff ? hw.filter((h) => members.has(h.user_id)) : hw.filter((h) => h.user_id === uid); S.diary = diary;
  S.att = staff ? att.filter((a) => members.has(a.user_id)) : att.filter((a) => a.user_id === uid); S.posts = posts.filter((x) => lids.has(x.lesson_id));
  S.board = byKey(board, "user_id"); setCheckins(checks);
  if (staff && raw.stats) {
    const [pr, cs, ts] = raw.stats;
    S.tProg = byKey(pr.filter((r) => members.has(r.user_id)), "user_id"); S.tCards = byKey(cs, "card_id"); S.tTests = ts.filter((r) => members.has(r.user_id));
  }
}
function setCheckins(rows) {
  S.checkins = {};
  for (const r of rows) (S.checkins[r.user_id] ||= new Set()).add(r.day);
}
async function loadTeacherStats(members) {
  const [pr, cs, ts] = await Promise.all([q(S.sb.rpc("progress_summary")), q(S.sb.rpc("card_stats")), q(S.sb.rpc("test_summary"))]);
  S.tProg = byKey(pr.filter((r) => !members || members.has(r.user_id)), "user_id"); S.tCards = byKey(cs, "card_id"); S.tTests = ts.filter((r) => !members || members.has(r.user_id));
}
async function refreshBoard() {
  const [board, checks] = await Promise.all([q(S.sb.rpc("leaderboard", { p_class: S.classId })), q(S.sb.rpc("checkins", { p_days: 60, p_class: S.classId }))]);
  S.board = byKey(board, "user_id"); setCheckins(checks);
  if (typeof resetHist === "function") resetHist();
}

// ---------- серии ----------
function streakOf(uid) {
  const days = S.checkins[uid]; if (!days || !days.size) return 0;
  let d = todayKZ(); if (!days.has(d)) d = addDays(d, -1);
  let n = 0; while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}
const checkedToday = (uid) => !!S.checkins[uid]?.has(todayKZ());
const myBoard = () => S.board[S.me.uid] || { total: 0, week: 0 };

// ---------- баллы ----------
async function award(reason, ref, delta) {
  if (delta <= 0) return 0;
  const gained = await q(S.sb.rpc("award", { p_reason: reason, p_ref: ref, p_delta: delta }));
  if (gained > 0) {
    const b = (S.board[S.me.uid] ||= { user_id: S.me.uid, total: 0, week: 0 });
    b.total += gained; b.week += gained;
    updateChip();
  }
  return gained || 0;
}
function updateChip() { const el = document.getElementById("pts-chip"); if (el) el.textContent = `${myBoard().total} ★`; }

// ---------- интервальное повторение ----------
async function grade(card, correct, opts = {}) {
  const today = todayKZ();
  const old = S.progress[card.id];
  const p = old ? { ...old } : { user_id: S.me.uid, card_id: card.id, box: 0, due: today, right_count: 0, wrong_count: 0, learned: false };
  if (correct) { p.box = Math.min(opts.self ? LEARNED_BOX - 1 : 5, p.box + 1); p.right_count++; }   // самооценка не может сделать слово «выученным»
  else { p.box = 0; p.wrong_count++; }
  p.due = correct ? addDays(today, INTERVALS[p.box]) : today;
  const becameLearned = !p.learned && p.box >= LEARNED_BOX;
  if (becameLearned) p.learned = true;
  p.updated_at = new Date().toISOString();
  S.progress[card.id] = p;
  await q(S.sb.from("progress").upsert(p));
  let gained = 0;
  if (becameLearned) { try { gained = await award("learn_card", card.id, 5); } catch (e) { console.warn(e); } }
  return { becameLearned, gained };
}

function dueCards(lessonIds) {
  const today = todayKZ();
  const pool = S.cards.filter((c) => c.status === "approved" && (!lessonIds || lessonIds.includes(c.lesson_id)) && lessonById(c.lesson_id)?.published);
  const due = pool.filter((c) => S.progress[c.id] && S.progress[c.id].due <= today);
  const fresh = pool.filter((c) => !S.progress[c.id]);
  return { due, fresh, pool };
}
function lessonStats(lid) {
  const cs = lessonCards(lid);
  const learned = cs.filter((c) => S.progress[c.id]?.learned).length;
  return { total: cs.length, learned, pct: cs.length ? Math.round((learned / cs.length) * 100) : 0 };
}
const myAttempts = (lid) => S.attempts.filter((a) => a.lesson_id === lid);
const bestAttempt = (lid) => myAttempts(lid).reduce((b, a) => (!b || a.score > b.score ? a : b), null);

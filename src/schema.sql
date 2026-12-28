-- ============================================================
-- Flashki — SQLite Schema (FINAL v2.0)
-- كل الحقول الجديدة مدمجة: cards.lang, cards.cefr, cards.example*,
-- ai_generations.prompt_used, user_profile في settings
-- الملف يُنفَّذ عند الإقلاع في البيئتين:
--   Tauri  : tauri-plugin-sql → flashki.db (WAL)
--   Browser: sql.js WASM (نفس الاستعلامات حرفياً)
-- ============================================================

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- ---------- سجل التوليدات (قبل cards بسبب المفتاح الأجنبي) ----------
CREATE TABLE IF NOT EXISTS ai_generations (
  id             TEXT PRIMARY KEY,
  deck_id        TEXT,
  source_type    TEXT NOT NULL DEFAULT 'text' CHECK (source_type IN ('text','image')),
  source_preview TEXT DEFAULT '',
  cards_count    INTEGER NOT NULL DEFAULT 0 CHECK (cards_count >= 0),
  prompt_used    TEXT DEFAULT '',
  created_at     INTEGER NOT NULL
);

-- ---------- الأقسام ----------
CREATE TABLE IF NOT EXISTS decks (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT DEFAULT '',
  icon        TEXT DEFAULT '📚',
  color       TEXT DEFAULT '#8b5cf6',
  parent_id   TEXT,                                     -- (+31) التسلسل الهرمي: الملف المستورد الأم → أقسامه (NULL = قسم جذري)
  position    INTEGER DEFAULT 0 CHECK (position >= 0),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);

-- ---------- البطاقات ----------
CREATE TABLE IF NOT EXISTS cards (
  id                  TEXT PRIMARY KEY,
  deck_id             TEXT NOT NULL REFERENCES decks(id),
  front               TEXT NOT NULL,
  back                TEXT NOT NULL,
  hint                TEXT DEFAULT '',
  tags                TEXT DEFAULT '[]',
  audio_front         TEXT,
  audio_back          TEXT,
  image_path          TEXT,
  generated_from      TEXT REFERENCES ai_generations(id) ON DELETE SET NULL,
  lang                TEXT,                                     -- لغة البطاقة (اختياري — NULL = كشف تلقائي)
  cefr                TEXT CHECK (cefr IS NULL OR cefr IN ('A1','A2','B1','B2','C1','C2')),
  example             TEXT DEFAULT '',                          -- جملة مثال بلغة الهدف
  example_translation TEXT DEFAULT '',                          -- ترجمة المثال للغة الأم
  ease_factor         REAL NOT NULL DEFAULT 2.5 CHECK (ease_factor BETWEEN 1.3 AND 3.2),  -- الحد الأعلى مطابق لسقف srs.js (كان 3.0 فيرفض حفظ ease>3.0)
  interval_days       INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0),
  repetitions         INTEGER NOT NULL DEFAULT 0 CHECK (repetitions >= 0),
  lapses              INTEGER NOT NULL DEFAULT 0 CHECK (lapses >= 0),
  status              TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','learning','review','suspended')),
  due_date            INTEGER NOT NULL,
  suspended_until     INTEGER,
  last_review_at      INTEGER,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,
  deleted_at          INTEGER
);

-- ---------- المراجعات ----------
CREATE TABLE IF NOT EXISTS reviews (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id              TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  deck_id              TEXT NOT NULL,
  rating               INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 4),   -- 1=again 2=hard 3=good 4=easy
  reviewed_at          INTEGER NOT NULL,
  reviewed_local_date  TEXT NOT NULL,
  duration_ms          INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  rating_uid           TEXT,                                              -- معرّف فريد لكل حدث تقييم (المهمة 01): يمنع تكرار الحدث عند إعادة الإرسال أو النقر المزدوج
  session_id           TEXT
);

-- ---------- الجلسات ----------
CREATE TABLE IF NOT EXISTS sessions (
  id             TEXT PRIMARY KEY,
  deck_id        TEXT,
  mode           TEXT NOT NULL DEFAULT 'normal' CHECK (mode IN ('normal','cram')),
  started_at     INTEGER NOT NULL,
  ended_at       INTEGER,
  reviewed_count INTEGER NOT NULL DEFAULT 0 CHECK (reviewed_count >= 0),
  correct_count  INTEGER NOT NULL DEFAULT 0 CHECK (correct_count <= reviewed_count)
);

-- ---------- الإعدادات (key/value — تشمل user_profile JSON وtts_voice_*) ----------
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ---------- كاش الصوت المولد مسبقاً (Edge TTS مجاني — يُعاد توليده إن حُذف) ----------
-- cache_key = بصمة (voice|rate|text) — يُشغَّل الصوت فوراً من هنا بدل انتظار السيرفر
CREATE TABLE IF NOT EXISTS audio_cache (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  cache_key   TEXT NOT NULL UNIQUE,
  kind        TEXT NOT NULL DEFAULT 'card' CHECK (kind IN ('card','story','word','speak')),
  ref_id      TEXT,
  voice       TEXT,
  rate        TEXT,
  source_text TEXT,
  audio_b64   TEXT NOT NULL,
  bytes       INTEGER DEFAULT 0,
  created_at  INTEGER NOT NULL
);

-- ---------- المكتبة الدائمة للقصص (المهمة 19) ----------
-- ترحيل أحادي الاتجاه من localStorage (flashki_recent_stories / flashki_last_story):
-- معرّفات ثابتة، موضع القراءة والجملة الصوتية والتعليقات والترجمات في meta JSON.
-- الأصل لا يُحذف إلا بعد تحقق النقل، وإعادة التشغيل لا تضاعف (مطابقة بالمعرّف).
CREATE TABLE IF NOT EXISTS stories (
  id          TEXT PRIMARY KEY,
  title       TEXT,
  content     TEXT NOT NULL,
  fmt         TEXT NOT NULL DEFAULT 'md' CHECK (fmt IN ('md','txt')),
  created_at  INTEGER,
  updated_at  INTEGER,
  meta        TEXT,
  source      TEXT DEFAULT 'recent'
);

-- ---------- البيانات الوصفية (schema_version إلخ) ----------
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- ---------- الفهارس (جزئية — تستبعد المحذوف ناعماً) ----------
CREATE INDEX IF NOT EXISTS idx_cards_due      ON cards(due_date, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_cards_deck     ON cards(deck_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_cards_cefr     ON cards(cefr) WHERE deleted_at IS NULL AND cefr IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cards_generated ON cards(generated_from) WHERE generated_from IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_stories_updated ON stories(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_reviews_card   ON reviews(card_id);
CREATE INDEX IF NOT EXISTS idx_reviews_date   ON reviews(reviewed_local_date, deck_id);
CREATE INDEX IF NOT EXISTS idx_reviews_deck   ON reviews(deck_id, reviewed_at);
-- idx_reviews_uid لا يُنشأ هنا عمداً: عمود rating_uid غير موجود في القواعد القديمة
-- وينهار CREATE INDEX عليها قبل الترحيل. يضمنه كود الترحيل في db.js/rating_tx.rs.
CREATE INDEX IF NOT EXISTS idx_decks_deleted  ON decks(deleted_at) WHERE deleted_at IS NOT NULL;
-- idx_decks_parent لا يُنشأ هنا عمداً (نفس قاعدة idx_reviews_uid أعلاه): عمود parent_id
-- غير موجود في القواعد القديمة وينهار CREATE INDEX عليها بـ no such column قبل الترحيل.
-- يضمنه كود الترحيل migrateDecksParent في db.js.

-- استعلام الإحصائيات الرسمي (مرجعي):
-- SELECT reviewed_local_date AS d, COUNT(*) AS total,
--        SUM(CASE WHEN rating >= 2 THEN 1 ELSE 0 END) AS correct
-- FROM reviews GROUP BY d ORDER BY d DESC LIMIT 30;

-- ============================================================
-- المهمة 04 — فصل المفردة عن بطاقات المهارات (Schema v3)
-- المعنى سجل واحد مستقل، والسؤال مهارة مستقلة بحالة تكرار متباعدة خاصة به.
-- جدول cards يبقى كمرآة/ارتكاز تاريخي: صف لكل سؤال بنفس المعرف — يحفظ FK
-- سجل المراجعات (reviews.card_id) ومسار استيراد النسخ القديمة (v1/v2) والرجوع.
-- الاتجاهات لغة-محايدة في النواة: t2n = من لغة الهدف إلى الأم، n2t = العكس،
-- واللغتان الفعليتان محفوظتان في prompt_lang/answer_lang ومعنى.language.
-- معرفات Anki منفصلة صراحة عن معرفات Flashki (anki_* مقابل id).
-- ============================================================

-- ---------- سجل المعنى (المفردة/العبارة — بلا دمج بتطابق النص) ----------
CREATE TABLE IF NOT EXISTS meanings (
  id             TEXT PRIMARY KEY,
  deck_id        TEXT NOT NULL REFERENCES decks(id),
  language       TEXT NOT NULL DEFAULT 'en',   -- لغة المحتوى (سجل لغة كل حقل)
  lemma          TEXT NOT NULL,                -- الصيغة المعجمية (der Bäcker / sich freuen auf)
  original_form  TEXT DEFAULT '',              -- الصيغة الأصلية كما أدخلها المستخدم
  pos            TEXT DEFAULT '',              -- نوع الوحدة المعجمية (اختياري: noun/verb/adj/chunk)
  translation    TEXT DEFAULT '',              -- المعنى بلغة الشرح (العربية في النسخة الألمانية)
  notes          TEXT DEFAULT '',
  tags           TEXT DEFAULT '[]',
  cefr           TEXT CHECK (cefr IS NULL OR cefr IN ('A1','A2','B1','B2','C1','C2')),
  examples       TEXT DEFAULT '[]',            -- [{id,lang,text,translation,source}]
  source         TEXT DEFAULT '',              -- مصدر المعنى (manual/ai/apkg/legacy-card/…)
  generated_from TEXT,                         -- مرجع توليد ai_generations (حفظ رابط المصدر عند الترحيل)
  media          TEXT DEFAULT '{}',            -- {audioTerm,audioNative,image}
  anki_note_id   TEXT,                         -- معرف المصدر في Anki — منفصل عن معرف Flashki
  anki_guid      TEXT,                         -- guid الخاص بـ Anki لتتبع الملاحظة عبر النقل
  anki_model     TEXT,                         -- نموذج Anki الأصلي
  anki_fields    TEXT DEFAULT '[]',            -- حقول الملاحظة الأصلية كاملة للنقل بلا فقد
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  deleted_at     INTEGER
);

-- ---------- سؤال المهارة (فهم/كتابة/إنتاج/استماع — حالة مستقلة لكل سؤال) ----------
CREATE TABLE IF NOT EXISTS questions (
  id                TEXT PRIMARY KEY,          -- معرف Flashki (يرث معرف البطاقة القديمة عند الترحيل حفظاً للسجل)
  meaning_id        TEXT NOT NULL REFERENCES meanings(id) ON DELETE CASCADE,
  deck_id           TEXT NOT NULL REFERENCES decks(id),
  skill             TEXT NOT NULL DEFAULT 'comprehension'
                    CHECK (skill IN ('comprehension','writing','production','listening')),
  direction         TEXT NOT NULL DEFAULT 't2n' CHECK (direction IN ('t2n','n2t')),
  prompt_lang       TEXT NOT NULL DEFAULT 'en', -- لغة موجّه السؤال
  answer_lang       TEXT NOT NULL DEFAULT 'ar', -- لغة الإجابة المتوقعة
  ambiguous         INTEGER NOT NULL DEFAULT 0, -- الاتجاه الملتبس (die Bank) — يُعلَّم لا يُستنتج
  hint              TEXT DEFAULT '',
  hold_until        INTEGER,                    -- تأخير إدخال السؤال الجديد (منع كشف الإجابة اليوم)
  anki_card_id      TEXT,                       -- معرف بطاقة Anki المصدر — منفصل عن معرف Flashki
  anki_deck_name    TEXT,                       -- رزمة Anki الأصلية للبطاقة
  ease_factor       REAL NOT NULL DEFAULT 2.5 CHECK (ease_factor BETWEEN 1.3 AND 3.2),
  interval_days     INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0),
  repetitions       INTEGER NOT NULL DEFAULT 0 CHECK (repetitions >= 0),
  lapses            INTEGER NOT NULL DEFAULT 0 CHECK (lapses >= 0),
  status            TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','learning','review','suspended')),
  due_date          INTEGER NOT NULL,
  suspended_until   INTEGER,
  last_review_at    INTEGER,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  deleted_at        INTEGER
);

-- ---------- فهارس المهمة 04 ----------
CREATE INDEX IF NOT EXISTS idx_q_due     ON questions(due_date, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_q_meaning ON questions(meaning_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_q_deck    ON questions(deck_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_m_deck    ON meanings(deck_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_m_lang    ON meanings(language) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_m_anki_note ON meanings(anki_note_id) WHERE anki_note_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_q_anki_card ON questions(anki_card_id) WHERE anki_card_id IS NOT NULL;

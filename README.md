# Flashki

تطبيق لتعلّم اللغات يجمع قراءة القصص والبطاقات والمراجعة المتباعدة. يدعم استيراد حزم Anki والاحتفاظ بالمكتبة محليًا. تتطلب وظائف الترجمة والتوليد عبر Gemini اتصالًا وإعداد الخدمة.

[صفحة التطبيق](https://7amzalam.github.io/flashki/) · [الإصدارات](https://github.com/7amzalam/flashki/releases/latest)

## تشغيل نسخة سطح المكتب

تحتاج إلى Node.js وnpm وRust ومتطلبات Tauri 2 على نظامك. استخدم Node.js 22 أو أحدث. على Debian تتطلب الواجهة حزم التطوير الخاصة بـ GTK 3 وWebKitGTK 4.1.

```bash
npm ci
npm run tauri dev
```

يشارك تشغيل التطوير معرّف التطبيق المثبّت. عند اختبار الترحيل على Linux، ابدأ بملف مستخدم منفصل كما يلي بعد تثبيت الاعتماديات.

```bash
profile="$(mktemp -d)" || exit 1
XDG_DATA_HOME="$profile/data" XDG_CONFIG_HOME="$profile/config" XDG_CACHE_HOME="$profile/cache" npm run tauri dev
```

## التحقق

```bash
node scripts/release.mjs
node tests/release18.mjs
node tests/story_queue.cjs
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo test --locked --manifest-path src-tauri/rating_tx_tests/Cargo.toml
```

توجد الواجهة في `src/` وشيفرة سطح المكتب في `src-tauri/` وتجهيز Android في `android/`. ملف `index.html` في الجذر هو صفحة التنزيل. احفظ مفاتيح التوقيع وملفات المكتبة الشخصية خارج المستودع.

/* هيئة اختبار مستقلة لـ rating_tx وbackup_tx — تحمل نفس الملفات المستخدمة في التطبيق فعلياً
   عبر #[path] كي تُختبر الكود الإنتاجي نفسه لا نسخة منه.
   التشغيل:  cd src-tauri/rating_tx_tests && cargo test -- --nocapture
   يتطلب cargo/rustc (تُبنى SQLite من المصدر عبر rusqlite bundled في أول تشغيل). */
#[path = "../src/rating_tx.rs"]
pub mod rating_tx;

#[path = "../src/backup_tx.rs"]
pub mod backup_tx;

#[path = "../src/legacy.rs"]
pub mod legacy;

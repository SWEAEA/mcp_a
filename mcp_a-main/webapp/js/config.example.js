// คัดลอกไฟล์นี้เป็น js/config.js แล้วใส่ค่าจริง (config.js ถูก .gitignore ไว้ ห้าม commit)
// ใช้เฉพาะ "anon / publishable key" เท่านั้น ห้ามใส่ service_role key หรือ API key ของ LLM ในเว็บ
window.APP_CONFIG = {
  SUPABASE_URL: 'https://YOUR-PROJECT-REF.supabase.co',
  SUPABASE_ANON_KEY: 'YOUR-ANON-OR-PUBLISHABLE-KEY'
};

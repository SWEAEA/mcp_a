// สร้าง js/config.js จาก environment variables ตอน build บน Vercel
// ตั้งค่าใน Vercel: Project Settings > Environment Variables
//   SUPABASE_URL, SUPABASE_ANON_KEY  (ใช้ anon/publishable key เท่านั้น)
const fs = require('fs');
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_ANON_KEY;
if (!url || !key) {
  console.error('ขาด SUPABASE_URL หรือ SUPABASE_ANON_KEY ใน environment variables');
  process.exit(1);
}
fs.writeFileSync(
  'js/config.js',
  `window.APP_CONFIG = ${JSON.stringify({ SUPABASE_URL: url, SUPABASE_ANON_KEY: key }, null, 2)};\n`
);
console.log('สร้าง js/config.js แล้ว');

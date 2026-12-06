// สร้าง js/config.js จาก environment variables ตอน build บน Vercel
// ตั้งค่าใน Vercel: Project Settings > Environment Variables
//   SUPABASE_URL, SUPABASE_ANON_KEY  (ใช้ anon/publishable key เท่านั้น)
// ถ้าไม่ได้ตั้ง env แต่มี js/config.js อยู่ในโปรเจกต์ จะใช้ไฟล์นั้นแทน (ไม่ทำให้ build ล้ม)
const fs = require('fs');
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_ANON_KEY;

if (url && key) {
  fs.writeFileSync(
    'js/config.js',
    `window.APP_CONFIG = ${JSON.stringify({ SUPABASE_URL: url, SUPABASE_ANON_KEY: key }, null, 2)};\n`
  );
  console.log('สร้าง js/config.js จาก environment variables แล้ว');
} else if (fs.existsSync('js/config.js') && /SUPABASE_URL:\s*'https:\/\/(?!YOUR-)/.test(fs.readFileSync('js/config.js', 'utf8'))) {
  console.log('ไม่พบ env vars -> ใช้ js/config.js ที่มีอยู่ในโปรเจกต์');
} else {
  console.error('ขาด SUPABASE_URL / SUPABASE_ANON_KEY (ตั้งใน Vercel > Settings > Environment Variables) หรือใส่ค่าจริงใน js/config.js');
  process.exit(1);
}

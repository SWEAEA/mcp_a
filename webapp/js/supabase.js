import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.0/+esm';

const cfg = window.APP_CONFIG || {};
// ใช้เฉพาะ URL หลักของโปรเจกต์ (ตัด /rest/v1/ หรือ / ท้ายสุดที่อาจเผลอคัดลอกมา)
const baseUrl = (cfg.SUPABASE_URL || '').replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
export const configMissing = !baseUrl || !cfg.SUPABASE_ANON_KEY;
export const sb = configMissing ? null : createClient(baseUrl, cfg.SUPABASE_ANON_KEY);

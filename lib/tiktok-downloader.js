import fs from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function extractTikTokUrl(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return null;
  const match = rawInput.match(/https?:\/\/(?:[\w-]+\.)?tiktok\.com\/[^\s"'<>]+/i);
  if (!match) return null;
  return match[0].replace(/[),.;!?]+$/, '');
}

function toAbsUrl(u) {
  if (!u || typeof u !== 'string') return '';
  if (u.startsWith('http://') || u.startsWith('https://')) return u;
  if (u.startsWith('//')) return `https:${u}`;
  if (u.startsWith('/')) return `https://www.tikwm.com${u}`;
  return `https://www.tikwm.com/${u}`;
}

export async function resolveTikTokMedia(rawInput, { fetchImpl = fetch } = {}) {
  const cleanUrl = extractTikTokUrl(rawInput);
  if (!cleanUrl) {
    throw new Error('Link TikTok không hợp lệ. Vui lòng dán link dạng tiktok.com hoặc vt.tiktok.com.');
  }

  const body = new URLSearchParams({ url: cleanUrl, hd: '1' }).toString();
  const res = await fetchImpl('https://www.tikwm.com/api/', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'User-Agent': BROWSER_UA,
      Accept: 'application/json',
    },
    body,
    signal: AbortSignal.timeout(20000),
  });

  if (!res.ok) {
    throw new Error(`Không kết nối được dịch vụ phân tích TikTok (HTTP ${res.status}).`);
  }

  const json = await res.json();
  if (!json || json.code !== 0 || !json.data) {
    const msg = json?.msg || 'Không lấy được video từ link TikTok này (có thể video riêng tư hoặc đã bị xóa).';
    throw new Error(msg);
  }

  const d = json.data;
  const videoUrl = toAbsUrl(d.hdplay || d.play || '');
  const videoSdUrl = toAbsUrl(d.play || '');
  const musicUrl = toAbsUrl(d.music || '');
  const isPhotoPost = Array.isArray(d.images) && d.images.length > 0 && !d.hdplay && !d.play;

  if (!videoUrl && !musicUrl) {
    throw new Error('Không tìm thấy luồng video hoặc âm thanh từ bài đăng TikTok này.');
  }

  return {
    id: String(d.id || ''),
    title: String(d.title || 'TikTok Video').trim() || 'TikTok Video',
    author: String(d.author?.nickname || d.author?.unique_id || 'TikTok').trim(),
    authorId: String(d.author?.unique_id || '').trim(),
    cover: toAbsUrl(d.cover || d.origin_cover || ''),
    duration: Number(d.duration || 0),
    videoUrl,
    videoSdUrl,
    musicUrl,
    isPhotoPost,
    sourceUrl: cleanUrl,
  };
}

export async function downloadMediaToFile(url, destPath, { fetchImpl = fetch } = {}) {
  if (!url) throw new Error('Thiếu URL tải xuống.');
  const res = await fetchImpl(url, {
    method: 'GET',
    headers: {
      'User-Agent': BROWSER_UA,
      Referer: 'https://www.tikwm.com/',
    },
    signal: AbortSignal.timeout(60000),
  });

  if (!res.ok || !res.body) {
    throw new Error(`Tải tệp từ TikTok thất bại (HTTP ${res.status}).`);
  }

  try {
    const nodeStream =
      typeof res.body.getReader === 'function' ? Readable.fromWeb(res.body) : res.body;
    await pipeline(nodeStream, fs.createWriteStream(destPath));
    const stat = fs.statSync(destPath);
    if (!stat.size) {
      throw new Error('Tệp tải về bị rỗng.');
    }
    return { size: stat.size };
  } catch (err) {
    try {
      if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
    } catch {
      // ignore
    }
    throw err;
  }
}

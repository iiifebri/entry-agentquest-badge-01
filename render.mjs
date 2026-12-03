// render.mjs — Tahap A: tangkap screenshot profil AgentQuest nyata, komposisi ke PNG final.
// DITULIS builder, DIJALANKAN parent (butuh network + browser; main.ts TIDAK memanggil file ini).
// Satu perintah, tanpa interaksi:
//   node render.mjs
// Dijalankan dari root repo entry-agentquest-badge-01. Prasyarat: Playwright +
// Chromium terinstal (mis. `npx playwright install chromium`).
//
// Sumber kebenaran: DESIGN.md §3 (URL + penantian + crop) dan §4 (layout + ukuran).
//   Profil : https://zainumq.github.io/agentquest/profile.html?wallet=0x65Ee615B3baFC7D6f705534E88C5FB31a63cB0A1
//   Wallet : 0x65Ee615B3baFC7D6f705534E88C5FB31a63cB0A1 (42 karakter, DESIGN §2.2 C1)
//   Badge  : quest 0 "Agent ID Holder", tokenId 1428 (C7)
//   Streak : 1, totalCheckins 1, "Checked in today" = Yes (C9)
//   WAKTU KRITIS: jalankan SEBELUM 07:00 WIB 4 Des 2026 (00:00 UTC). Lewat itu
//   "Checked in today" berubah "Yes" -> "Not yet" dan line C jadi kontradiktif
//   dengan gambar (DESIGN §1.2 butir 6, P6-6). Bila sudah lewat, STOP, jangan render.
//
// JANGAN PERNAH pakai ?demo=1 (data contoh, bukan Ham) dan JANGAN connect wallet:
// halaman ini read-only, alamat disuplai lewat parameter URL ?wallet= (DESIGN §3.2, D1).
// Script ini MENOLAK screenshot bila satu pun nilai live != konstanta §2.2.

import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(__dirname, 'assets');
const PAGE_HTML = path.join(__dirname, 'page.html');

// ---- Konstanta mengikat (DESIGN §2.2; jangan diubah tanpa derivasi tertulis) ----
const WALLET = '0x65Ee615B3baFC7D6f705534E88C5FB31a63cB0A1'; // C1, 42 karakter
const PROFILE_URL =
  `https://zainumq.github.io/agentquest/profile.html?wallet=${WALLET}`;
const EXPECTED = {
  heroStreak: '1',
  heroBadges: '1',
  streakOut: '1 day',
  totalOut: '1',
  todayOut: 'Yes',
  badgeTid: '#1428',
  badgeName: 'Agent ID Holder',
  walletShort: '0x65Ee\u2026B0A1', // bentuk pendek situs: slice(0,6) + … + slice(-4)
  handle: 'creack.ai',
};
const FALLBACK_BG = '#0B0F19'; // DESIGN §4.1: hanya bila sample piksel/latar gagal dibaca
const MAX_BYTES = 1048576; // gate kit: 1 MiB
const TARGET_BYTES = 300000; // target desain C19 (bukan gate)

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

// Baca dimensi PNG dari header IHDR (byte 16-23, big-endian). Tanpa dependensi.
function pngSize(buf) {
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') {
    throw new Error('bukan file PNG yang utuh');
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

// Optimasi PNG (§4.5): pngquant bila tersedia, bila tidak pakai file apa adanya.
// Keterbacaan mengalahkan tie-break: optimasi yang membuat teks blur DITOLAK
// (QC membaca ulang semua teks sesudah optimasi; script hanya melaporkan byte).
async function optimisePng(file) {
  const probe = await run('pngquant', ['--version']);
  if (!probe.ok) {
    console.log('OPTIMASI: pngquant tidak ditemukan — pakai PNG apa adanya.');
    return false;
  }
  const tmp = `${file}.quant.png`;
  const res = await run('pngquant', [
    '--quality=80-95', '--force', '--output', tmp, file,
  ]);
  if (!res.ok) {
    console.log(`OPTIMASI: pngquant gagal (${res.stderr.trim()}) — pakai PNG apa adanya.`);
    return false;
  }
  const before = (await fs.stat(file)).size;
  const after = (await fs.stat(tmp)).size;
  if (after < before) {
    await fs.rename(tmp, file);
    console.log(`OPTIMASI: pngquant ${before} -> ${after} byte.`);
    return true;
  }
  await fs.unlink(tmp);
  console.log(`OPTIMASI: pngquant tidak mengecilkan (${after} >= ${before}) — pakai aslinya.`);
  return false;
}

async function main() {
  await fs.mkdir(ASSETS, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    // TLS: egress proxy VM melakukan TLS interception dengan CA Hatch yang tidak
    // dipercaya Chromium headless — ignoreHTTPSErrors hanya untuk tool build-time
    // ini; program yang dinilai (main.ts) tidak memakai network sama sekali.
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await ctx.newPage({
      viewport: { width: 1280, height: 1000 },
      deviceScaleFactor: 2, // DPR 2: crop tajam saat di-scale ke canvas 1024 (§3.3)
    });

    console.log(`BUKA: ${PROFILE_URL}`);
    await page.goto(PROFILE_URL, { waitUntil: 'networkidle', timeout: 60000 });

    // Tunggu 1 (§3.3): ethers CDN termuat. Tanpa ethers, tidak ada baca on-chain.
    const statusText = await page.evaluate(() => {
      const el = document.querySelector('#status');
      return el ? el.textContent || '' : '';
    });
    if (statusText.includes('Could not load the ethers.js library')) {
      throw new Error(
        'GAGAL: pustaka ethers gagal dimuat dari CDN ("Could not load the ethers.js library"). '
        + 'Ulangi sekali (P6-2); bila 3x gagal, STOP dan lapor parent.',
      );
    }

    // Tunggu 2 (§3.3): SEMUA nilai live harus sama persis dengan konstanta §2.2.
    // Satu pun beda -> STOP, jangan screenshot (P6-5).
    await page.waitForFunction((exp) => {
      const t = (s) => document.querySelector(s)?.textContent?.trim() ?? '';
      const card = document.querySelector('#badgeGrid .badge-card');
      const tid = card?.querySelector('.tid')?.textContent?.trim() ?? '';
      const qname = card?.querySelector('.qname')?.textContent?.trim() ?? '';
      const names = (t('#displayNameOut') + ' ' + t('#handleOut'));
      return (
        t('#heroStreak') === exp.heroStreak &&
        t('#heroBadges') === exp.heroBadges &&
        t('#streakOut') === exp.streakOut &&
        t('#totalOut') === exp.totalOut &&
        t('#todayOut') === exp.todayOut &&
        tid === exp.badgeTid &&
        qname === exp.badgeName &&
        t('#walletShort') === exp.walletShort &&
        names.includes(exp.handle)
      );
    }, EXPECTED, { timeout: 60000 });
    console.log('VERIFIKASI LIVE: heroStreak 1, heroBadges 1, streak "1 day", total 1, '
      + 'today "Yes", kartu #1428 "Agent ID Holder", walletShort 0x65Ee…B0A1, handle creack.ai — SEMUA COCOK.');

    // Tunggu 3 (§3.3): artwork badge (async dari tokenURI), maks 10 detik.
    // Bila tidak muncul, LANJUT tanpa artwork (kartu teks sudah lengkap) — P6-3.
    const art = await page
      .waitForSelector('#badgeGrid .badge-card img', { timeout: 10000 })
      .catch(() => null);
    console.log(art
      ? 'ARTWORK: gambar badge termuat.'
      : 'ARTWORK: tidak termuat dalam 10 detik — lanjut tanpa artwork (P6-3, kartu teks #1428 sudah lengkap).');

    // Warna latar situs, disample live (§4.1) — dipakai sebagai latar canvas
    // komposisi supaya crop menyatu; fallback #0B0F19 bila tidak terbaca.
    const siteBg = await page.evaluate(() => {
      const bg = getComputedStyle(document.body).backgroundColor || '';
      return bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent' ? bg : '';
    });
    console.log(`LATAR: ${siteBg || `${FALLBACK_BG} (fallback, sample gagal dibaca)`}`);

    // Full-page screenshot: satu load, satu kebenaran, satu waktu UTC (§3.3).
    const fullPath = path.join(ASSETS, 'profile-full.png');
    await page.screenshot({ path: fullPath, fullPage: true });
    console.log(`ARSIP: ${fullPath}`);

    // K1 — Hero: gabungan (union) kotak handle + pill Verified + hero stats +
    // baris Wallet. Dipakai boundingBox elemen, bukan koordinat tebakan (§3.4).
    const heroBox = await page.evaluate(() => {
      const sels = ['#displayNameOut', '#handleOut', '#walletShort', '#heroScore', '#heroBadges', '#heroStreak'];
      const boxes = sels
        .map((s) => document.querySelector(s)?.getBoundingClientRect())
        .filter(Boolean);
      if (boxes.length === 0) return null;
      const top = Math.min(...boxes.map((b) => b.top + window.scrollY));
      const bottom = Math.max(...boxes.map((b) => b.bottom + window.scrollY));
      const left = Math.min(...boxes.map((b) => b.left + window.scrollX));
      const right = Math.max(...boxes.map((b) => b.right + window.scrollX));
      return { x: left, y: top, width: right - left, height: bottom - top };
    });
    if (!heroBox) throw new Error('GAGAL: elemen hero tidak ditemukan (P6-4).');
    const pad = 16;
    const heroClip = {
      x: Math.max(0, heroBox.x - pad),
      y: Math.max(0, heroBox.y - pad),
      width: heroBox.width + pad * 2,
      height: heroBox.height + pad * 2,
    };
    const heroPath = path.join(ASSETS, 'crop-hero.png');
    await page.screenshot({ path: heroPath, clip: heroClip, fullPage: true });
    console.log(`CROP K1 hero: ${heroPath}`);

    // K2 — Badge: satu kartu badge (#1428 "Agent ID Holder") lewat elemen (§3.4).
    const badgePath = path.join(ASSETS, 'crop-badge.png');
    await page.locator('#badgeGrid .badge-card').first().screenshot({ path: badgePath });
    console.log(`CROP K2 badge: ${badgePath}`);

    // K3 — Streak: 3 baris pertama #questsBox saja (Current streak / Total
    // check-ins / Checked in today). Baris Sparks/Genesis dan ke bawah DIBUANG (§3.4).
    // BUG LAMA: locator.boundingBox() itu VIEWPORT-relative, tapi clip screenshot
    // fullPage: true itu DOCUMENT-relative — setelah K2 meng-scroll halaman, clip
    // jatuh di wilayah hero. Pakai pola K1: getBoundingClientRect + window.scrollY.
    const k3 = await page.evaluate(() => {
      const rect = (s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { x: b.left + window.scrollX, y: b.top + window.scrollY, width: b.width, height: b.height };
      };
      return { box: rect('#questsBox'), top: rect('#streakOut'), today: rect('#todayOut') };
    });
    const questsBox = k3.box;
    const streakTop = k3.top;
    const todayBox = k3.today;
    if (!questsBox || !streakTop || !todayBox) {
      throw new Error('GAGAL: #questsBox / baris streak tidak ditemukan (P6-4).');
    }
    const streakClip = {
      x: questsBox.x,
      y: Math.max(0, streakTop.y - 12),
      width: questsBox.width,
      height: todayBox.y + todayBox.height + 12 - (streakTop.y - 12),
    };
    const streakPath = path.join(ASSETS, 'crop-streak.png');
    await page.screenshot({ path: streakPath, clip: streakClip, fullPage: true });
    console.log(`CROP K3 streak: ${streakPath}`);

    // Komposisi (§4 + §5): buka page.html 1024x1024, screenshot elemen #canvas.
    const compCtx = await browser.newContext({ ignoreHTTPSErrors: true });
    const comp = await compCtx.newPage({
      viewport: { width: 1024, height: 1024 },
      deviceScaleFactor: 1, // 1 CSS px = 1 device px -> hasil tepat 1024x1024
    });
    await comp.goto(`file://${PAGE_HTML}`, { waitUntil: 'load' });
    await comp.evaluate(() => document.fonts.ready);
    // Matikan animasi/transisi supaya render 2x byte-identik (§5.3).
    await comp.addStyleTag({ content: '*{animation:none!important;transition:none!important}' });
    if (siteBg) {
      await comp.evaluate((bg) => {
        document.documentElement.style.setProperty('--page-bg', bg);
      }, siteBg);
    }
    // Pastikan ketiga crop termuat sebelum screenshot.
    await comp.waitForFunction(() => {
      const imgs = [...document.querySelectorAll('#canvas img')];
      return imgs.length === 3 && imgs.every((i) => i.complete && i.naturalWidth > 0);
    }, { timeout: 30000 });
    const finalPath = path.join(ASSETS, 'entry-final.png');
    await comp.locator('#canvas').screenshot({ path: finalPath });
    await comp.close();

    // Optimasi ukuran (§4.5) + verifikasi akhir.
    await optimisePng(finalPath);
    const buf = await fs.readFile(finalPath);
    const { width, height } = pngSize(buf);
    console.log(`FINAL: ${finalPath}`);
    console.log(`DIMENSI: ${width}x${height} (harus 1024x1024)`);
    console.log(`BYTE: ${buf.length} (target < ${TARGET_BYTES}, batas keras ${MAX_BYTES})`);
    console.log(`SHA-256: ${sha256(buf)}`);
    if (width !== 1024 || height !== 1024) {
      throw new Error(`GAGAL: dimensi ${width}x${height}, bukan 1024x1024.`);
    }
    if (buf.length > MAX_BYTES) {
      throw new Error(`GAGAL: ${buf.length} byte melebihi batas keras ${MAX_BYTES} (P6-8).`);
    }
    if (buf.length > TARGET_BYTES) {
      console.log(`CATATAN: di atas target ${TARGET_BYTES} byte tapi masih lolos gate — keterbacaan mengalahkan tie-break (§4.5).`);
    }
    console.log('SELESAI: entry-final.png siap. QC baca panel per panel sebelum submit (DESIGN §5.2).');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(`\nRENDER GAGAL: ${err.message}`);
  process.exit(1);
});

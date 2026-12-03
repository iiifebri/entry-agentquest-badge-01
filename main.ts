// main.ts — entrypoint program/v1 (Node 22) untuk bounty
// "Show Your AgentQuest Badge" (u-zainu-mutaqin-show-your-agentquest-badge-26f5de2d).
//
// Tugas program ini SATU saja: menyalin PNG final yang sudah dibundel di repo
// (assets/entry-final.png) ke /output/entry.png, setelah memvalidasi gate kit
// (PNG utuh, 1024x1024, <= 1.048.576 byte). Program TIDAK me-render apa pun
// saat grading: semua piksel berasal dari screenshot profil AgentQuest nyata
// Ham yang ditangkap pra-submit oleh render.mjs (Playwright, satu load
// profile.html?wallet=...), lalu dikomposisi lewat page.html.
//
// Fakta yang dibuktikan PNG itu (DESIGN.md §2.2 — dibaca dari chain + halaman
// live, bukan ditebak): wallet 0x65Ee615B3baFC7D6f705534E88C5FB31a63cB0A1,
// badge quest 0 "Agent ID Holder" tokenId 1428, streak 1, totalCheckins 1,
// "Checked in today" Yes, dan line first check-in kandidat C (124 karakter)
// yang tertulis di dalam gambar.
//
// Determinisme by construction: tanpa network, tanpa clock/waktu, tanpa
// random, tanpa baca file di luar repo. Path aset dijangkar ke lokasi file
// entry ini (import.meta.url), bukan ke current working directory — jadi
// program jalan dari direktori mana pun. Output hanya bergantung pada isi
// assets/entry-final.png di commit yang disubmit: 2x run byte-identik.

import { copyFile, mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ENTRY_DIR = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.join(ENTRY_DIR, 'assets', 'entry-final.png');
const OUTPUT = '/output/entry.png';
const MAX_BYTES = 1048576; // gate kit: 1 MiB
const EXPECTED_WIDTH = 1024;
const EXPECTED_HEIGHT = 1024;

interface ValidatedPng {
  width: number;
  height: number;
  size: number;
  bytes: Buffer;
}

// Validasi gate kit atas byte aset (bukan atas output): format PNG utuh,
// dimensi tepat 1024x1024, ukuran <= 1 MiB. Gagal -> throw, exit non-zero.
async function validateAsset(source: string): Promise<ValidatedPng> {
  const info = await stat(source).catch(() => {
    throw new Error(`aset tidak ditemukan: ${source}`);
  });
  if (!info.isFile()) {
    throw new Error(`gate gagal: aset bukan file biasa: ${source}`);
  }
  if (info.size > MAX_BYTES) {
    throw new Error(`gate gagal: ${info.size} byte melebihi batas 1 MiB (${MAX_BYTES})`);
  }
  const buf = await readFile(source);
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') {
    throw new Error('gate gagal: aset bukan file PNG yang utuh');
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width !== EXPECTED_WIDTH || height !== EXPECTED_HEIGHT) {
    throw new Error(`gate gagal: dimensi ${width}x${height}, harus 1024x1024`);
  }
  return { width, height, size: buf.length, bytes: buf };
}

// Salin byte-per-byte aset yang sudah tervalidasi ke /output/entry.png.
async function copyAsset(source: string, output: string): Promise<void> {
  await mkdir(path.dirname(output), { recursive: true });
  await copyFile(source, output);
}

async function main(): Promise<void> {
  const png = await validateAsset(SOURCE);
  await copyAsset(SOURCE, OUTPUT);
  // Verifikasi pasca-salin: output harus byte-identik dengan sumber yang
  // tervalidasi. Bila salinan rusak/truncate, gagal keras daripada lolos diam-diam.
  const written = await readFile(OUTPUT);
  if (!written.equals(png.bytes)) {
    throw new Error('gate gagal: /output/entry.png tidak byte-identik dengan aset sumber');
  }
  console.log(`OK: ${OUTPUT} (${png.width}x${png.height}, ${png.size} byte, byte-identik)`);
}

main().catch((err: unknown) => {
  console.error(`GAGAL: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

<div align="center">

# 🎬 Klipflow Studio

**Studio edit video & foto berbasis web — timeline multi-trek, transkrip otomatis, momen viral AI, dan ekspor MP4 hingga 4K.**

Editor video AI open source yang berjalan di browser Anda sendiri. Susun klip di timeline,
biarkan AI membuat transkrip & subtitle, temukan momen paling *hooky*, edit foto secara manual
atau dengan AI, lalu render MP4 berkualitas tinggi — semuanya dalam satu dashboard.

[![License: MIT](https://img.shields.io/badge/License-MIT-11d6ce.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vite.dev)
[![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)](https://expressjs.com)
[![FFmpeg](https://img.shields.io/badge/FFmpeg-wajib-007808?logo=ffmpeg&logoColor=white)](https://ffmpeg.org)
[![Firebase](https://img.shields.io/badge/Firebase-Auth%20%2B%20Firestore-FFCA28?logo=firebase&logoColor=black)](https://firebase.google.com)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-11d6ce.svg)](#-kontribusi)

</div>

---

## 📸 Tangkapan Layar

| Studio — Timeline Multi-Trek | Transkrip & Subtitle Otomatis |
| :---: | :---: |
| ![Studio](docs/screenshots/01-studio-timeline.png) | ![Transkrip](docs/screenshots/02-transkrip-subtitle.png) |

| Momen Viral AI | Ekspor Hingga 4K |
| :---: | :---: |
| ![Momen AI](docs/screenshots/03-momen-ai.png) | ![Ekspor](docs/screenshots/04-ekspor.png) |

| Pengaturan & Kuota AI | Panel Admin |
| :---: | :---: |
| ![Pengaturan](docs/screenshots/05-pengaturan.png) | ![Admin](docs/screenshots/06-admin.png) |

---

## ✨ Fitur Utama

### 🎞️ Studio — Editor Kanvas & Timeline Multi-Trek
- **Drag-and-drop aset media** (MP4, WebM, MP3, WAV, JPG, PNG) ke pustaka aset dan timeline.
- **Undo/redo menyeluruh** (`Ctrl+Z` / `Ctrl+Shift+Z`) — mencakup aksi rentang, trim, gabung, reorder, filter, dan subtitle.
- **Pemotongan fleksibel**: potong di playhead, atau tandai rentang masuk/keluar (tombol, `I`/`O`, atau `Shift`+seret di penggaris) lalu *Bagi*, *Buang & rapatkan*, atau *Sisakan* rentangnya.
- **Gabung klip, trim durasi, atur urutan**, serta **transisi antar klip** (`CROSSFADE`, dll.).
- **Crop rasio** `9:16`, `16:9`, `1:1`, `Asli` dengan **titik fokus interaktif** untuk *auto-reframe*.
- **Filter visual real-time** (Normal, Cinematic, Vivid, Mono, Noir, Soft, Warm) + slider kecerahan/kontras/saturasi.
- **Trek teks `T1`** untuk judul/subtitle manual tanpa perlu transkrip, plus **trek musik latar** (unggah MP3 sendiri atau generate cepat Lo-Fi/Cinematic/Upbeat).
- **Dubbing suara (TTS)** dan **kanvas pratinjau real-time** yang menyinkronkan video, audio, teks, dan filter.

### 📝 Transkrip & MP3 — Transkripsi, Terjemahan, Subtitle
- **Transkripsi otomatis** video/audio dengan AI, lengkap dengan **Perbaiki Otomatis** (ejaan & tanda baca).
- **Editor segmen waktu manual** — sunting teks dan batas waktu tiap segmen, pratinjau langsung di kanvas.
- **Terjemahan multi-bahasa** untuk subtitle.
- **Ekspor `.SRT` dan `.VTT`**; subtitle mengalir ke trek `T1` dan ikut **terbakar (burn-in)** saat ekspor.
- **Konversi MP3/audio menjadi video** ber-subtitle, dengan gambar slideshow opsional.
- **Gaya tampilan subtitle**: Dinamis/Kalimat, posisi atas/tengah/bawah, warna sorotan kata.

### 🔥 Momen AI & Audit Kreatif
- **Deteksi otomatis segmen potensial viral** dari transkrip, dengan filter kategori konten, durasi min/maks, jumlah klip, dan ambang skor.
- Tiap kandidat dilengkapi **skor hook (0–10)**, **saran crop/fokus**, **judul hook**, dan **caption siap unggah** (hashtag otomatis).
- **Muat ke Timeline Studio** sekali klik, atau salin caption.
- **Audit AI** untuk menganalisis frame visual video.

### 🖼️ Editor Foto — Mode Manual & Mode AI
- **Mode Manual (tanpa AI, tanpa kuota)**: crop langsung di pratinjau dengan handle sudut & zoom-scroll (rasio `Asli`, `1:1`, `4:5`, `3:4`, `2:3`, `9:16`, `16:9`, `3:2`, `21:9`), rotasi 90°, luruskan (`-45°…45°`), cermin H/V.
- **11 preset warna** (Sinematik, Noir, Tajam HD, dll.) + penyesuaian kecerahan, kontras, saturasi, suhu warna, hue, hitam-putih, sepia, pertajam, blur, vignette, dan grain.
- **Teks overlay yang bisa diseret bebas** dengan *snapping* ke tengah/sepertiga bidang, **7 jenis font**, ketebalan, miring, HURUF BESAR, garis luar, bayangan, jarak baris, dan perataan.
- **Mode AI (Gemini atau gateway OpenAI-compatible)**: edit generatif lewat instruksi, **hapus objek dengan kuas mask**, **ganti latar**, dan **perbesar resolusi (`x2`/`x4`)**.
- **Undo/redo lengkap** (mencakup langkah manual *dan* hasil AI), **riwayat edit yang bisa diklik**, tombol tahan **lihat foto asli**, **ambil frame video sebagai cover**, serta **Simpan Foto tanpa proses AI**.
- Ekspor JPEG/PNG pada ukuran sesuai potongan hingga HD–4K, atau kirim langsung ke timeline.

### 🤖 Pilihan Model AI Fleksibel (Multi-Provider)
- Dukungan **Google Gemini** dan **endpoint OpenAI-compatible** (OpenAI, OpenRouter, Groq, gateway kustom, dll.).
- Pengguna memilih **profil & model AI** yang diaktifkan admin — **API key tidak pernah terekspos ke browser**.
- Proteksi **SSRF** dan **allowlist** `ALLOWED_AI_BASE_URLS` agar kunci server hanya dikirim ke endpoint tepercaya.

### 👥 Manajemen Pengguna & Panel Admin
- **Login Google** via Firebase Authentication.
- Peran **`Admin`** / **`User`** dengan Firestore Security Rules (RBAC).
- **Kuota harian** token & tugas AI per pengguna, plus **riwayat pemakaian**.
- **Batas operasional server**, konfigurasi profil AI, dan **rate limiting**.

### 📤 Ekspor & Google Drive
- Render MP4 **H.264/AAC** pada `720p`, `1080p`, `1440p`, dan **`2160p 4K`**.
- Kontrol **CRF**, **preset encoder**, **bitrate audio**, rasio aspek, mode bingkai, dan frame rate.
- Opsi **burn-in subtitle**.
- **Impor dari & unggah ke Google Drive** langsung dari aplikasi, plus riwayat hasil render.

### 🎙️ Asisten Suara Langsung (WebSocket)
- Jembatan **Live API** lewat WebSocket (`/api/live`) untuk asisten suara real-time di dalam studio.

---

## 🧱 Teknologi yang Digunakan

| Lapisan | Teknologi |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS 4, Lucide React, Motion |
| **Backend** | Node.js, Express 4, `ws` (WebSocket), Multer |
| **Media** | FFmpeg & FFprobe (render, transcode, burn-in subtitle, muxing) |
| **AI** | `@google/genai` (Gemini) + klien OpenAI-compatible |
| **Auth & Data** | Firebase Authentication (Google), Cloud Firestore, Firebase Admin SDK |
| **Penyimpanan** | Filesystem lokal (`studio_storage/`) + Google Drive API |
| **Bahasa** | TypeScript di seluruh frontend & backend |

---

## 📋 Kebutuhan Sistem

### Prasyarat Wajib

| Kebutuhan | Versi / Catatan |
| :--- | :--- |
| **Node.js** | `20.x` atau `22.x` LTS |
| **npm** | `10+` |
| **FFmpeg & FFprobe** | **Wajib ada di `PATH`.** Harus mendukung `libx264`, `aac`, `libmp3lame`, serta filter `xfade`, `acrossfade`, `amix`, dan `subtitles`. |
| **Proyek Firebase** | Authentication (provider **Google**) + Cloud Firestore aktif. |
| **Kunci API AI** | Minimal satu: **Gemini** (`GEMINI_API_KEY`) atau endpoint OpenAI-compatible. |

Cek FFmpeg Anda:

```bash
ffmpeg -version
ffprobe -version
ffmpeg -filters | grep -E "xfade|acrossfade|amix|subtitles"
```

> **Windows:** unduh build dari [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) atau [BtbN](https://github.com/BtbN/FFmpeg-Builds/releases), lalu tambahkan folder `bin` ke Environment Variable `Path` dan buka ulang terminal.

### Spesifikasi Hardware yang Disarankan

| Skala Penggunaan | CPU | RAM | Penyimpanan SSD |
| :--- | :--- | :--- | :--- |
| **Lokal / Testing (720p–1080p)** | 2 vCPU | 4 GB | 10 GB kosong |
| **Produksi / 4K Multi-User** | 4–8 vCPU | 8–16 GB | 25 GB+ kosong |
| **Perangkat Client (Browser)** | Dual-core standar | 4 GB (disarankan 8 GB) | Browser modern (Chrome/Edge/Firefox) |

---

## 🚀 Cara Install

### 1. Clone repositori

```bash
git clone https://github.com/<username-anda>/klipflow-studio.git
cd klipflow-studio
```

### 2. Pasang dependensi

```bash
npm install --include=dev
```

> Gunakan `--include=dev` agar `tsx` dan `vite` ikut terpasang. Tanpa itu, `npm run dev` akan gagal dengan `'tsx' is not recognized`.

### 3. Siapkan Firebase

1. Buat proyek baru di [Firebase Console](https://console.firebase.google.com/).
2. **Authentication → Sign-in method →** aktifkan **Google**.
3. **Firestore Database →** buat database (mode produksi).
4. **Project settings → Your apps → Web app →** salin konfigurasi ke **`firebase-applet-config.json`** di root proyek:
   ```json
   {
     "projectId": "PROJECT_ID_ANDA",
     "appId": "APP_ID_ANDA",
     "apiKey": "WEB_API_KEY_ANDA",
     "authDomain": "PROJECT_ID.firebaseapp.com",
     "firestoreDatabaseId": "(default)",
     "storageBucket": "PROJECT_ID.firebasestorage.app",
     "messagingSenderId": "SENDER_ID",
     "oAuthClientId": "OAUTH_CLIENT_ID.apps.googleusercontent.com"
   }
   ```
5. Terapkan aturan keamanan:
   ```bash
   firebase deploy --only firestore:rules
   ```
6. **Authentication → Settings → Authorized domains →** tambahkan `localhost` (dan domain produksi Anda).
7. **Project settings → Service accounts → Generate new private key** — simpan JSON-nya **di luar folder repo ini**, lalu isi path-nya di `GOOGLE_APPLICATION_CREDENTIALS` (langkah berikutnya).

### 4. Konfigurasi environment

Salin contoh lalu isi nilainya:

```bash
cp .env.example .env
```

Buat `MEDIA_TOKEN_SECRET` (wajib):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 5. Jalankan

```bash
npm run dev
```

Buka **<http://localhost:3000>** 🎉

Pengguna pertama yang login otomatis menjadi **Admin** (dapat dikonfigurasi lebih lanjut di tab **Admin**).

---

## 🔑 Variabel Environment

| Variabel | Wajib | Keterangan |
| :--- | :---: | :--- |
| `GEMINI_API_KEY` | ⚠️* | Kunci Google Gemini. Wajib bila memakai profil AI Gemini. |
| `OPENAI_API_KEY` | ❌ | Kunci untuk profil OpenAI-compatible (dipakai di sisi server). |
| `CUSTOM_AI_API_KEY` | ❌ | Kunci alternatif untuk gateway OpenAI-compatible kustom. |
| `MEDIA_TOKEN_SECRET` | ✅ | Secret HMAC untuk menandatangani URL media berumur pendek. |
| `GOOGLE_APPLICATION_CREDENTIALS` | ✅ | Path **absolut** ke file service account Firebase (verifikasi ID token & akses Firestore). Gunakan garis miring `/`. |
| `APP_URL` | ❌ | URL tempat aplikasi di-hosting (untuk tautan mandiri & callback OAuth). |
| `ALLOWED_AI_BASE_URLS` | ❌ | Daftar base URL OpenAI-compatible yang **boleh** menerima kunci server (dipisah koma). Kosong = tidak ada. Pencocokan **persis** (origin + jalur, tanpa garis miring di akhir). |
| `MEDIA_TOKEN_TTL_MINUTES` | ❌ | Masa berlaku URL media dalam menit (default `360`). |
| `PORT` | ❌ | Port server (default `3000`). |

\* Wajib bila Anda ingin fitur AI Gemini; mode **Editor Foto → Manual**, timeline, dan ekspor tetap berfungsi tanpanya.

> **Penting:** `.env` dibaca **sekali saat proses start**. Setelah mengubahnya, **restart server**. Cek status dengan `GET /api/ai/env-status` (butuh login).

---

## 🛠️ Skrip npm

| Perintah | Fungsi |
| :--- | :--- |
| `npm run dev` | Jalankan server pengembangan (Vite middleware + API) di port `3000`. |
| `npm run build` | Build produksi frontend ke `dist/`. |
| `npm start` | Jalankan server langsung dari TypeScript (butuh Node.js dengan dukungan *type stripping*). |
| `npm test` | Jalankan unit test (timecode, timeline, kuota/SSRF, imageEdit, kontrak rute). |
| `npm run lint` | Cek tipe TypeScript (`tsc --noEmit`). |
| `npm run preview` | Pratinjau hasil build Vite. |
| `npm run clean` | Hapus `dist/` dan `server.js`. |

### Menjalankan mode produksi

```bash
npm install --include=dev
npm run build
NODE_ENV=production npx tsx server.ts
```

---

## 📁 Struktur Proyek

```text
klipflow-studio/
├── server.ts                   # Entry point Express: API, FFmpeg, router AI, proxy Drive, WS Live
├── index.html                  # Shell HTML + meta SEO/Open Graph
├── firebase-applet-config.json # Konfigurasi Firebase Web SDK
├── firestore.rules             # Security Rules (RBAC Admin/User)
├── src/
│   ├── App.tsx                 # Shell aplikasi & routing tab
│   ├── components/             # UI: Studio, TimelineEditor, PhotoEditorView, TopNav, AdminView, dll.
│   ├── server/                 # Modul backend: auth, aiGenerate, imageEdit, imageOai, jobQueue,
│   │                           #   momentsPipeline, quota, rateLimit, mediaToken, firebaseAdmin
│   ├── services/               # Klien API, Firebase Studio (Firestore), Firebase Drive
│   ├── utils/                  # Logika murni: timeline, timecode, history, photoEdit, textStyle
│   └── types/                  # Definisi tipe bersama
├── docs/
│   ├── PANDUAN_PENGGUNA.md     # Panduan untuk pengguna & admin
│   ├── DOKUMENTASI_TEKNIS.md   # Dokumentasi arsitektur & API untuk developer
│   └── screenshots/            # Tangkapan layar untuk README
├── studio_storage/             # (dibuat otomatis) upload, export, audio, demo — tidak di-commit
└── public/                     # Aset statis publik
```

> `studio_storage/` dibuat otomatis saat server pertama dijalankan. Aset demo (klip contoh & musik latar)
> di-*generate* oleh FFmpeg melalui `ensureDemoAssets()` di `server.ts`, jadi Anda tidak perlu menyiapkannya.

---

## 📚 Dokumentasi

- **[Panduan Pengguna (`docs/PANDUAN_PENGGUNA.md`)](docs/PANDUAN_PENGGUNA.md)** — untuk kreator konten & admin: alur kerja tiap tab, langkah demi langkah.
- **[Dokumentasi Teknis (`docs/DOKUMENTASI_TEKNIS.md`)](docs/DOKUMENTASI_TEKNIS.md)** — untuk developer & sysadmin: arsitektur, spesifikasi endpoint API, keamanan, deploy.

---

## 🩺 Troubleshooting

<details>
<summary><b><code>'tsx' is not recognized as an internal or external command</code></b></summary>

Jalankan `npm install --include=dev` di dalam folder proyek. Jika masih gagal, hapus `node_modules` lalu ulangi. Pastikan `NODE_ENV=production` tidak mencegah instalasi `devDependencies`.
</details>

<details>
<summary><b>Ekspor atau transkrip gagal karena <code>ffmpeg</code> / <code>ffprobe</code></b></summary>

Pastikan kedua binary terpasang dan bisa dijalankan dari terminal (`ffmpeg -version`). Di Windows, tambahkan folder `bin` FFmpeg ke Environment Variable `Path`, lalu buka ulang terminal.
</details>

<details>
<summary><b>Login Google ditolak (<code>auth/unauthorized-domain</code>)</b></summary>

Tambahkan domain Anda (mis. `localhost`) di **Firebase Console → Authentication → Settings → Authorized domains**.
</details>

<details>
<summary><b>Error Google Drive OAuth di domain baru</b></summary>

Tambahkan origin Anda (mis. `http://localhost:3000`) ke **Authorized JavaScript origins** pada OAuth 2.0 Client di Google Cloud Console.
</details>

<details>
<summary><b><code>Base URL "..." tidak ada di ALLOWED_AI_BASE_URLS</code> padahal sudah diisi</b></summary>

Nilai env dibaca **sekali saat start** — **restart server**. Pencocokan bersifat **persis** (origin + jalur), jadi `https://ai.example.com` ≠ `https://ai.example.com/v1`. Verifikasi lewat `GET /api/ai/env-status`.
</details>

<details>
<summary><b>Daftar model di tab <code>Editor Foto</code> kosong</b></summary>

Profil AI mungkin dinonaktifkan admin. Pada profil OpenAI-compatible, server mengambil daftar dari `${baseUrl}/models`; bila gateway tidak melaporkannya, **ketik id model manual** di kolom yang tersedia.
</details>

<details>
<summary><b>Edit foto lewat gateway gagal: gateway tidak menyediakan endpoint pengeditan gambar</b></summary>

Gateway membalas `404`/`405` pada `POST ${baseUrl}/images/edits`. Tanpa endpoint itu foto hanya bisa *dibuat*, tidak *diedit*. Minta operator gateway mengaktifkannya, atau pakai profil Gemini. Pastikan juga endpoint gateway ada di `ALLOWED_AI_BASE_URLS`.
</details>

<details>
<summary><b>Rute API baru membalas HTML <code>&lt;!doctype ...</code> atau error <code>Unexpected token '&lt;'</code></b></summary>

Vite menyajikan perubahan frontend secara langsung, tetapi **rute API hanya aktif setelah server di-restart** (`npm run dev`). Selama belum restart, permintaan ke rute baru jatuh ke fallback SPA.
</details>

---

## 🔒 Catatan Keamanan

- **Jangan pernah commit** `.env`, file service account Firebase, atau client secret OAuth. Semuanya sudah masuk `.gitignore`.
- API key AI **hanya** disimpan di sisi server dan tidak pernah dikirim ke browser.
- `ALLOWED_AI_BASE_URLS` membatasi endpoint mana yang boleh menerima kunci server, dan permintaan ke alamat privat/IP lokal diblokir oleh proteksi SSRF.
- URL media ditandatangani dengan HMAC dan berumur pendek (`MEDIA_TOKEN_SECRET`).
- Terapkan `firestore.rules` agar RBAC Admin/User dan kepemilikan aset benar-benar ditegakkan di sisi server.

---

## 🤝 Kontribusi

Kontribusi sangat diterima!

1. Fork repositori ini
2. Buat branch fitur (`git checkout -b fitur/fitur-keren`)
3. Commit perubahan Anda (`git commit -m 'feat: tambah fitur keren'`)
4. Push ke branch (`git push origin fitur/fitur-keren`)
5. Buka **Pull Request**

Sebelum membuka PR, pastikan `npm test` dan `npm run lint` lulus.

---

## 🙏 Kredit & Cara Pengembangan

Aplikasi ini **dikembangkan di [Google AI Studio](https://aistudio.google.com/)** — platform
pengembangan berbasis agen dari Google — dengan **DeepSeek** sebagai model bahasa yang membantu
penulisan kode, perancangan arsitektur, dan penyusunan dokumentasi.

| Peran | Teknologi |
| :--- | :--- |
| **Platform pengembangan** | Google AI Studio |
| **Model bahasa pendamping pengembangan** | DeepSeek |
| **Model AI yang dipakai aplikasi saat berjalan** | Google Gemini & endpoint OpenAI-compatible (lihat [Pilihan Model AI](#-pilihan-model-ai-fleksibel-multi-provider)) |
| **Mesin render media** | FFmpeg & FFprobe |

> **Catatan penting:** kedua hal di atas berbeda. **DeepSeek** adalah alat bantu yang dipakai
> *saat membuat* perangkat lunak ini, dan tidak dipanggil oleh aplikasi ketika berjalan.
> **Gemini** dan **endpoint OpenAI-compatible** adalah fitur produk — model AI yang benar-benar
> dipanggil oleh aplikasi Anda untuk transkripsi, deteksi momen viral, dan pengeditan foto.
> Jejak platform pengembangan juga terlihat di [`metadata.json`](metadata.json) dan
> konfigurasi build di [`vite.config.ts`](vite.config.ts).

---

## 📄 Lisensi

Dirilis di bawah lisensi **MIT** — lihat berkas [LICENSE](LICENSE).

---

<div align="center">

### 🔎 Topik / Kata Kunci

`video editor` · `editor video AI` · `AI video editor` · `open source video editor` ·
`timeline editor` · `transkripsi otomatis` · `automatic transcription` · `subtitle generator` ·
`SRT` · `VTT` · `burn-in subtitle` · `viral clip finder` · `deteksi momen viral` ·
`shorts` · `reels` · `tiktok` · `photo editor` · `editor foto AI` · `object removal` ·
`inpainting` · `image upscale` · `background replace` · `FFmpeg` · `React` · `TypeScript` ·
`Express` · `Vite` · `Tailwind CSS` · `Gemini` · `OpenAI-compatible` · `OpenRouter` · `Groq` ·
`Firebase` · `Firestore` · `Google Drive` · `4K export` · `H.264` · `MP4`

</div>

---

## 🇬🇧 English Summary

**Klipflow Studio** is a self-hosted, open-source **AI-powered web video & photo editor**. It combines a
multi-track timeline and real-time canvas preview with automated transcription, multi-language subtitle
translation, AI viral-moment detection, and a photo editor that works both manually and with generative AI
(object removal via mask brush, background replacement, and 2×/4× upscaling). Export MP4 (H.264/AAC) up to
**2160p 4K** with tunable CRF/preset/bitrate, or publish straight to Google Drive.

**Built with** React 19, TypeScript, Vite, Express, FFmpeg, Firebase (Auth + Firestore), and a pluggable
AI layer supporting both **Google Gemini** and any **OpenAI-compatible** gateway. AI provider keys stay
server-side, protected by an SSRF guard and an explicit base-URL allowlist.

**Developed with** [Google AI Studio](https://aistudio.google.com/) as the agent-based build platform and
**DeepSeek** as the assisting language model. Note that this is separate from the runtime AI: DeepSeek was
a tool used to *build* the software and is not called by the running application — the app itself calls
Gemini or an OpenAI-compatible endpoint.

**Requirements:** Node.js 20+, npm 10+, FFmpeg & FFprobe on `PATH`, a Firebase project (Google sign-in +
Firestore), and at least one AI API key.

```bash
git clone https://github.com/<your-username>/klipflow-studio.git
cd klipflow-studio
npm install --include=dev
cp .env.example .env   # isi GEMINI_API_KEY, MEDIA_TOKEN_SECRET, GOOGLE_APPLICATION_CREDENTIALS
npm run dev            # buka http://localhost:3000
```

Licensed under the **MIT License**.

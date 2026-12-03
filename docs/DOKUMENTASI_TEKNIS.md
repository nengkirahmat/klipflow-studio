# Dokumentasi Teknis Klipflow Studio

Dokumen ini menjelaskan arsitektur teknis, kebutuhan sistem, konfigurasi environment, spesifikasi API, skema database & keamanan, serta panduan build dan troubleshooting untuk developer maupun administrator server.

---

## 1. Arsitektur Sistem

Aplikasi berjalan sebagai **Full-Stack Single-Port Server** pada port `3000`:

- **Frontend:** React 19 + TypeScript + Vite 8 + Tailwind CSS v4 (`src/`).
  - Pada mode development, Vite berjalan sebagai middleware di dalam Express (`server.ts`).
  - Pada mode production (`NODE_ENV=production`), Express menyajikan hasil build statis dari `dist/`.
- **Backend (`server.ts`):** Express + Multer + `ws` (WebSocket) + `@google/genai` + `child_process` (`ffmpeg` / `ffprobe`).
  - Mengelola unggahan media lokal, streaming HTTP Range (`206 Partial Content`), rendering multi-track H.264/AAC, proxy Google Drive API, WebSocket Gemini Live, serta routing AI multi-provider.
- **Database & Autentikasi:** Firebase Authentication (Google Sign-In) + Cloud Firestore (`firebase-applet-config.json`, `firestore.rules`, `src/services/firebaseStudio.ts`).

---

## 2. Kebutuhan Perangkat & Prasyarat Sistem

### Prasyarat Software Server
- **Node.js:** v20.x atau v22.x LTS
- **FFmpeg & FFprobe:** Wajib tersedia di `PATH` sistem (termasuk dukungan `libx264`, `aac`, `libmp3lame`, filter `xfade`, `acrossfade`, `amix`, dan `subtitles`).
- **npm:** v10+

### Spesifikasi Hardware yang Disarankan
| Skala Penggunaan | CPU | RAM | Penyimpanan SSD |
| :--- | :--- | :--- | :--- |
| **Lokal / Testing (720p–1080p)** | 2 vCPU | 4 GB | 10 GB kosong |
| **Produksi / 4K Multi-User** | 4–8 vCPU | 8–16 GB | 25 GB+ kosong |
| **Perangkat Client (Browser)** | Dual-core standar | 4 GB (disarankan 8 GB) | Browser modern |

---

## 3. Struktur Direktori & Modul Utama

```text
/
├── server.ts                      # Entry point Express, Vite middleware, FFmpeg, AI router, Drive proxy, WS Live
├── firebase-applet-config.json    # Konfigurasi Firebase project & firestoreDatabaseId
├── firebase-blueprint.json        # Skema entitas & koleksi Firestore (IR)
├── firestore.rules                # Aturan keamanan Firestore (RBAC, validasi tipe/ukuran, timestamp)
├── eslint.config.mjs              # Konfigurasi ESLint untuk @firebase/eslint-plugin-security-rules
├── .env.example                   # Template environment variables
├── docs/
│   ├── PANDUAN_PENGGUNA.md        # Panduan untuk pengguna umum & admin
│   └── DOKUMENTASI_TEKNIS.md      # Dokumen teknis ini
├── studio_storage/                # Penyimpanan lokal otomatis (demo, uploads, exports, audio, images, tmp)
└── src/
    ├── App.tsx                    # State utama studio, sinkronisasi Firebase Auth/Firestore & kuota
    ├── types/studio.ts            # Definisi tipe TypeScript lengkap
    ├── server/                    # Modul sisi server (dipanggil oleh server.ts)
    │   ├── imageEdit.ts           # Inti fitur Foto AI: pemilihan model gambar, validasi payload, penyusunan request & ekstraksi hasil
    │   ├── imageRoutes.ts         # Rute HTTP /api/ai/image/* (router dengan dependensi disuntikkan)
    │   ├── aiGenerate.ts          # Fallback antar-model saat model utama sedang padat/404
    │   ├── aiProfile.ts           # Resolusi profil AI tepercaya (baseUrl & secret tidak pernah dari request)
    │   ├── quota.ts               # Penegakan kuota token & tugas AI harian di server
    │   └── *.test.ts              # Unit test modul server (termasuk kontrak rute via HTTP ephemeral)
    ├── services/
    │   ├── firebaseStudio.ts      # Firebase Auth login, Firestore CRUD, RBAC, quota & usage logs
    │   └── firebaseDrive.ts       # Google Drive OAuth incremental scope (token hanya di memori)
    ├── utils/
    │   ├── aiConfig.ts            # Profil AI bawaan, validasi URL SSRF, resolver model, & hitung kuota
    │   ├── timeline.ts            # Operasi split, potong rentang (bagi/buang-rapatkan/sisakan), trim, merge, reorder, filter CSS/FFmpeg, resolusi
    │   ├── history.ts             # Stack undo/redo (koalesensi burst edit, batas 100 langkah, snapshot timeline+subtitle)
    │   ├── momentPreview.ts       # Rentang detik & frame crop 9:16 untuk pratinjau momen AI
    │   ├── timelineDrag.ts        # Geser/trim/hapus segmen teks T1 (drag + snap 1/20 dtk), penempatan teks manual (freeTextSlot), & penjagaan teks manual saat transkrip ulang
    │   ├── timecode.ts            # Format waktu, parser SRT/VTT, smart snap klip, subtitle word-sync
    │   ├── photoEdit.ts           # Resep edit foto manual: transformasi, **geometri bingkai crop** (handle, zoom, batas), teks (font/gaya/posisi + snapping), preset, ukuran keluaran, & langkah undo
    │   ├── photoRender.ts         # Perender kanvas: orientasi → crop → filter → warmth/vignette/grain/pertajam → teks; juga mode `fullFrame` untuk latar Mode Crop
    │   ├── demoData.ts            # Aset demo, segmen awal, & default StudioSettings
    │   └── *.test.ts              # Unit tests (node:test via tsx)
    └── components/
        ├── TopNav.tsx             # Navigasi utama, AiModelSelector ringkas, tombol Masuk/Admin/Ekspor
        ├── MediaBin.tsx           # Drag-and-drop upload, filter aset, impor Drive
        ├── CanvasPreview.tsx      # Render kanvas pratinjau real-time, crop interaktif, subtitle overlay
        ├── InspectorPanel.tsx     # Kontrol crop, zoom, filter visual, transisi, volume, TTS & Audit AI
        ├── TimelineEditor.tsx     # Timeline V1/A1/T1 interaktif: drag-and-drop klip, zoom, penanda rentang (I/O, Shift+seret, kolom timecode), & segmen teks T1 yang bisa digeser/di-trim/dihapus
        ├── PhotoEditorView.tsx    # Tab Editor Foto: pustaka & sumber, kanvas + manipulasi langsung (handle crop, seret teks, scroll zoom), undo/redo, riwayat langkah, simpan/unduh/kirim ke timeline
        ├── PhotoManualTools.tsx   # Panel alat manual: transformasi, crop/zoom, 11 preset, 11 penyesuaian, teks (7 font + gaya + posisi), ukuran & format hasil
        ├── PhotoAiTools.tsx       # Panel alat AI: 4 mode (generatif/hapus objek/ganti latar/perbesar), pemilih model gambar & ukuran keluaran
        ├── PhotoFramePicker.tsx   # Pengambil frame video dengan pratinjau langsung di browser sebelum disimpan server
        ├── TranscriptView.tsx     # Transkripsi AI, auto-improve, editor segmen & terjemahan subtitle
        ├── MomentsView.tsx        # Seleksi momen viral AI, pratinjau momen & kirim ke timeline
        ├── MomentPreviewModal.tsx # Pemutar pratinjau momen (terbatas rentang detik & crop 9:16)
        ├── ExportView.tsx         # Pengaturan ekspor FFmpeg (720p–4K) & upload Google Drive
        ├── SettingsView.tsx       # Profil user, kuota harian, riwayat pemakaian & pemilihan model AI
        ├── AdminView.tsx          # Panel Admin (secret status, batas server, profil AI & manajemen user)
        ├── AiModelSelector.tsx    # Komponen pemilih profil & model AI yang dapat digunakan ulang
        ├── DriveModal.tsx         # Browser file Google Drive
        ├── LiveAssistantModal.tsx # UI asisten suara WebSocket Gemini Live
        └── ErrorBoundary.tsx      # Penangkap error runtime & FirestoreErrorInfo
```

---

## 4. Konfigurasi Environment & Secrets

Salin `.env.example` menjadi `.env`:

```env
GEMINI_API_KEY="AIza..."
OPENAI_API_KEY="sk-..."        # Opsional: untuk profil endpoint OpenAI-compatible
CUSTOM_AI_API_KEY=""           # Opsional: secret tambahan untuk gateway custom
APP_URL="http://localhost:3000"
# Opsional: allowlist endpoint OpenAI-compatible yang boleh menerima kunci server.
# Pencocokan PERSIS (origin + jalur, tanpa garis miring di akhir), dipisah koma.
ALLOWED_AI_BASE_URLS="https://ai.helipod.io/v1"
```

> **Nilai env dibaca sekali, saat proses start.** Setelah mengubah `.env` (termasuk `ALLOWED_AI_BASE_URLS`), server **wajib dijalankan ulang**; tanpa itu proses yang berjalan masih memakai nilai lama. Jika dijalankan lewat Secrets AI Studio, perubahan juga perlu redeploy/restart.

**Aturan Keamanan Kunci API:**
- Kunci API (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `CUSTOM_AI_API_KEY`) **hanya dibaca di `server.ts`** dari `process.env`.
- Browser dan Firestore hanya menyimpan **nama variabel referensinya** (`apiKeyEnvVar` dari allowlist `['GEMINI_API_KEY', 'OPENAI_API_KEY', 'CUSTOM_AI_API_KEY', 'NONE']`).
- Sebuah kunci server hanya dikirim ke endpoint OpenAI-compatible yang **ada di `ALLOWED_AI_BASE_URLS`**; bila tidak, permintaan ditolak dengan pesan yang menyebutkan jumlah entri yang dibaca server.
- Endpoint `/api/ai/env-status` tidak pernah mengembalikan nilai kunci: hanya boolean untuk tiap secret, jumlah entri `ALLOWED_AI_BASE_URLS`, dan daftar entri tersebut khusus untuk admin.

---

## 5. Spesifikasi Endpoint API (`server.ts`)

### Media & Render Video
| Method & Path | Fungsi | Keterangan |
| :--- | :--- | :--- |
| `GET /api/health` | Health check server | Mengembalikan `{ ok: true, ffmpeg: true }` |
| `GET /api/media/:bucket/:filename` | Streaming media lokal | Mendukung HTTP `Range` (`206`) dan validasi `SAFE_NAME_RE` (`demo`, `uploads`, `exports`, `audio`, `images`) |
| `POST /api/upload` | Unggah media (`multipart/form-data`) | Field `file`, maks 250 MB, otomatis `ffprobe` durasi & dimensi |
| `POST /api/export/timeline` | Render timeline multi-trek ke MP4 | Menjalankan crop, filter video, `xfade`/`acrossfade`, `amix` audio, & burn-in `.srt`. Satu-satunya jalur ekspor: klip gambar di trek V1 ikut dirender, dan timeline tanpa klip video pun bisa diekspor asalkan ada klip di V1 |

### Multi-Provider AI (`Gemini` & `OpenAI-Compatible`)
Semua endpoint `/api/ai/*` (kecuali `/api/ai/tts` & WS `/api/live`) menerima objek opsional `aiConfig`:
```json
{
  "provider": "gemini | openai_compatible",
  "baseUrl": "https://api.openai.com/v1",
  "model": "gemini-4-hydrogen",
  "apiKeyEnvVar": "GEMINI_API_KEY | OPENAI_API_KEY | CUSTOM_AI_API_KEY | NONE",
  "vision": true,
  "audio": true
}
```
- `GET /api/ai/env-status` — Status ketersediaan env secret di server.
- `POST /api/ai/models` — Mengambil daftar model dari Gemini atau `GET ${baseUrl}/models` pada endpoint OpenAI-compatible.
- `POST /api/ai/transcribe` — Ekstraksi audio mono 16kHz lalu transkripsi via `gemini-3.5-transcribe` / `gemini-4-hydrogen` atau `${baseUrl}/audio/transcriptions`.
- `POST /api/ai/improve-transcript` — Perbaikan ejaan & tanda baca segmen transkrip.
- `POST /api/ai/translate` — Penerjemahan segmen subtitle dengan batas karakter per baris.
- `POST /api/ai/moments` — Analisis transkrip menjadi daftar klip viral (`start`, `end`, `title`, `caption`, `score`, `hook`, `fokus_x`).
- `POST /api/ai/analyze-video` — Ekstraksi 3 frame sampel video + transkrip untuk audit kreatif multimodal.
- `POST /api/ai/tts` — Sulih suara Gemini TTS (`gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts`) menghasilkan WAV.
- `WS /api/live` — Jembatan audio/teks real-time ke `gemini-3.8-live`.

### Editor Foto — jalur manual & jalur AI (`/api/ai/image/*`)

Tab `Editor Foto` punya dua jalur yang sengaja dipisah tegas:

- **Jalur manual** (tanpa server, tanpa kuota): `src/utils/photoEdit.ts` menyimpan editan sebagai *resep* (objek biasa: rotasi, crop, penyesuaian, teks, ukuran keluaran), dan `src/utils/photoRender.ts` merendernya ke kanvas. Karena resepnya murni dan bisa diserialisasi, undo/redo memakai modul generik `src/utils/history.ts` (`History<T>` dengan `T = PhotoDoc`), riwayat langkah bisa diklik (time-travel), dan hasilnya bisa dirender ulang pada resolusi apa pun — termasuk untuk disimpan sebagai berkas gambar lewat `POST /api/upload` yang sudah ada.
- **Manipulasi langsung di pratinjau.** Saat **Mode Crop** aktif, kanvas merender foto *utuh* (`RenderOptions.fullFrame`) dan overlay menggambar bingkai yang bisa ditarik. Bingkai diwakili sebagai `CropRect` (piksel sumber) dan `cropRectFromCrop`/`cropFromSourceRect` adalah fungsi invers satu sama lain — ada tes round-trip yang menjaganya, sekaligus tes yang memastikan bingkai itu sama persis dengan yang akan disampel `computeCropViewport` saat ekspor. Teks diseret bebas dengan `snapTextAnchor` (snap ke tengah/sepertiga), dan kotak teks yang dipakai untuk hit-test berasal dari nilai balik `renderPhoto`, jadi UI tidak pernah menebak posisi teks. Sesama gestur tidak pernah bertabrakan: mode mask (AI) menguasai pointer saat aktif, Mode Crop berikutnya, dan sisanya milik seret teks.
- **Jalur AI** (server + kuota): rute di bawah ini. Aturan yang menyatukan keduanya: **AI selalu bekerja pada tampilan saat ini.** Sebelum job dijalankan, klien merender tampilan ke PNG, mengunggahnya sebagai aset, dan menjadikannya sumber — sehingga crop/warna/teks yang terlihat ikut terbawa, dan langkah penyimpanan itu sendiri tercatat di undo stack.

Rute AI berada di `src/server/imageRoutes.ts`; keputusan murninya ada di `src/server/imageEdit.ts` (jalur Gemini: pemilihan model, validasi base64 & magic bytes, penyusunan request, ekstraksi hasil) dan `src/server/imageOai.ts` (jalur gateway: ukuran gambar, form multipart, pembacaan respons, deteksi endpoint tidak ada). `server.ts` hanya menyuntikkan helper-nya (jaringan + FFmpeg).

**Dua provider, dua dialek.** Profil **Gemini** memakai `generateContent` dengan `responseModalities: ['TEXT','IMAGE']` — tanpa itu model membalas deskripsi gambar, bukan gambarnya. Profil **OpenAI-compatible** memakai `POST ${baseUrl}/images/edits` (multipart: `model`, `prompt`, `image`, `mask`, `size`, `response_format=b64_json`), dan responsnya boleh berupa `b64_json` maupun `url`. URL diunduh server setelah lolos pemeriksaan SSRF (`assertSafeRemoteFetchUrl`, yang **mempertahankan query string** karena URL bertanda tangan sering membawa kredensialnya di sana) dengan batas 25 MB. Bila gateway menjawab 404/405/501 atau "unknown endpoint", permintaan **ditolak dengan pesan jelas**: jatuh ke `/images/generations` akan menghasilkan gambar lain, bukan editan dari foto pengguna.

**Konvensi mask berbeda, dan itu dijembatani.** Mask dari UI adalah hitam-putih (putih = area yang diubah) — cocok untuk Gemini. `/images/edits` memakai **alpha** (transparan = area yang diubah), jadi `convertMaskToAlpha` menjalankan FFmpeg: `format=rgba,geq=r=0:g=0:b=0:a='255-r(X,Y)'` (terverifikasi: putih menjadi alpha ~0, hitam tetap 255). Instruksi promptnya ikut menyesuaikan (`buildEditInstruction(..., 'transparent')`), karena mask itu gambar yang dibaca model.

**Nama model per provider.** Gemini tetap diperiksa harus bergaya model gambar (`IMAGE_MODEL_RE`), karena model teks di sana menjawab prosa tanpa gambar. Untuk gateway pemeriksaan itu **dimatikan** (`requireImageName: false`) — penamaan model adalah hak gateway, dan menolak `sd-3.5-turbo` hanya akan membuat model pengguna tak terpakai. Daftar model gateway disajikan apa adanya: `curateGatewayModels` lebih dulu menyaring nama bergaya gambar, lalu menampilkan seluruh daftar bila tidak ada yang cocok.

| Method & Path | Fungsi | Keterangan |
| :--- | :--- | :--- |
| `GET /api/ai/image/models` | Daftar model gambar untuk kunci profil aktif | `/api/ai/models` sengaja **membuang** model gambar (`NON_TEXT_GEMINI_MODEL_RE`), jadi tab ini memakai daftar terbaliknya. Hasilnya adalah **daftar live kunci ∪ daftar cadangan** (`ALLOWED_GEMINI_IMAGE_MODELS`), dengan field `live` terpisah agar UI bisa menandai entri cadangan sebagai `(cadangan)`; `supported: false` bila profil bukan Gemini |
| `POST /api/ai/image/edit` | Edit generatif, hapus objek, ganti latar | Body: `profileId`, `model`, `mediaUrl` (aset milik pemanggil) atau `inputImageBase64`, `mode` (`generatif`\|`hapus-objek`\|`background`), `prompt`, `aspectRatio`, `imageSize`, `maskBase64` (wajib untuk `hapus-objek`) |
| `POST /api/ai/image/upscale` | Naikkan resolusi (`x2`/`x4`) | Gemini: memakai `models.upscaleImage` bila ada model Imagen, bila gagal jatuh ke jalur generatif. Gateway: tidak ada endpoint upscale standar, jadi ini **recreate generatif** dan `note` menyatakannya |
| `POST /api/ai/image/frame` | Ambil 1 frame video jadi gambar | Murni FFmpeg: **tidak** memakai kuota AI, sama seperti unggah biasa |

Aturan yang berlaku pada keempatnya:
- **Input**: hanya PNG/JPEG/WebP yang dikenali dari *magic bytes*-nya (bukan dari MIME yang diklaim client), maks 12 MB, dan sisi terpanjang diturunkan ke 4096 px lewat FFmpeg sebelum dikirim ke model. Mask dibatasi 4 MB.
- **Model**: nama model divalidasi harus bergaya model gambar (`IMAGE_MODEL_RE`), sehingga model teks tidak bisa dipaksa ke job gambar — bila klien meminta model non-gambar, server membalas **400 dengan pesan jelas**, bukan diam-diam menggantinya dengan model lain (silent substitution membuat job berjalan dengan model berbeda dari yang tertulis di layar). Pemilih model menampilkan **daftar live kunci ∪ daftar cadangan** (`ALLOWED_GEMINI_IMAGE_MODELS`), jadi model yang diminta tetap bisa dipilih; entri yang tidak dilist kunci ditandai `(cadangan)`, dan pengguna juga bisa mengetik id model sendiri. Urutan cadangan: `nano-banana-2.0`, `nano-banana-pro`, `nano-banana`, `gemini-3.1-flash-image`, `gemini-3-pro-image`, `imagen-4.0-generate-001` (maksimum 6 kandidat; jalur generatif mencoba 3 pertama, sedangkan rute upscale mencari entri Imagen di seluruh daftar).
- **Kuota**: estimasi token dihitung per mode & ukuran keluaran (`estimateImageJobTokens`, ±1.600–5.850) dan dicatat sebagai `image-edit` / `image-upscale`. Karena satu job gambar jauh lebih mahal daripada satu job teks, admin perlu menyesuaikan `quotaTokensPerDay`/`quotaAiJobsPerDay`.
- **Hasil**: disimpan sebagai aset ber-owner di bucket `images` (`users/{uid}/assets/{assetId}`) dengan URL bertanda tangan, lalu bisa dikirim ke timeline — ekspor sudah menangani `asset.kind === 'image'` dengan `-loop 1`.

### Google Drive Proxy
- `GET /api/drive/files`, `POST /api/drive/import`, `POST /api/drive/upload` — Meneruskan token OAuth Google Drive melalui header `Authorization: Bearer <token>` (token hanya disimpan di memori JS client).

---

## 6. Keamanan, Firestore Rules & RBAC

- **Koleksi Firestore (`firebase-blueprint.json` & `firestore.rules`):**
  - `/users/{userId}`: Profil user, `role` (`admin` / `user`), `isActive`, `activeAiProfileId`, `activeModel`, dan kuota/pemakaian harian (`quotaTokensPerDay`, `quotaAiJobsPerDay`, `usageDate`, `tokensUsedToday`, `aiJobsUsedToday`).
  - `/admins/{userId}`: Daftar UID admin terpercaya.
  - `/aiProfiles/{profileId}`: Konfigurasi profil AI yang dapat dipilih pengguna (`enabled == true`).
  - `/serverConfig/{configId}`: Konfigurasi batas operasional server & kuota bawaan.
  - `/usageLogs/{logId}`: Log append-only pemakaian AI per pengguna.
- **Proteksi SSRF (`src/utils/aiConfig.ts` & `server.ts`):**
  - Endpoint `openai_compatible` wajib menggunakan skema `https://`, tanpa kredensial di URL, dan melalui pemeriksaan DNS (`dns.lookup(..., { all: true })`) untuk menolak seluruh IP loopback (`127.0.0.0/8`, `::1`), link-local (`169.254.0.0/16`), maupun jaringan privat (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`).
- **Path Traversal Guard:** Seluruh baca/tulis file media di `server.ts` dibatasi ke direktori `studio_storage/*` dengan validasi regex `SAFE_NAME_RE`.

---

## 7. Perintah Build, Uji & Deploy

> **Catatan saat mengembangkan fitur server:** Vite menyajikan perubahan frontend secara langsung, tetapi **rute API hanya aktif setelah proses server dijalankan ulang** (`npm run dev`). Selama belum di-restart, permintaan ke rute baru (mis. `/api/ai/image/models`) jatuh ke fallback SPA dan membalas HTML `<!doctype ...>` — di UI ini muncul sebagai `Unexpected token '<', "<!doctype "... is not valid JSON`.

```bash
# 1. Install seluruh dependensi (termasuk devDependencies seperti tsx & vite)
npm install --include=dev

# 2. Jalankan mode development (port 3000)
npm run dev

# 3. Jalankan unit test logika murni + kontrak rute (timecode, timeline, aiConfig/SSRF/kuota, imageEdit, imageRoutes)
npm test

#    atau hanya sebagian berkas:
npx tsx --test src/utils/timecode.test.ts src/server/imageEdit.test.ts

# 4. Cek tipe TypeScript & validasi ESLint keamanan Firestore Rules
npm run lint
npx eslint firestore.rules

# 5. Build produksi & jalankan server produksi
npm run build
NODE_ENV=production npx tsx server.ts
```

---

## 8. Troubleshooting Umum (Lokal / Windows / Linux)

1. **`'tsx' is not recognized as an internal or external command`:**
   - Pastikan `npm install --include=dev` sudah dijalankan di dalam folder proyek (jangan sampai `NODE_ENV=production` mencegah instalasi `devDependencies`).
   - Jika masih bermasalah, hapus `node_modules` lalu jalankan `npm install --include=dev` ulang.
2. **Error ekspor / transkrip gagal karena `ffmpeg` atau `ffprobe`:**
   - Pastikan binary `ffmpeg` dan `ffprobe` terpasang dan dapat dijalankan dari terminal (`ffmpeg -version`). Di Windows, tambahkan folder `bin` FFmpeg ke Environment Variable `Path`, lalu buka ulang terminal.
3. **Popup Login Google ditolak (`auth/unauthorized-domain`):**
   - Tambahkan domain Anda (misalnya `localhost` atau domain produksi) di **Firebase Console → Authentication → Settings → Authorized domains**.
4. **Error Google Drive OAuth di domain baru:**
   - Tambahkan URL origin Anda (mis. `http://localhost:3000`) ke **Authorized JavaScript origins** pada OAuth 2.0 Client di Google Cloud Console.
5. **Endpoint OpenAI-compatible gagal diakses:**
   - Pastikan URL diawali `https://` dan mengarah ke host publik (alamat lokal/IP privat diblokir oleh proteksi SSRF), serta pastikan secret env (`OPENAI_API_KEY` / `CUSTOM_AI_API_KEY`) sudah diisi di `.env` atau Secrets server.
6. **`Base URL "..." tidak ada di ALLOWED_AI_BASE_URLS` padahal sudah diisi:**
   - **Nilai env dibaca sekali saat proses start** (`import 'dotenv/config'`). Mengedit `.env` tidak mengubah proses yang sedang berjalan — **jalankan ulang server**.
   - Pesan errornya kini menyebut berapa entri yang dibaca server: `0 entri` berarti `.env` belum terbaca (kasus restart di atas), sedangkan jumlah > 0 berarti entri ada tapi tidak cocok. Pencocokan bersifat **persis** (origin + jalur, tanpa garis miring di akhir), jadi `https://ai.helipod.io` ≠ `https://ai.helipod.io/v1`.
   - Verifikasi cepat lewat `GET /api/ai/env-status` (butuh login): field `ALLOWED_AI_BASE_URLS` berisi jumlah entri yang benar-benar dibaca proses; admin juga melihat daftar entrinya di `allowedAiBaseUrls`.
7. **Daftar model di tab `Editor Foto` kosong:**
   - Bila profil aktif **dinonaktifkan admin**, server membalas `supported: false` dengan pesan yang menyebutkannya.
   - Pada profil **OpenAI-compatible**, server mengambil daftar dari `${baseUrl}/models`. Bila gateway tidak melaporkannya (atau menamai modelnya di luar pola nama gambar), pesannya menyarankan **mengetik id model manual** — kolom itu tersedia dan tidak membatasi gaya nama.
   - Pada profil **Gemini**, daftar yang tampil adalah `live ∪ cadangan`, jadi minimal berisi entri cadangan walau kunci tidak melist apa pun.
8. **Edit foto lewat gateway gagal dengan pesan bahwa gateway tidak menyediakan endpoint pengeditan gambar:**
   - Gateway menjawab 404/405 pada `POST ${baseUrl}/images/edits`. Ini bukan bug aplikasi: tanpa endpoint itu foto tidak bisa *diedit*, hanya bisa dibuat gambar baru. Minta operator gateway mengaktifkannya, atau pakai profil Gemini untuk fitur ini.
   - Pastikan juga endpoint gateway sudah ada di `ALLOWED_AI_BASE_URLS` (lihat poin 6) — kunci server hanya dikirim ke endpoint di allowlist itu.

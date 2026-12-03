# Panduan Penggunaan Klipflow Studio (Umum & Admin)

Panduan ini ditujukan bagi kreator konten, editor, maupun admin untuk menggunakan seluruh fitur **Klipflow Studio** secara efektif dalam satu dashboard.

---

## 1. Mengenal Tampilan Utama

Bilah navigasi atas memiliki 7 menu utama dan kontrol cepat:

| Menu / Kontrol | Fungsi |
| :--- | :--- |
| **Studio** | Ruang kerja utama: Pustaka Media (kiri), Kanvas Pratinjau (tengah), Inspector Properti (kanan), dan Timeline Multi-Trek (bawah). |
| **Editor Foto** | Editor foto manual (crop, warna, teks, ukuran) **tanpa kuota AI**, plus alat AI (ubah isi foto, hapus objek, ganti latar, perbesar resolusi), undo/redo & riwayat langkah, dan pengambilan frame video untuk cover. |
| **Transkrip & MP3** | Membuat transkrip otomatis dari video/MP3, memperbaiki ejaan, mengedit waktu & teks, serta menerjemahkan subtitle yang langsung mengalir ke timeline Studio. |
| **Momen AI** | Mencari potongan momen paling menarik dari transkrip lengkap dengan skor hook, saran crop, dan caption media sosial. |
| **Ekspor** | Merender hasil timeline menjadi file MP4 resolusi tinggi (`720p` s.d. `4K`) dan mengunggahnya ke Google Drive. |
| **Pengaturan** | Login akun Google, memantau kuota AI harian, memilih model AI aktif, mengatur tema terang/gelap, dan default studio. |
| **Admin** | *(Khusus Admin)* Mengatur batas server, menambah/mengedit profil model AI (Gemini & OpenAI-Compatible), dan mengelola pengguna. |
| **Pemilih Model AI (Bilah Atas)** | Memilih profil penyedia & model AI aktif secara langsung tanpa berpindah halaman. |
| **Suara AI** | Membuka asisten suara interaktif real-time untuk diskusi ide hook, pacing, dan subtitle. |
| **Masuk** | Login dengan akun Google agar preferensi model dan kuota harian tersimpan di cloud. |

---

## 2. Alur Kerja Edit Video di Tab `Studio`

### A. Mengelola Aset Media (Kolom Kiri)
1. **Unggah Media:** Seret & lepas (drag-and-drop) file **MP4, WebM, MOV, MKV, MP3, WAV, JPG, PNG, atau WebP** ke area unggah, atau klik untuk memilih file dari komputer (maksimal 250 MB/file).
2. **Impor dari Google Drive:** Klik tombol **Drive** di pojok kanan pustaka media, hubungkan akun Google Drive Anda, lalu pilih file untuk diimpor.
3. **Cari & Filter Aset:** Gunakan kotak pencarian atau tab filter (`Semua`, `Video`, `Audio`, `Gambar`, `Hasil`).

### B. Menyusun Timeline Multi-Trek (Bagian Bawah)
- **Menambahkan ke Timeline:** Klik ikon `+` pada kartu aset, atau **seret kartu aset langsung** dari Pustaka Media ke trek **Video V1** maupun **Musik A1**.
- **Batalkan / Ulangi Pengeditan (`Undo` / `Redo`):** Tombol **Undo** dan **Redo** di ujung kiri toolbar timeline (atau `Ctrl+Z` / `Ctrl+Shift+Z`, di macOS `Cmd+Z`) membatalkan dan mengulang **semua** pengeditan timeline: potong (satu titik maupun rentang), gabung, duplikat, hapus, atur urutan, trim durasi, filter & crop, transisi, sampai perubahan pada segmen subtitle T1.
  - Setiap aksi jadi satu langkah; menggeser slider (zoom/crop/filter) yang menghasilkan banyak perubahan dihitung sebagai **satu** langkah, bukan puluhan.
  - Riwayat menyimpan 100 langkah terakhir. Pengeditan baru setelah undo akan menghapus cabang redo.
  - Saat kursor berada di kolom teks/angka, `Ctrl+Z` tetap membatalkan ketikan di kolom itu. Keluar (sign out) mengosongkan riwayat.
- **Memotong Klip (`Potong`):** Geser playhead (garis biru penunjuk waktu) ke detik yang diinginkan pada klip terpilih, lalu klik **Potong**. Ini memotong di satu titik saja.
- **Potong Rentang Waktu (menandai bagian tertentu):** Untuk membuang atau mengambil bagian tertentu, tandai dulu **rentang** (dua detik: masuk dan keluar), lalu pilih aksi potongnya.
  - **Menandai rentang — pilih salah satu cara:**
    - Geser playhead ke detik awal, klik **Tandai Masuk** (atau tekan `I`); geser ke detik akhir, klik **Tandai Keluar** (atau tekan `O`).
    - **Shift + seret** di penggaris waktu untuk menyapu rentang dalam satu gerakan.
    - Setelah rentang muncul, ketik detiknya langsung di kolom **Masuk** / **Keluar** pada bilah *Rentang* (format `mm:ss.cs` atau detik polos, misal `12.5`). Tekan `Enter` untuk menerapkan, `Esc` untuk membatalkan ketikan.
    - Tepi rentang juga bisa **digeser** pada pita biru di penggaris untuk penyetelan halus.
  - **Aksi pada rentang** (bilah *Rentang* muncul otomatis setelah rentang ditandai):
    - **Bagi di Rentang** — memotong klip tepat di kedua tepi rentang tanpa membuang apa pun (klip jadi terpisah, isi tetap utuh).
    - **Buang Rentang** — menghapus bagian di dalam rentang lalu **merapatkan** sisa video (tanpa menyisakan celah kosong, seperti *ripple delete*).
    - **Sisakan Rentang** — menyisakan **hanya** bagian di dalam rentang dan membuang sisanya, dimulai dari detik `0` (cocok untuk mengambil satu potongan saja dari video panjang).
  - Rentang berlaku untuk seluruh trek (video, musik, dan subtitle T1 ikut tergeser agar teks tetap menempel pada ucapannya).
  - **Menghapus tanda rentang:** klik ikon `×` di toolbar atau tekan `Esc`.
- **Menggabungkan Klip (`Gabung`):** Tahan tombol `Shift` lalu klik dua atau lebih klip video untuk memilih secara selektif (atau langsung klik **Gabung** untuk menggabungkan klip video berurutan dengan transisi halus).
- **Memperpendek Durasi Klip (`-1s`):** Klik tombol `-1s` pada ujung klip video di timeline untuk memangkas durasi klip.
- **Mengubah Urutan Klip:** Seret klip ke posisi klip lain pada trek yang sama untuk menukar urutannya.
- **Duplikat & Hapus:** Pilih klip lalu klik **Duplikat** atau **Hapus**.
- **Menambah Teks / Judul Tanpa Transkrip (`Tambah Teks`):** Klik **Tambah Teks** di toolbar timeline — **tidak perlu transkrip atau video sumber**. Segmen teks baru (2 detik) langsung dibuat di posisi playhead pada trek **Teks T1** dan otomatis terpilih, dengan kursor sudah berada di kolom teks: langsung ketik, tekan `Enter`/`Esc` bila selesai.
  - Segmen teks yang baru dibuat tampil **kosong** (garis putus-putus + label *"Tulis teks…"*), jadi tidak ada kata contoh yang tanpa sengaja ikut terekspor.
  - Bilah **Teks** di bawah toolbar adalah editor untuk segmen yang sedang terpilih: isi teks, detik **Masuk**/**Keluar** (bisa diketik tepat, mis. `00:12.50`), durasi, tombol **Hapus**, dan tombol tutup.
  - Teks manual **tidak ikut terhapus** saat video sumbernya dikeluarkan dari timeline atau saat Anda melakukan transkrip ulang — ia bukan milik video mana pun.
  - Teks tampil di kanvas selama **tombol Subtitle** di kanvas aktif; bila trek sedang disembunyikan, bilah Teks menampilkan tombol **Aktifkan** sebagai peringatan. Agar ikut terbakar ke dalam MP4, centang **Tanamkan subtitle** di tab **Ekspor**.
- **Trek Teks (`T1`):** Menampilkan teks/subtitle aktif — baik hasil transkrip maupun teks yang Anda tulis sendiri. Klik salah satu segmen untuk melompat ke detik tersebut. Segmennya dapat diatur langsung dengan **drag** tanpa pindah tab:
  - **Geser isi segmen** ke kiri/kanan untuk memindahkan detiknya (durasi tetap sama).
  - **Geser tepi kiri** untuk mengubah detik **mulai**, **geser tepi kanan** untuk mengubah detik **selesai**; hasilnya dibulatkan ke 1/20 detik.
  - Saat digeser, bacaan `00:12.35 → 00:18.90 · 6.55 dtk` muncul di kanan atas timeline, jadi detik tujuan terlihat tepat saat digeser.
  - **Hapus:** saat segmen sedang digeser, tombol merah **Tarik ke sini untuk hapus** muncul di kanan atas — lepaskan segmen di atasnya untuk membuangnya. Alternatif: pilih segmen lalu tekan tombol `Delete`/`Backspace`.
  - Perubahan langsung berlaku pada subtitle di kanvas pratinjau dan pada hasil ekspor.

### C. Kanvas Pratinjau & Crop Fokus (Tengah)
- **Kontrol Putar:** Gunakan tombol **Putar/Jeda**, **Mundur 1 detik**, **Maju 1 detik**, atau klik penggaris waktu pada timeline.
- **Rasio Layar:** Pilih `9:16` (Reels/TikTok/Shorts), `16:9` (YouTube), `1:1` (Feed Persegi), atau `Asli`.
- **Titik Fokus Crop:** Aktifkan tombol **Fokus**, lalu **klik atau seret langsung di atas kanvas video** untuk menentukan titik pusat crop (sangat berguna saat mengubah video lanskap `16:9` menjadi vertikal `9:16`).
- **Tampilkan Subtitle:** Klik tombol **Subtitle** untuk meninjau teks subtitle langsung di atas video.

### D. Inspector Kanan (`Crop & Filter`, `Audio & Efek`, `Audit AI`)
1. **Crop & Filter:**
   - Pilih mode **Crop Penuh** atau **Fit Blur Latar**.
   - Atur slider **Zoom Pembesaran**, **Fokus Horizontal (X)**, dan **Fokus Vertikal (Y)**.
   - Pilih preset filter real-time (*Normal*, *Cinematic*, *Vivid*, *Warm*, *Mono*, *Noir*, *Soft*) atau sesuaikan **Kecerahan**, **Kontras**, **Saturasi**, **Kehangatan**, **Blur Lensa**, dan **Vignette**. Klik **Terapkan ke semua** jika ingin menyamakan warna seluruh klip video.
2. **Audio & Efek:**
   - Pilih **Transisi Masuk Klip** (*Crossfade Halus*, *Fade Hitam*, *Geser Kiri/Kanan*, *Wipe Sapuan*, *Zoom Halus*) dan atur durasi transisinya.
   - Atur **Level Volume** klip atau klik **Bisukan**.
   - Atur **Suara Asli Video Saat Ada Musik Latar** (*Campur*, *Kecil 15%*, atau *Bisukan*).
   - **Sulih Suara / Dubbing AI:** Tulis narasi (atau biarkan kosong untuk membaca teks transkrip), pilih suara (*Kore*, *Puck*, *Charon*, dll.) dan gaya bicara, lalu klik **Buat Dubbing & Tambah ke Trek**.
3. **Audit AI:**
   - Pilih model AI yang diinginkan, lalu klik **Jalankan Audit Kreatif AI** untuk mendapatkan evaluasi hook 3 detik pertama, pencahayaan, ritme potongan, dan saran musik latar.

---

## 3. Transkrip Video/MP3 (`Transkrip & MP3`)

1. **Pilih Model AI** di bagian atas panel jika ingin mengganti model yang dipakai.
2. Pilih **Sumber Video atau Audio MP3** dan **Bahasa Asli** (*Indonesia*, *Inggris*, *Melayu*, atau *Deteksi Otomatis*).
3. Klik **Transkrip AI** untuk membuat segmen transkrip berwaktu secara otomatis.
4. Klik **Perbaiki Otomatis** untuk merapikan ejaan, huruf kapital, tanda baca, dan istilah teknis (Anda dapat menambahkan *Petunjuk Konteks Istilah* agar hasilnya makin akurat).
5. **Edit Manual:** Ubah detik mulai/selesai atau ketik perbaikan teks langsung di setiap kartu segmen, atau klik **Tambah Segmen**. Klik ikon putar di kartu segmen untuk mengecek hasilnya di kanvas Studio.
6. **Terjemahan & Unduh Subtitle:** Pilih bahasa tujuan lalu klik **Terjemahkan**, centang *Tampilkan teks terjemahan* jika ingin memakai hasil terjemahan, atau unduh file `.SRT` / `.VTT`.

> **Membuat video dari audio/gambar?** Tidak ada lagi panel terpisah untuk itu — cukup lakukan di tab `Studio`: masukkan **audio MP3/WAV ke trek Musik A1**, tambahkan **gambar ke trek Video V1** (durasi tampilnya digeser langsung di timeline), lalu jalankan **Ekspor**. Subtitle dari transkrip ikut terbakar otomatis bila opsi *Tanamkan subtitle* dicentang. Hasilnya sama dengan konversi MP3 ke video, dan langsung bisa dipakai bersama klip video lain.

---

## 4. Mencari Klip Potensial di `Momen AI`

1. Pilih **Model AI**, **Video Sumber**, **Kategori Konten** (*Podcast*, *Edukasi*, *Ceramah*, *Opini*, *Gaming*, *Musik*, *Hiburan*, atau *Otomatis*), jumlah klip, rentang durasi (min/maks detik), dan skor minimal.
2. Klik **Temukan Momen AI**.
3. Pada setiap kartu hasil:
   - Klik **Pratinjau** untuk memutar momen tersebut langsung dari video sumber tanpa harus memuatnya ke timeline. Jendela pratinjau menampilkan frame `9:16` sesuai saran crop (tombol **Asli** untuk melihat frame penuh), kontrol putar/jeda, ulang, **Ulangi** (loop), dan scrub bar. Putar hanya berjalan pada rentang detik momen tersebut.
   - Klik **Muat ke Timeline Studio** untuk langsung mengedit satu momen tersebut dengan rasio vertikal `9:16` dan crop fokus otomatis.
   - Centang beberapa momen lalu klik **Gabung Momen ke Timeline** untuk menyusun kompilasi berurutan lengkap dengan transisi *crossfade*.
   - Klik **Salin Caption** untuk menyalin judul dan caption siap unggah.

---

## 5. Editor Foto (`Editor Foto`)

Satu tab, dua cara mengedit: **Manual** (diproses di browser Anda sendiri — gratis, tanpa kuota, hasilnya bisa disimpan sebagai berkas gambar biasa) dan **AI** (memakai model gambar Gemini untuk mengubah isi foto). Keduanya berbagi satu riwayat, jadi Anda bisa mengombinasikannya: crop & atur warna dulu, lalu minta AI mengganti latar.

### A. Menyiapkan Foto (Panel Kiri)

- **Unggah** foto dari komputer (PNG, JPEG, atau WebP), atau
- Pilih foto yang sudah ada di **Pustaka Foto** (termasuk hasil simpan/editan sebelumnya), atau
- **Ambil Frame dari Video**: pilih video, geser slider — **pratinjau frame tampil langsung** sehingga Anda tahu persis frame mana yang akan diambil — lalu klik **Ambil Frame Ini (HD)**. Pengambilan frame **tidak memakai kuota AI** (hanya FFmpeg di server); pratinjaunya juga tidak, karena digambar oleh browser.

### B. Edit Manual (Tab `Manual` — tanpa kuota AI)

- **Posisi & Ukuran**: putar 90° kiri/kanan, cermin horizontal, balik vertikal, dan **Luruskan** (`-45°`…`45°`).
- **Crop & Zoom — semua langsung di pratinjau.** Klik **Atur di foto** (atau langsung pilih salah satu **Rasio**: `Asli`, `1:1`, `4:5`, `3:4`, `2:3`, `9:16`, `16:9`, `3:2`, `21:9`) untuk masuk **Mode Crop**. Di mode ini pratinjau menampilkan foto utuh dengan bingkai yang bisa dimanipulasi:
  - **Seret sudut bingkai** untuk mengubah ukuran (sisi seberangnya tetap di tempat, rasio terjaga).
  - **Seret bagian tengah bingkai** untuk menggeser area crop.
  - **Scroll** di atas foto untuk zoom in/out — titik di bawah kursor tidak bergeser.
  - Area di luar bingkai diredupkan dan ada panduan sepertiga bidang.
  - Klik **Selesai** bila sudah pas. **Reset crop** mengembalikan tampilan penuh.
- **Preset Warna**: 11 tampilan siap pakai — Sinematik, Cerah Hidup, Hangat, Dingin, Hitam Putih, Noir, Lembut, Tajam (HD), Pudar, Dramatis, dan Tanpa. Preset *Sinematik*, *Noir*, dll. sama persis dengan preset filter di timeline, jadi foto dan video bisa tampil seragam.
- **Penyesuaian**: Kecerahan, Kontras, Saturasi, Suhu warna (hangat/dingin), Hue, Hitam putih, Sepia, **Pertajam**, Blur, Vignette, dan **Grain** (butiran film).
- **Teks & Judul — bisa diseret bebas.** Tulis judul/caption (boleh beberapa baris), lalu **seret teksnya langsung pada foto** untuk menempatkannya; garis bantu muncul saat posisinya tepat di tengah atau sepertiga bidang, dan teks otomatis menempel (snap) ke sana. **Klik dua kali** pada teks di foto untuk langsung mengetik. **Posisi cepat** (Tengah, Atas, Bawah, Kiri, Kanan) dan slider **Posisi horizontal/vertikal** tersedia bila ingin angka pasti.
  - **Gaya teks**: **7 jenis font** (Poppins, Plus Jakarta Sans, JetBrains Mono, Sans Sistem, Serif/Georgia, Impact, Courier), **ketebalan** (Normal, Semi, Tebal, Sangat), **Miring**, **HURUF BESAR SEMUA**, **Garis luar** (outline gelap agar teks terbaca di foto terang), **Bayangan**, **Jarak baris**, **Ukuran**, **Warna**, dan **Perataan** (kiri/tengah/kanan).
- **Hasil Simpan**: pilih ukuran (`Sesuai potongan`, `HD 720`, `Full HD 1080`, `2K`, `4K`) dan format (`JPEG` dengan pengatur kualitas, atau `PNG`). Ukuran hasil dalam piksel ditampilkan tepat di bawahnya.

### C. Edit dengan AI (Tab `AI`)

Tab ini bekerja dengan **dua jenis profil AI**, jadi Anda tidak perlu berpindah profil:

- **Profil Gemini** — memakai model gambar Gemini (keluarga `nano-banana` / `*-image`) lewat `generateContent`.
- **Profil OpenAI-compatible** — memakai model gambar gateway Anda (mis. `seedream-3.0`, `flux-pro`) lewat endpoint standar `/images/edits`. **Syaratnya gateway benar-benar menyediakan `/images/edits`**; bila tidak, aplikasi mengatakannya terus terang — aplikasi **tidak** akan diam-diam membuat gambar baru, karena hasilnya bukan editan dari foto Anda.

- **Memilih model**: dropdown **Model gambar** menampilkan gabungan model yang dilaporkan penyedia Anda dan daftar cadangan bawaan aplikasi. Entri cadangan (yang tidak dilaporkan kunci/gateway Anda) diberi label `(cadangan)`. Bila model yang Anda inginkan tidak ada di dropdown, **ketik id-nya** di kolom di bawah dropdown lalu klik **Pakai** (mis. `nano-banana-2.0` atau `sd-3.5-turbo`) — pada profil OpenAI-compatible, penamaan model sepenuhnya milik gateway Anda, jadi tidak ada pemeriksaan "harus bergaya model gambar".

- **Edit Bebas** — ubah foto sesuai instruksi teks (mis. *"buat pencahayaan lebih hangat dan sinematik"*). Tersedia tombol contoh untuk mengisi instruksi cepat.
- **Hapus Objek** — coret objek/orang pada foto dengan kuas (atur ketebalan), lalu jalankan.
- **Ganti Latar** — tuliskan latar yang diinginkan (mis. *"latar studio putih bersih"*).
- **Perbesar & Tajamkan** — naikkan resolusi (`x2`/`x4`) **tanpa mengubah isi foto**; memakai upscaler khusus bila tersedia.
- Atur **Ukuran keluaran** (`1K`/`2K`/`4K`) — semakin besar, semakin besar pemakaian token.

> **Penting:** sebelum AI bekerja, tampilan foto Anda **disimpan otomatis lebih dulu** (crop, warna, dan teks ikut terbawa), lalu AI mengedit hasil simpan itu. Jadi apa yang Anda lihat di kanvas adalah apa yang diproses AI — dan langkah penyimpanan ini pun bisa di-undo.

### D. Undo/Redo & Riwayat

- **Undo/Redo**: tombol **Undo**/**Redo** di atas kanvas, atau `Ctrl+Z` / `Ctrl+Shift+Z` (juga `Ctrl+Y`). Berlaku untuk **semua** langkah: geser slider, crop, preset, penyimpanan otomatis sebelum AI, maupun hasil AI. Satu kali geser slider dihitung **satu** langkah, dan jumlah langkah tampil di samping tombol.
- **Riwayat Edit**: strip di bawah kanvas menampilkan tiap langkah beserta thumbnail foto pada langkah itu. **Klik salah satu untuk kembali ke langkah tersebut** (langkah setelahnya tetap bisa di-redo).
- **Tahan: asli**: tahan tombol ini untuk melihat foto asli tanpa editan apa pun, lalu lepaskan untuk kembali.
- **Reset**: menghapus semua editan manual dan kembali ke foto sumber.

### E. Menyimpan Hasil

- **Simpan Foto (tanpa AI)** — merender hasil edit dan menyimpannya ke Pustaka Media sebagai gambar biasa. Tidak memakai kuota AI sama sekali.
- **Kirim ke Timeline** — hasil edit langsung menjadi klip di trek video `V1` Studio (durasi bawaan 5 detik, bisa diatur seperti klip gambar lain).
- **Unduh** — menyimpan berkas ke perangkat sesuai format & ukuran yang dipilih (mis. JPEG 1080×1920 untuk story, atau PNG 4K).
- Draf editan Anda **tersimpan otomatis di browser**, jadi tidak hilang bila berpindah tab atau memuat ulang halaman.

**Catatan kuota:** hanya tab `AI` yang memakai kuota token & tugas harian (perkiraan biaya tampil di bawah tombol jalankan: ±1.600–5.850 token tergantung mode dan ukuran keluaran). Seluruh tab `Manual`, pengambilan frame, serta semua penyimpanan/unduhan **tidak** memakai kuota.

---

## 6. Ekspor Resolusi Tinggi (`Ekspor`)

1. Pilih **Resolusi** (`720p HD`, `1080p Full HD`, `1440p QHD`, atau `2160p 4K UHD`), **Rasio**, **Mode** (`Crop` / `Fit`), dan **FPS** (`24`, `30`, `60`).
2. Atur **Kualitas Kompresi (CRF)** (nilai lebih kecil = gambar lebih tajam & ukuran file lebih besar; nilai `18–20` ideal untuk keseimbangan kualitas dan ukuran), **Preset Kecepatan**, dan **Bitrate Audio**.
3. Centang **Sertakan subtitle** jika ingin menanamkan teks subtitle ke dalam video MP4.
4. Klik **Ekspor Timeline ke MP4**. Setelah selesai, Anda dapat memutar pratinjau hasil, mengunduh file MP4 ke perangkat, atau langsung mengunggahnya ke Google Drive.

---

## 7. Akun Pengguna & Pemilihan Model AI (`Pengaturan`)

- **Masuk Akun Google:** Klik **Masuk** di bilah atas atau **Masuk dengan Google** di tab `Pengaturan` untuk menyimpan pilihan model AI ke profil Anda serta memantau sisa kuota tugas AI dan token harian.
- **Memilih Model AI:** Pengguna dapat memilih penyedia dan model yang tersedia pada dropdown **Model AI Aktif** di bilah atas, halaman `Pengaturan`, `Transkrip & MP3`, `Momen AI`, maupun tab `Audit AI`.

---

## 8. Panduan Panel `Admin`

Halaman `Admin` digunakan oleh administrator aplikasi (akun root default atau pengguna yang dipromosikan menjadi `admin`) untuk:

1. **Memantau Status Secret Server:** Melihat apakah `GEMINI_API_KEY`, `OPENAI_API_KEY`, dan `CUSTOM_AI_API_KEY` sudah terpasang di server/Secrets. *(Kunci API asli tidak pernah diinput melalui browser demi keamanan.)*
2. **Mengatur Batas Server & Kuota Bawaan:** Menentukan jumlah worker paralel maksimal, batas job per user, kuota token/hari, kuota proses AI/hari, serta profil AI bawaan untuk pengguna baru.
3. **Mengelola Profil Penyedia & Model AI:**
   - Klik **Buat Profil Baru** atau **Ubah** pada profil yang ada.
   - Pilih jenis provider: **Gemini (Google GenAI SDK)** atau **OpenAI-Compatible Endpoint (`/v1`)**.
   - Untuk endpoint OpenAI-compatible (misalnya OpenAI, OpenRouter, Groq, DeepSeek, atau gateway HTTPS lain), masukkan **Base URL Endpoint (wajib HTTPS)** dan pilih **Referensi Secret Server** (`OPENAI_API_KEY`, `CUSTOM_AI_API_KEY`, atau `NONE`).
   - Klik **Muat Daftar Model** untuk mengambil daftar model langsung dari endpoint, pilih model utama, centang kapabilitas (*Vision* / *Audio*), aktifkan profil, lalu klik **Simpan Profil AI**.
4. **Manajemen Pengguna:** Mencari pengguna berdasarkan nama/email, mengubah peran (`User` / `Admin`), menyesuaikan kuota harian khusus per pengguna (**Atur Kuota**), atau mengaktifkan/menonaktifkan akses pengguna (**Aktifkan / Nonaktifkan**).

# HeraAi — Chrome Yan Panel'de özel yapay zekâ asistanı

> English: [README.md](./README.md)

**Anahtarın olan bütün modeller, okuduğun sayfanın yanındaki panelde.**

HeraAi Chrome Yan Panel'de yaşar. Gemini ve OpenRouter Free ile sohbet eder, Tavily ile web araştırması yapar, ekrandan bir alan kırpar, dosya ekler ve sesli girdi alır. API anahtarları cihazda şifreli bir IndexedDB kasasında tutulur. İsteğe bağlı Google girişi, uçtan uca şifrelenmiş verileri Firebase/Firestore üzerinden eşitler.

![HeraAi · Sohbet (İngilizce arayüz)](./docs/screenshots/00-main-chat.png)

---

## İçindekiler

- [Ne yapar](#ne-yapar)
- [Ekranlar, tek tek](#ekranlar-tek-tek)
  - [1. Sohbet](#1-sohbet)
  - [2. Kurulum — API anahtarları](#2-kurulum--api-anahtarları)
  - [3. Ana ekran ve menü](#3-ana-ekran-ve-menü)
  - [4. Model seçici](#4-model-seçici)
  - [5. Genel ayarlar](#5-genel-ayarlar)
- [Kurulum](#kaynaktan-derleme)
- [Sağlayıcılar ve modeller](#sağlayıcılar-ve-modeller)
- [Anahtar yönetimi](#anahtar-yönetimi)
- [Gizlilik ve isteğe bağlı bulut](#gizlilik-ve-isteğe-bağlı-bulut)
- [Kaynaktan derleme](#kaynaktan-derleme)
- [Bilinen sınırlar](#bilinen-sınırlar)
- [Lisans](#lisans)

---

## Ne yapar

| Yetenek | Ayrıntı |
|---|---|
| **Yan panel** | okuduğun sayfanın yanında açık kalır; sayfayı kapatmaz |
| **İki sağlayıcı** | Gemini (4 model), OpenRouter Free (2 model) |
| **Akan sohbet** | Gemini ve OpenRouter'da SSE |
| **Geçmiş araçları** | sohbet etiketleri, otomatik temizleme (kapalı / 7 / 30 / 90 gün, yıldızlı sohbetler korunur), arama |
| **Görsel girdi** | görseller ve PDF sayfaları satır içi, ayrıca ekran alanı yakalama |
| **URL Context** | herkese açık bir sayfayı kazımak yerine doğrudan okur |
| **Tavily yedeği** | URL Context sayfaya ulaşamadığında web arama ve sayfa çıkarma |
| **Anahtar rotasyonu** | ana anahtar veya dengeli rotasyon; otomatik geçiş, dinlenme ve yeniden deneme saati |
| **Model kataloğu** | dört Gemini ve iki Nemotron modeli arasından seçim yap |
| **Rol profilleri** | Ayarlar içinde tek tıkla sistem komutu: Dengeli, Kod Uzmanı, Finans Analisti, Özetçi, Editör |
| **Bağlam sayacı** | yazı kutusunun altında 250.000 token bütçesine karşı canlı tahmin |
| **Yerel kasa** | anahtarlar cihazda IndexedDB içinde şifreli |
| **İsteğe bağlı eşitleme** | Google girişi, uçtan uca şifreli, Firebase/Firestore üzerinden |
| **Arayüz** | 13 dil, açık / koyu / sistem |

---

## Ekranlar, tek tek

### 1. Sohbet

![HeraAi · Sohbet (İngilizce arayüz)](./docs/screenshots/00-main-chat.png)

Ana yüzey, yan panel boyutuna göre.

- **Başlık** — oturum adı, yeniden adlandırma, sohbet içinde arama, Markdown olarak dışa aktarma, bütün sohbeti kopyalama, tam sayfada açma, yeni sohbet ve *daha fazla* menüsü.
- **Karşılama** — `Merhaba, nasıl yardımcı olabilirim?` ve dört başlangıç kartı: **Çevir**, **Özetle**, **Ekrandan seç** (alan kırp ve sor), **Dosya ekle** (görsel, PDF, belge veya metin). Web araştırması artık karşılama kartı değil.
- **Yazı alanı** — mesaj kutusu ve ekleme, sesli giriş, ekrandan alan seçme, ekli görselden OCR, seçileni çevirme, web araması aç/kapa düğmesi (varsayılan açık) ve gönderme araçları.
- **Alt çubuk** — etkin model rozeti (`Gemini 3.5 Flash Lite`, `GEMINI` etiketiyle), 250.000 token bütçesine karşı bağlam sayacı ve yapay zekânın hata yapabileceği, önemli bilgilerin kontrol edilmesi gerektiği notu.

Panel bilerek dar: tek sütun, tek yazı alanı, yer için yarışan yan çubuk yok.

### 2. Kurulum — API anahtarları

![Kurulum · API anahtarları (İngilizce arayüz)](./docs/screenshots/01-setup-api.png)

İlk açılış anahtar ister, sağlayıcı başına bir satır: **Gemini**, **OpenRouter**, **Tavily arama**.

Her satır kaç anahtar kayıtlı olduğunu gösterir (ekleyene kadar `0`) ve sağlayıcı başına birden çok anahtar kabul eder. `Kaydet ve Devam Et` kaydeder ve devam eder.

Bu adım tamamlanmadan hiçbir şey çalışmaz — uygulama yanında anahtar taşımaz ve başkasının hesabı üzerinden aracılık yapmaz.

### 3. Ana ekran ve menü

![Ana ekran ve menü (İngilizce arayüz)](./docs/screenshots/02-main-screen-menu.png)

Başlıktan açılan *daha fazla* menüsü:

| Öğe | Ne yapar |
|---|---|
| **Yeni Sohbet** | yeni oturum başlatır |
| **Geçmiş** | sohbet geçmişi katmanı |
| **İçe Aktar** / **Dışa Aktar** | sohbet alır veya verir |
| **İstatistik** | kullanım istatistikleri |
| **Yama Notları** | sürüm notları |
| **Ayarlar** | ayar paneli |
| **Temizle** | onaylı toplu silme |

### 4. Model seçici

![Model seçici (İngilizce arayüz)](./docs/screenshots/03-model-picker.png)

Alttaki rozet seçiciyi açar. Tüm modeller sağlayıcı renk noktası ve görsel kabul edip etmediğini gösteren kamera simgesiyle düz bir listede görünür.

Model seçmek sonraki mesaj için etkin sağlayıcıyı değiştirir. Gemini 3.5 Flash Lite, 3.6 Flash, 4 Hydrogen ve Helium modellerini sunar — hepsi görsel ve PDF sayfası kabul eder. OpenRouter metin için Nemotron 3.5 Lightning ve Super VL modellerini sunar. Görselleri yalnız Super VL kabul eder.

### 5. Genel ayarlar

![Genel ayarlar (İngilizce arayüz)](./docs/screenshots/05-general-settings.png)

- **API anahtarı kullanım biçimi** — `Ana anahtarları kullan` veya `Anahtarları sırayla kullan`.
- **Görünüm** — `Sistem Varsayılanı`, `Açık Tema`, `Koyu Tema`, ayrıca vurgu rengi seçici.
- **Dil** — tüm arayüz için 13 dil.
- **Kaynakları göster** — araştırma cevabının kaynak kartlarını gösterip göstermeyeceği.
- **Otomatik geçmiş temizleme** — kapalı, 7, 30 veya 90 gün; bu süreden uzun süre kullanılmayan yıldızsız sohbetler otomatik silinir, yıldızlı sohbetler her zaman korunur.
- **Sistem komutu** — her konuşmayla gönderilen temel talimat (varsayılan boş; kendin yazarsın). Düzenlemek asistanın senin hesabındaki varsayılan davranışını değiştirir, başkasınınkini değil. Hızlı rol profilleri (Dengeli, Kod Uzmanı, Finans Analisti, Özetçi, Editör) tek tıkla doldurur.

`Kaydet ve Devam Et` değişiklikleri uygular.

---

## Sağlayıcılar ve modeller

| Sağlayıcı | Modeller | Akış | Görsel |
|---|---|---|---|
| **Gemini** | 4 (3.5 Flash Lite → Gemini Helium) | SSE | evet, görsel ve PDF sayfası |
| **OpenRouter Free** | 2 | SSE | evet, seçili modeller |

Ayrıca **Tavily**: URL Context bir sayfaya ulaşamadığında web arama ve sayfa çıkarma.

## Anahtar yönetimi

- Anahtarlar cihazda **şifreli IndexedDB kasasında** durur.
- Sağlayıcı başına birden çok anahtar desteklenir.
- **Ana anahtar modu** her zaman ilkini kullanır. **Rotasyon modu** listeyi gezer, böylece bir anahtarın kotası oturumu tıkamaz.
- Hata veren anahtar görünür bir geri sayımla dinlenmeye alınır; sıradaki devralır.
- Bir kez başarısız olan istek sessizce ücretli bir yola tekrar gönderilmez.

## Gizlilik ve isteğe bağlı bulut

- Anahtar ekleyene kadar hiçbir yere istek gitmez. Gömülü anahtar yok, aracı hesap yok.
- Varsayılan kurulumda sohbetler ve anahtarlar cihazda kalır.
- **Google girişi isteğe bağlıdır.** Açıldığında uçtan uca şifrelenmiş veri Firebase/Firestore üzerinden eşitlenir — sunucu şifreli metni saklar, düz sohbetlerini değil.
- Ekran kırpmaları ve dosyalar yalnız o mesaj için seçtiğin sağlayıcıya gönderilir.

## Kaynaktan derleme

```powershell
npm install
npm run build          # dist/ altına üretim derlemesi
npm run package        # derleme + mağaza için uzantı zip'i
```

Sonra derlenen klasörü paketsiz uzantı olarak yükle:

1. `chrome://extensions` → **Geliştirici modu**nu aç.
2. `Paketsiz yükle` → `dist/` klasörünü seç.
3. Yan paneli araç çubuğundan aç.

Testler:

```powershell
npx vitest run
```

## Bilinen sınırlar

- Ücretsiz modeller hız sınırlıdır ve kullanılabilirlikleri değişir; katalog bir anlık görüntüdür, vaat değil.
- İsteğe bağlı bulut canlı bir Firebase projesi ister; ücretsiz katmanın ötesi için faturalandırma gerekir. Yerel yol ikisini de istemez.
- Eşitleme uçtan uca şifreli olduğu için kaybolan bir parola sunucu tarafından kurtarılamaz.

## Lisans

MIT — bkz. [LICENSE](./LICENSE).

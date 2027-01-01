# 🎤 Karaoke Music Box Gia Đình (LAN & Cloud Online)

Ứng dụng Web Karaoke kiểu Music Box chạy được cả **tại nhà (Wi-Fi nội bộ)** lẫn **deploy miễn phí online trên Render.com** (không cần bật máy tính khi hát):
- **TV TCL 55C6KS (Google TV)** & **TV LG (webOS)**: phát video karaoke YouTube toàn màn hình, chế độ Siêu Nhẹ chống lag cho Android TV, tự động chuyển bài tiếp theo, tự đổi bản karaoke khác khi dính lỗi bản quyền 150.
- **Điện thoại cả nhà (iPhone & Android)**: quét mã QR trên TV để chọn bài, ưu tiên lên đầu, điều khiển âm lượng/tua/đổi bản/qua bài, lưu Yêu thích bền vững, và bắn hiệu ứng vỗ tay/thả tim lên TV.
- **Tách phòng riêng (`?room=...`)**: dùng song song được cho nhiều TV (ví dụ phòng khách & phòng ngủ) và bảo mật riêng tư khi đưa lên mạng.

---

## Cách 1: Deploy Miễn Phí Online trên Render.com (Không cần bật PC khi hát!)

Dự án đã được đóng gói sẵn file **`render.yaml`** và bản nén siêu nhẹ **`family-karaoke-box-cloud.zip`**.

### Bước 1: Đưa code lên GitHub (miễn phí, mất 1 phút)
1. Đăng nhập [github.com](https://github.com) → bấm **`+`** → **New repository** (đặt tên ví dụ `karaoke-gia-dinh`, chọn Public hoặc Private đều được) → bấm **Create repository**.
2. Bấm dòng **"uploading an existing file"** → giải nén file `family-karaoke-box-cloud.zip` rồi kéo thả toàn bộ file/thư mục bên trong (`package.json`, `render.yaml`, `server.js`, `public/`, ...) vào và bấm **Commit changes**.

### Bước 2: Deploy miễn phí trên Render.com (0 đồng, không cần thẻ ngân hàng)
1. Vào [render.com](https://render.com) → Đăng nhập bằng tài khoản **GitHub**.
2. Bấm **New +** → chọn **Blueprint** (hoặc **Web Service**) → chọn repository `karaoke-gia-dinh` vừa tạo → bấm **Apply / Deploy** (Render sẽ tự đọc cấu hình Free từ `render.yaml`).
3. Chờ ~1–2 phút, bạn sẽ nhận được đường link cố định dạng:
   `https://family-karaoke-box-xxxx.onrender.com`

### Bước 3: Mở trên TV TCL / TV LG
* Mở trình duyệt trên TV (BrowseHere / TV Bro trên TCL, hoặc trình duyệt mặc định trên LG), nhập link Render vừa tạo rồi lưu thành **Bookmark / Trang chủ**.
* Mỗi chiếc TV tự tạo một **mã phòng riêng cố định** (hoặc bạn có thể đặt tên dễ nhớ như `https://ten-app.onrender.com/tv?room=phongkhach`).
* Cả nhà chỉ cần quét mã QR trên TV là hát ngay mà **không cần mở máy tính**!

### (Khuyên dùng thêm) Gắn YouTube API Key miễn phí trên Render
Để tìm kiếm YouTube từ server đám mây luôn nhanh và lọc sẵn video cho phép nhúng (giảm lỗi 150):
1. Vào [console.cloud.google.com](https://console.cloud.google.com) → tạo Project miễn phí → bật **YouTube Data API v3** → tạo **API Key**.
2. Vào Render Dashboard → mục **Environment** → thêm biến `YOUTUBE_API_KEY` = khóa vừa tạo → bấm **Save Changes**.

---

## Cách 2: Chạy nội bộ tại nhà trên máy tính Windows (1 chạm)
1. Nhấp đúp **`Bat-Karaoke.bat`** (đã tích hợp sẵn Node.js riêng).
2. Nếu Windows Firewall hỏi quyền mạng, bấm **Allow** cho *Private networks*.
3. Trên TV TCL / LG gõ địa chỉ ngắn hiển thị trong cửa sổ (ví dụ `192.168.1.56`).

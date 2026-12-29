# Hoancong_HongHa

Ứng dụng chia sẻ màn hình PC sắc nét và gọi thoại nhóm trực tiếp qua đường link — **không cần tài khoản Google, không cần đăng nhập**.

## Đưa lên link công khai miễn phí (không cần đăng nhập Google)

Vì ứng dụng dùng WebSocket để kết nối phòng trực tiếp, hãy chạy trên nền tảng hỗ trợ server Node.js như **Render** hoặc **Railway** (không dùng Vercel).

### Cách 1: Render (có gói miễn phí)
1. Bấm nút **GitHub** trong AI Studio để đẩy mã nguồn này lên kho GitHub của bạn.
2. Đăng nhập [render.com](https://render.com) → chọn **New + → Blueprint**.
3. Chọn kho GitHub vừa tạo (Render sẽ tự đọc file `render.yaml`) → bấm **Apply**.
4. Chờ vài phút sẽ có link công khai dạng `https://ronet-screen-share.onrender.com`. Gửi link này cho bạn bè trên PC hoặc điện thoại mở lên là vào phòng ngay.

### Cách 2: Railway / Fly.io / VPS (Docker)
Dự án đã có sẵn `Dockerfile` dùng Node 22. Chỉ cần kết nối kho GitHub vào **Railway** (tự động build và cấp link `https://...up.railway.app`) hoặc chạy trực tiếp:

```bash
docker build -t ronet .
docker run -p 3000:3000 ronet
```

## Chạy trên máy cá nhân (Local)

```bash
npm install
npm run build
NODE_ENV=production node server.ts
```

Mở trình duyệt tại `http://localhost:3000`.

## Biến môi trường tùy chọn

Nếu dùng ở một số mạng công ty / 4G bị chặn kết nối P2P trực tiếp (NAT chặt), bạn có thể thêm biến môi trường TURN server (xem `.env.example`):

- `TURN_URLS`
- `TURN_USERNAME`
- `TURN_CREDENTIAL`

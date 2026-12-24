# Edit Video

Ứng dụng dựng video cho Windows 64-bit, tác giả **hlm**.

## Tải và sử dụng

1. Vào [Releases](https://github.com/destroy247/edit-video/releases/latest) và tải **Edit-Video-Windows-x64.zip**.
2. Giải nén toàn bộ vào thư mục có quyền ghi, rồi chạy **Edit Video.exe**. Giữ nguyên các thư mục đi kèm. Cần Microsoft Edge WebView2 Runtime.
3. Để dùng giọng đọc và nhận dạng phụ đề, chạy **Cai-AI.cmd** một lần trong thư mục đã giải nén. Lần cài cần Internet và vài GB dung lượng trống. Cài xong hãy mở lại ứng dụng.

Tệp **Edit-Video.exe** rời dành cho người đã có đủ bộ chạy cùng phiên bản. Đổi tên thành **Edit Video.exe** và đặt cạnh server.js. Khi cài mới hãy dùng ZIP.

## Tính năng

- Dựng nhiều lớp, cắt ghép video và ảnh, chèn nhạc, chữ, GIF, chuyển cảnh, keyframe và chỉnh màu.
- Xuất MP4 đến 4K 60 FPS. Tự chọn Intel Quick Sync, NVIDIA NVENC, AMD AMF hoặc CPU tùy máy.
- VieNeu-TTS v3 Turbo tạo giọng đọc tiếng Việt. Whisper Base nhận dạng lời nói, sửa phụ đề và xuất SRT.
- Dữ liệu dự án lưu trong thư mục profile của WebView2. Video xuất nằm trong output. Sao lưu trước khi thay đổi thư mục cài đặt.

## Nhập SRT và lồng tiếng

1. Mở **Giọng đọc & SRT**. Chọn tệp SRT hoặc kéo thả một tệp vào Timeline Pro. Chọn thời gian tính từ đầu dự án hoặc từ vị trí con trỏ. Nhập phụ đề gốc không cần AI.
2. Chọn ngôn ngữ gốc, ngôn ngữ đích và tùy chọn song ngữ. Muốn tạo giọng Việt, chọn nguồn hoặc đích là tiếng Việt, đánh dấu **Tạo giọng Việt theo thời gian SRT** rồi chọn giọng VieNeu.
3. Nhấn **Chèn vào timeline**. Có thể chọn **Phụ đề trên timeline** để dịch hoặc lồng tiếng sau khi sửa nội dung. Nếu muốn thay giọng cũ, hãy xóa đoạn lời đọc cũ trước khi tạo lại.
4. Tải SRT hoặc xuất MP4. Lời đọc sử dụng mốc của từng mục. Nếu một câu cần tăng tốc hơn 3 lần, ứng dụng sẽ báo số mục cần sửa. Hãy rút ngắn câu hoặc tăng thời lượng.

Bộ dịch [M2M-100 418M INT8](https://huggingface.co/mydubber-org/m2m100-418M-ct2-int8) chạy trên CPU. Chạy lại **Cai-AI.cmd** khi nâng cấp bản cũ chưa có bộ dịch. Nên kiểm tra tên riêng và câu dịch trước khi xuất.

## Biên dịch

Dùng Windows x64 và Rust stable có trình liên kết phù hợp. Chạy `powershell -File build.ps1` để tạo ứng dụng và bin/render.exe. Cần Node.js 24 trong bin/node.exe, FFmpeg và FFprobe trong bin cùng các DLL tương ứng. FFmpeg cần hỗ trợ libopenh264, libvpx-vp9, AAC và libmp3lame. Có thể lấy bộ chạy từ ZIP phát hành.

Chạy `bin\node.exe --test --test-isolation=none test/*.test.js` sau khi cài AI. Ứng dụng dùng cổng cục bộ 3849. Bản chạy thử dùng 3851.

## Thành phần

[Rust](https://www.rust-lang.org/), [Wry](https://github.com/tauri-apps/wry), [Tao](https://github.com/tauri-apps/tao), [Node.js](https://nodejs.org/), [FFmpeg](https://ffmpeg.org/), [VieNeu-TTS](https://github.com/pnnbao97/VieNeu-TTS) và [faster-whisper](https://github.com/SYSTRAN/faster-whisper). Xem notices trong bản phát hành và điều khoản từng mô hình trước khi sử dụng.


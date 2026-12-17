<div align="center">

# Orange Code

**AI Coding Workspace · Từ yêu cầu đến bản xem trước trên web và mobile**

![Cloudflare Workers](https://img.shields.io/badge/Workers-F38020?logo=cloudflare&logoColor=white)
![Workers AI](https://img.shields.io/badge/Workers_AI-252932?logo=cloudflare&logoColor=orange)
![OpenAI](https://img.shields.io/badge/OpenAI-0F766E)
![Grok](https://img.shields.io/badge/Grok-181818)
![GitHub](https://img.shields.io/badge/GitHub-24292F?logo=github)

</div>

Orange Code tập hợp chat AI, trình duyệt tệp, terminal, diff và preview trong một workspace. Mỗi repo GitHub có một project riêng để bạn làm việc theo đúng ngữ cảnh.

## Một vòng làm việc

```mermaid
flowchart TD
  A["Chọn project"] --> B["Gửi yêu cầu cho Agent"]
  B --> C["Xem diff và chạy test"]
  C --> D{"Preview đạt yêu cầu?"}
  D -->|Cần sửa| B
  D -->|Đạt| E["Duyệt pull request"]
  E --> F["Duyệt triển khai production"]
```

## Tính năng

| Nhóm | Bạn có thể làm gì? |
| --- | --- |
| GitHub | Chọn repo, mở tệp và gửi prompt riêng cho từng project. |
| Coding Agent | Phân tích code, xem thay đổi, chạy kiểm thử trong sandbox và theo dõi kết quả. |
| AI Gateway | Dùng OpenAI, Grok và Workers AI. Khi gặp lỗi hạn mức trước lúc trả nội dung, hệ thống có thể thử nhà cung cấp khác đã cấu hình. |
| Budget | So sánh độ trễ, token mỗi giây và chi phí ước tính giữa các model. |
| AI Studio | Tải ảnh hoặc video Reel, phân tích các khung hình và chuyển nhận xét thành yêu cầu sửa giao diện. |
| Mobile | Chuyển giữa chat, code, preview, diff và terminal trên điện thoại. |

## Thử một prompt

> Kiểm tra trang chủ ở chiều rộng 390 px. Giữ tiêu đề trong hai dòng và đưa nút chính vào màn hình đầu tiên. Giữ nguyên bố cục desktop. Cho tôi xem diff và preview trước khi tạo pull request.

Repo công khai này giới thiệu sản phẩm. Workspace cần đăng nhập qua Cloudflare Access.

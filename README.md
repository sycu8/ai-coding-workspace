<div align="center">

# Orange Code

**Tiếng Việt** · [English](README.en.md)

**AI coding workspace trên Cloudflare Workers**

Từ một yêu cầu trong repo đến bản diff, kiểm thử và bản xem trước ngay trên trình duyệt.

[![MIT](https://img.shields.io/badge/License-MIT-18765D)](LICENSE)
[![Release](https://img.shields.io/github/v/release/sycu8/ai-coding-workspace)](https://github.com/sycu8/ai-coding-workspace/releases/latest)
[![Checks](https://github.com/sycu8/ai-coding-workspace/actions/workflows/checks.yml/badge.svg)](https://github.com/sycu8/ai-coding-workspace/actions/workflows/checks.yml)
![Cloudflare Workers](https://img.shields.io/badge/Workers-F38020?logo=cloudflare&logoColor=white)
![Workers AI](https://img.shields.io/badge/Workers_AI-24292f?logo=cloudflare&logoColor=orange)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-24-3C873A?logo=nodedotjs&logoColor=white)

[Trang giới thiệu](https://workspace.orangecloud.vn/) · **[Dùng thử trực tiếp](https://workspace.orangecloud.vn/demo)** · [Changelog](CHANGELOG.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/sycu8/ai-coding-workspace)

Nút này triển khai **demo giao diện** trên tài khoản của bạn. [Bật backend riêng](SELF_HOSTING.md)

[Tính năng](#tính-năng) · [Mobile](#mobile) · [Chạy thử](#chạy-thử) · [Kiến trúc](#kiến-trúc)

</div>

![Orange Code trên desktop với cây tệp, chat và bản xem trước website Mộc](docs/images/workspace.png)

## Tính năng

Mỗi repo GitHub có một project riêng. Chọn project, mở tệp cần sửa và gửi yêu cầu cho Agent. Ví dụ với trang Mộc trong ảnh trên, bạn có thể thử yêu cầu sau.

> Trên màn hình rộng 390 px, giữ tiêu đề trong hai dòng và đưa nút “Khám phá ngay” lên phía trên nếp gấp. Giữ nguyên bố cục desktop. Cho tôi xem diff và preview trước khi mở PR.

| Công việc | Orange Code hỗ trợ |
| --- | --- |
| Đọc repo | Đồng bộ metadata GitHub theo lịch 15 phút khi bật cron. Mở cây tệp, xem quan hệ import và tìm ngữ cảnh theo phiên bản mã nguồn. |
| Viết và kiểm tra code | Chat theo project, chạy Agent nền, xem code, diff, terminal và preview. Chạy kiểm thử trong sandbox và tùy chọn cho Agent sửa một lần khi test lỗi. |
| Chọn model | Định tuyến qua Clef 2, OpenAI, Grok và Workers AI. Khi gặp lỗi hạn mức trước khi bắt đầu trả nội dung, hệ thống có thể thử nhà cung cấp còn lại nếu đã cấu hình. |
| Kiểm soát chi phí | So sánh độ trễ, token/giây và chi phí ước tính. Theo dõi ngân sách, dùng lại kết quả phù hợp và tìm ngữ cảnh liên quan bằng Vectorize. |
| Phân tích hình và video | Tải ảnh hoặc video/Reel từ thiết bị. Trình duyệt chọn 4, 8 hoặc 12 khung hình. Có thể thêm lời thoại rồi chuyển kết quả thành yêu cầu cho Agent. |
| Làm việc với tài liệu | Đưa nội dung PDF, DOCX, XLSX, CSV, Figma hoặc lời nói vào yêu cầu. Hỗ trợ MCP chỉ đọc qua Access. |
| Phát hành | Xem pull request, trạng thái CI và preview. Người vận hành duyệt merge và triển khai production. Có theo dõi HTTP, Web Push, Telegram và xác nhận khi rollback. |

**Giới hạn cần biết** — Video tối đa 250 MB và 10 phút. Phần nhận dạng lời thoại tùy chọn có giới hạn riêng 50 MB và 120 giây. Phân tích dựa trên các khung hình được chọn nên có thể bỏ sót chuyển động ngắn. Chi phí và hạn mức thực tế phụ thuộc vào API của từng nhà cung cấp.

### Trung tâm điều hành

![Chín nhóm công cụ từ bản đồ mã, pull request, kiểm thử đến chi phí và kết nối MCP](docs/images/control-center.png)

## Mobile

| Chat theo tệp | Xem trước | Trung tâm điều hành |
| :---: | :---: | :---: |
| <img src="docs/images/mobile-chat.png" alt="Gửi yêu cầu từ điện thoại" width="240"> | <img src="docs/images/mobile-preview.png" alt="Xem trang Mộc ở kích thước điện thoại" width="240"> | <img src="docs/images/mobile-center.png" alt="Các công cụ quản lý project trên điện thoại" width="240"> |

Ảnh chụp dùng dự án mẫu Mộc. Thanh công cụ có thể khác giữa các phiên bản.

## Chạy thử

Dùng Node.js 24 và npm. Bản xem thử chạy cục bộ với dữ liệu mẫu, không cần khóa API.

```sh
git clone https://github.com/sycu8/ai-coding-workspace.git
cd ai-coding-workspace
npm ci
npm run typecheck
npm run build
npm test
npm run dev
```

Mở [127.0.0.1:4118](http://127.0.0.1:4118). Chạy lại `npm run build` sau khi sửa giao diện. Máy chủ local chỉ phục vụ giao diện và trạng thái mẫu. Chat thật, GitHub, sandbox và phát hành cần backend Cloudflare.

## Kiến trúc

```mermaid
flowchart TD
  UI["Trình duyệt"] --> Access["Cloudflare Access"]
  Access --> W["Worker API"]
  W --> GH["GitHub"]
  W --> Agent["Agent · Durable Object"]
  W --> DB["D1"]
  Agent --> DB
  Agent --> Runner["Runner · Sandbox"]
  Agent --> V["Vectorize"]
  Agent --> AI["Workers AI"]
  Agent --> GW["AI Gateway"]
  GW --> GPT["OpenAI"]
  GW --> Grok["xAI"]
```

### Khi tự triển khai

Đọc [hướng dẫn cấu hình](SELF_HOSTING.md) trước khi chuyển từ demo sang workspace riêng. Nút Deploy mặc định chỉ phục vụ trang mẫu và trạng thái demo. Giao diện ứng dụng hiện dùng tiếng Việt.

1. Thay tài khoản GitHub, ID chủ repo và danh sách tên miền trong mã, giao diện và test. Bản này giới hạn theo `sycu8` và `orangecloud.vn`. Tìm bằng `git grep -nE 'sycu8|74501360|orangecloud'`.
2. Tạo môi trường riêng có Cloudflare Access, tắt URL workers.dev và preview công khai. Khởi tạo D1 từ [schema.sql](schema.sql), Vectorize cho BGE-M3, Workers AI, AI Gateway có xác thực và hai Durable Object Agent, Runner cùng sandbox.
3. Cấu hình secret `VAULT` bằng khóa ngẫu nhiên 32 byte dạng base64. Giữ khóa trong môi trường Cloudflare. Chỉ nhập khóa API và token GitHub qua workspace đã được bảo vệ. Gói thuê bao chat và API có thể tính phí riêng.
4. [tools/stage.mjs](tools/stage.mjs) cập nhật một staging đã tồn tại. Rà lại tên Worker, Gateway và index trước khi dùng. Script đọc `STAGING_HOST`, `CF_ACCOUNT_ID`, `CF_API_TOKEN`, `DB_ID`, `ACCESS_ISSUER`, `ACCESS_AUD` và `ACCESS_OWNER`. Cấu hình thêm `CF_ZONE_ID` khi cần xuất bản lên tên miền riêng.
5. Kiểm tra quyền Access, giới hạn repo và luồng duyệt trên staging trước khi phát hành. Workflow Checks chỉ kiểm tra mã và chạy test.

Không commit khóa API, file môi trường, dữ liệu D1 hay nội dung từ repo riêng. Repo công khai chỉ chứa mã ứng dụng và dữ liệu minh họa.

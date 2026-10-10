# Business Requirements Document (BRD)

> Draft - work in progress

**Tên dự án:** Smart Hospital Platform — Hệ thống Quản lý Y tế Số
**Phiên bản:** v1.0
**Ngày cập nhật:** 2026-12-07
**Người lập / Nhóm thực hiện:** Nhóm Smart Hospital Platform (phân vai A–D theo [CONTRIBUTING](../CONTRIBUTING.md))
**Trạng thái:** In Review

---

## 1. Thông tin tài liệu & Lịch sử thay đổi (Document Control)

| Phiên bản | Ngày       | Tác giả                      | Mô tả thay đổi                                                                       |
| :-------- | :--------- | :--------------------------- | :----------------------------------------------------------------------------------- |
| 1.0       | 2026-12-07 | Nhóm Smart Hospital Platform | Chốt phạm vi MVP, luồng E2E, AI Assistant, giả định tải, NFR đo được và rủi ro dự án |

Quy ước trong tài liệu:

- **Giả định**: con số nhóm đặt ra để thiết kế và kiểm thử, chưa khảo sát thực tế.
- **Mục tiêu**: ngưỡng phải đạt; chỉ ghi "đạt" khi có kết quả đo trên môi trường staging.
- **Đã có / Cần làm**: trạng thái mã nguồn trên nhánh `main` tại ngày cập nhật; "đã có" chưa đồng nghĩa đã kiểm chứng trên cloud.

Tài liệu yêu cầu môn học được lưu tại [requirements.md](requirements.md). BRD này trả lời trực tiếp nhóm câu hỏi nghiệp vụ (1–3) và đặt đầu vào cho nhóm câu hỏi kỹ thuật (4–12) của buổi Architecture Defense.

---

## 2. Tổng quan dự án & Bài toán nghiệp vụ (Executive Summary & Business Problem)

### 2.1. Bối cảnh & Vấn đề hiện tại (Problem Statement)

Đối tượng: bệnh viện hoặc phòng khám đa khoa quy mô vừa (khoảng 50 bác sĩ, 20 khoa/dịch vụ, 1.500 lượt hẹn khám mỗi ngày).

**Thực trạng (As-Is):**

| Điểm nghẽn                      | Mô tả                                                                                                                                            |
| :------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------- |
| Đặt lịch thủ công               | Bệnh nhân gọi điện hoặc đến quầy; lễ tân tra lịch bác sĩ trên sổ hoặc bảng tính dùng chung. Hai người cùng xếp một khung giờ dẫn tới trùng lịch. |
| Chọn sai chuyên khoa            | Bệnh nhân không biết triệu chứng của mình thuộc khoa nào, phải chuyển khoa sau khi đã chờ khám.                                                  |
| Hồ sơ phân tán                  | Sinh hiệu, chẩn đoán, dị ứng nằm ở nhiều nơi (giấy, phần mềm khoa, tệp scan). Bác sĩ phải tự ghép thông tin trước mỗi lượt khám.                 |
| Không truy vết thay đổi         | Bảng tính và giấy không lưu ai sửa gì, lúc nào, vì sao. Khi có sai sót không xác định được phiên bản đúng.                                       |
| Phân quyền lỏng                 | Bảng tính dùng chung cho phép bất kỳ ai có tệp đều xem toàn bộ dữ liệu bệnh nhân.                                                                |
| Bệnh nhân không có kênh tra cứu | Bệnh nhân phải giữ giấy tờ hoặc quay lại cơ sở để hỏi kết quả lần khám trước.                                                                    |

**Tác động của vấn đề** (ước lượng của nhóm, chưa khảo sát thực tế):

| Tác động                        | Ước lượng                                                                                                       |
| :------------------------------ | :-------------------------------------------------------------------------------------------------------------- |
| Thời gian lễ tân xử lý đặt lịch | 3–5 phút mỗi cuộc gọi; với 1.500 lượt/ngày tương đương 75–125 giờ công/ngày                                     |
| Thời gian bác sĩ chuẩn bị khám  | 3–5 phút đọc lại hồ sơ mỗi lượt; với 30 lượt/bác sĩ/ngày tương đương 1,5–2,5 giờ/bác sĩ/ngày                    |
| Trùng lịch                      | Mỗi lần trùng gây một bệnh nhân phải chờ hoặc dời lịch, ảnh hưởng trực tiếp trải nghiệm và công suất phòng khám |
| Rủi ro dữ liệu                  | Dữ liệu sức khỏe là dữ liệu cá nhân nhạy cảm; lộ dữ liệu gây thiệt hại pháp lý và uy tín                        |

### 2.2. Giải pháp đề xuất (Proposed Solution)

Smart Hospital Platform là ứng dụng web chạy trên cloud, số hóa trọn vẹn **một luồng khám bệnh ngoại trú**: bệnh nhân tự đặt lịch → nhân viên tiếp đón → bác sĩ khám và ghi hồ sơ → bệnh nhân xem lại kết quả. Một **AI Assistant** chỉ đọc hỗ trợ ba bước tốn thời gian nhất: chọn chuyên khoa, chuẩn bị trước khám và tra cứu hồ sơ.

| Điểm nghẽn (2.1)              | Cách giải quyết trong MVP                                                                                         |
| :---------------------------- | :---------------------------------------------------------------------------------------------------------------- |
| Đặt lịch thủ công, trùng lịch | Bệnh nhân tự chọn khung giờ trống; hệ thống khóa theo bác sĩ trong transaction để không thể có hai lịch giao nhau |
| Chọn sai chuyên khoa          | AI gợi ý chuyên khoa từ mô tả triệu chứng, chỉ trong danh sách dịch vụ đang hoạt động                             |
| Hồ sơ phân tán                | Một hồ sơ điện tử theo chuẩn HL7 FHIR R4; AI tóm tắt trước khám có trích dẫn nguồn                                |
| Không truy vết                | Mọi thay đổi lâm sàng có phiên bản, người thực hiện, thời điểm và lý do                                           |
| Phân quyền lỏng               | Phân quyền theo vai trò và theo phân công bác sĩ – bệnh nhân, kiểm tra ở backend                                  |
| Bệnh nhân không tra cứu được  | Cổng bệnh nhân xem lịch hẹn, lịch sử khám, hỏi đáp về hồ sơ của chính mình                                        |

**Giá trị cốt lõi so với bảng tính hoặc công cụ rời rạc:**

1. **Đúng khi đồng thời**: bảng tính không ngăn được hai người ghi cùng một ô; hệ thống bảo đảm bằng transaction và khóa.
2. **Phân quyền ở mức dữ liệu**: mỗi người chỉ thấy đúng phần dữ liệu được phép, kể cả khi gọi API trực tiếp.
3. **Truy vết đầy đủ**: lịch sử phiên bản và audit là bắt buộc trong y tế.
4. **Chuẩn liên thông**: dữ liệu theo FHIR R4 và các bộ mã LOINC/UCUM, có thể trao đổi với hệ thống khác.
5. **Vận hành được**: triển khai tự động, giám sát, cảnh báo và kiểm soát chi phí trên cloud.

---

## 3. Mục tiêu nghiệp vụ & Tiêu chí thành công (Business Objectives & Success Criteria)

| Mã mục tiêu | Mục tiêu nghiệp vụ                    | Chỉ số đo lường (KPI / Metric)                                                   | Ngưỡng đạt (Target)                             |
| :---------- | :------------------------------------ | :------------------------------------------------------------------------------- | :---------------------------------------------- |
| BO-01       | Tự động hóa trọn luồng khám ngoại trú | Tỉ lệ lượt chạy kiểm thử E2E tự động hoàn tất không lỗi trên staging             | ≥ 99% trên ≥ 100 lượt chạy                      |
| BO-02       | Loại bỏ trùng lịch                    | Số Appointment đang hoạt động giao nhau của cùng một bác sĩ                      | 0, kể cả khi 100 yêu cầu đặt cùng một khung giờ |
| BO-03       | Rút ngắn thời gian đặt lịch           | Thời gian bệnh nhân hoàn tất đặt lịch trên giao diện (từ đăng nhập tới xác nhận) | < 3 phút với kịch bản chuẩn                     |
| BO-04       | Rút ngắn thời gian chuẩn bị khám      | Thời gian từ khi bác sĩ yêu cầu tới khi có bản tóm tắt trước khám                | p95 < 10 giây                                   |
| BO-05       | Bảo vệ dữ liệu bệnh nhân              | Số lượt truy cập trái quyền thành công trong bộ kiểm thử phân quyền và AI        | 0                                               |
| BO-06       | Kiểm soát chi phí vận hành Cloud      | Tổng chi phí hạ tầng AWS/tháng ở mức tải cơ sở, chạy liên tục                    | ≤ 150 USD/tháng; cảnh báo ngân sách ở 80%       |
| BO-07       | Kiểm soát chi phí AI                  | Chi phí gọi LLM/tháng trên môi trường staging                                    | ≤ 10 USD/tháng, có hạn mức theo người dùng/ngày |
| BO-08       | Phát hành an toàn                     | Thời gian từ merge tới chạy trên staging; thời gian rollback                     | < 30 phút; < 10 phút                            |

Ngưỡng BO-06 và BO-07 là trần ngân sách đề xuất; nhóm có thể hạ thấp khi chốt ngân sách thực tế.

---

## 4. Các bên liên quan & Phân vai người dùng (Stakeholders & User Roles)

### 4.1. Các bên liên quan (Stakeholders)

| Bên liên quan                        | Vai trò với hệ thống              | Mối quan tâm chính                                                 |
| :----------------------------------- | :-------------------------------- | :----------------------------------------------------------------- |
| Ban giám đốc cơ sở y tế (chủ sở hữu) | Phê duyệt, chi trả vận hành       | Công suất khám, chi phí, tuân thủ bảo vệ dữ liệu                   |
| Quản trị hệ thống (Admin)            | Người dùng trực tiếp              | Quản lý tài khoản, khoa/dịch vụ, phân công, lịch làm việc          |
| Bác sĩ / nhân viên y tế              | Người dùng trực tiếp              | Lịch khám đúng, hồ sơ đầy đủ, ghi nhanh, có hỗ trợ tóm tắt         |
| Bệnh nhân                            | Người dùng cuối                   | Đặt lịch dễ, biết chọn khoa, xem lại kết quả, dữ liệu được bảo mật |
| Bộ phận IT / Cloud (vận hành)        | Triển khai, giám sát, xử lý sự cố | Triển khai tự động, cảnh báo, khôi phục, chi phí                   |
| Nhà cung cấp dịch vụ (AWS, LLM)      | Phụ thuộc bên ngoài               | Hạ tầng và mô hình ngôn ngữ; nằm ngoài tầm kiểm soát trực tiếp     |
| Hội đồng đánh giá đồ án              | Người thẩm định                   | Kiến trúc có lý do, NFR đo được, xử lý lỗi, bảo mật, chi phí       |

### 4.2. Phân vai người dùng & Ma trận quyền hạn cấp nghiệp vụ (User Personas & Access Model)

| Vai trò (Role)          | Mô tả & Nhu cầu chính                                                                     | Dữ liệu được phép truy cập                                                                     | Hành động bị cấm (Boundary)                                                                                                         |
| :---------------------- | :---------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------- |
| Admin                   | Cấu hình khoa/dịch vụ, cấp và khóa tài khoản, phân công bác sĩ cho bệnh nhân và dịch vụ   | Toàn bộ dữ liệu trong project: tài khoản, danh mục, lịch, hồ sơ, lịch sử phiên bản             | Không tự khóa hoặc tự hạ quyền chính mình; không hạ quyền Admin cuối cùng; không sửa/xóa trực tiếp bản ghi lâm sàng ngoài quy trình |
| Doctor (bác sĩ)         | Quản lý lịch làm việc, check-in, khám, ghi sinh hiệu và chẩn đoán, xem tóm tắt trước khám | Bệnh nhân được phân công và dữ liệu lâm sàng của họ; lịch hẹn của chính mình; danh mục chỉ đọc | Không xem bệnh nhân chưa được phân công; không tự đổi phân công; không tạo Patient; không hủy lịch của bác sĩ khác                  |
| Patient (bệnh nhân)     | Tìm khung giờ trống, đặt/hủy/đổi lịch, xem lịch sử khám, hỏi đáp về hồ sơ của mình        | Chỉ dữ liệu trong hồ sơ của chính mình; danh sách dịch vụ và khung giờ trống                   | Không xem/sửa dữ liệu người khác; không sửa dữ liệu lâm sàng; chỉ được sửa điện thoại, email liên hệ, địa chỉ                       |
| AI Assistant (hệ thống) | Thành phần nội bộ hỗ trợ ba vai trò trên                                                  | Chỉ dữ liệu mà người dùng đang gọi có quyền đọc, đọc bằng chính phiên của người dùng đó        | Không ghi, sửa, xóa bất kỳ dữ liệu nào; không dùng quyền hệ thống; không gửi thông tin định danh ra nhà cung cấp LLM                |

Mọi giới hạn trên được kiểm tra ở backend; ẩn menu trên giao diện không được coi là cơ chế phân quyền.

---

## 5. Phạm vi dự án (Project Scope)

> _Nguyên tắc: Cắt gọn tối đa nhưng hoàn thiện trọn vẹn từ đầu đến cuối._

### 5.1. Trong phạm vi (In-Scope — MVP)

- **Luồng nghiệp vụ End-to-End: "Khám bệnh ngoại trú"** — bắt đầu khi bệnh nhân tìm khung giờ khám, kết thúc khi bệnh nhân xem được kết quả lượt khám đã hoàn tất.
- **Danh mục và lịch làm việc** phục vụ luồng: khoa/dịch vụ, phân công bác sĩ, khung giờ khám một lần hoặc lặp theo tuần.
- **Xác thực, phân quyền theo vai trò và theo phân công, ghi vết** (phiên bản, người thực hiện, lý do).
- **AI Assistant chỉ đọc** gồm ba kỹ năng: gợi ý chuyên khoa, tóm tắt trước khám có trích dẫn, hỏi đáp hồ sơ của chính bệnh nhân; mỗi kỹ năng có bộ đánh giá, timeout và phương án dự phòng không dùng AI.
- **Đính kèm tệp kết quả** (PDF) vào lượt khám, lưu ở object storage tách khỏi database.
- **Vận hành trên AWS**: hạ tầng dưới dạng mã, triển khai và rollback tự động, health check, log, metric, dashboard, cảnh báo, sao lưu và khôi phục, cảnh báo ngân sách.

Các tác vụ phụ trợ (AI, lưu tệp) được xử lý đồng bộ trong request với timeout và phương án dự phòng; MVP không dùng hàng đợi hay worker nền vì không bước nào trong luồng cần xử lý dài hạn.

### 5.2. Ngoài phạm vi (Out-of-Scope — Cố tình không làm ở giai đoạn MVP)

| Hạng mục loại bỏ                                                            | Lý do loại bỏ                                                                                             |
| :-------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------- |
| Chatbot tra cứu tài liệu y khoa (RAG), vector database                      | Cần kho tài liệu có giấy phép, pipeline xử lý và đánh giá y khoa riêng; không phục vụ trực tiếp luồng E2E |
| AI chẩn đoán, kê đơn, tự ghi hồ sơ; chép lời giọng nói; OCR tài liệu        | Rủi ro an toàn người bệnh và dữ liệu cao; không đủ dữ liệu chuẩn để đánh giá trong thời gian dự án        |
| Mở rộng quy trình thuốc (cấp phát, kiểm tra tương tác thuốc – dị ứng)       | Ngoài luồng khám chính; kiểm tra tương tác cần cơ sở dữ liệu dược chuyên ngành                            |
| Ngày lễ / ngoại lệ cho lịch lặp, danh sách chờ nâng cao                     | Không cần cho luồng chính; tăng độ phức tạp quy tắc lịch                                                  |
| Thông báo email/SMS nhắc lịch                                               | Thêm phụ thuộc bên thứ ba và chi phí; người dùng xem trạng thái trực tiếp trên ứng dụng                   |
| Thanh toán, bảo hiểm, viện phí                                              | Phụ thuộc cổng thanh toán và quy định riêng; ngoài luồng khám                                             |
| Tích hợp HL7v2, DICOM/PACS, đồng bộ người dùng SCIM, xuất dữ liệu hàng loạt | Tích hợp liên viện là giai đoạn sau; không cần cho một cơ sở                                              |
| Hàng đợi, worker nền, subscription, WebSocket thời gian thực                | Luồng MVP không có tác vụ dài; thêm thành phần làm tăng điểm lỗi và chi phí                               |
| Ứng dụng di động gốc                                                        | Ứng dụng web responsive đáp ứng nhu cầu                                                                   |
| Multi-AZ, read replica, đa vùng                                             | Vượt ngân sách; được mô tả là hướng nâng cấp khi tải tăng                                                 |

---

## 6. Quy trình nghiệp vụ End-to-End (Business Process & User Flows)

### 6.1. So sánh quy trình As-Is và To-Be

| Bước              | As-Is                                                 | To-Be                                                                                                          |
| :---------------- | :---------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| Chọn chuyên khoa  | Bệnh nhân tự đoán hoặc hỏi lễ tân                     | Bệnh nhân mô tả triệu chứng, AI gợi ý chuyên khoa trong danh mục; dấu hiệu nguy hiểm được hướng dẫn đi cấp cứu |
| Đặt lịch          | Gọi điện, lễ tân ghi sổ; có thể trùng                 | Bệnh nhân tự chọn khung giờ trống; hệ thống bảo đảm không trùng                                                |
| Tiếp đón          | Lễ tân dò sổ, ghi tay                                 | Nhân viên tìm lịch hẹn, check-in một thao tác; trạng thái lịch cập nhật ngay                                   |
| Chuẩn bị khám     | Bác sĩ tự tìm và đọc hồ sơ rời rạc                    | Bác sĩ xem bản tóm tắt có trích dẫn tới từng bản ghi gốc                                                       |
| Khám và ghi hồ sơ | Ghi giấy hoặc phần mềm khoa; không có lịch sử sửa đổi | Ghi sinh hiệu, chẩn đoán, ghi chú theo chuẩn; mọi chỉnh sửa có lý do và người thực hiện                        |
| Trả kết quả       | Giấy tờ cầm tay                                       | Bệnh nhân xem lịch sử khám, tệp kết quả và hỏi đáp về hồ sơ trên cổng bệnh nhân                                |

### 6.2. Sơ đồ luồng chính (Happy Path)

```mermaid
sequenceDiagram
  autonumber
  actor P as Bệnh nhân
  actor D as Bác sĩ / Nhân viên
  participant APP as Ứng dụng web
  participant API as Backend API
  participant AI as AI Assistant
  participant DB as Cơ sở dữ liệu

  P->>APP: Đăng nhập, mô tả triệu chứng
  APP->>API: Yêu cầu gợi ý chuyên khoa
  API->>AI: Kiểm tra dấu hiệu nguy hiểm, chọn trong danh mục dịch vụ
  AI-->>APP: Chuyên khoa gợi ý (bản nháp)
  APP->>API: Tìm khung giờ trống của dịch vụ
  API->>DB: Đọc Slot trống của bác sĩ được phân công
  P->>APP: Chọn khung giờ, xác nhận
  APP->>API: Đặt lịch
  API->>DB: Transaction: khóa theo bác sĩ, Slot → bận, tạo Appointment (booked)
  API-->>APP: Lịch hẹn đã xác nhận
  D->>APP: Bệnh nhân đến, check-in
  APP->>API: Check-in
  API->>DB: Appointment → arrived (kiểm tra phiên bản)
  D->>APP: Bắt đầu khám
  APP->>API: Bắt đầu Encounter từ lịch hẹn
  API->>DB: Tạo Encounter liên kết lịch hẹn (chống tạo trùng)
  D->>APP: Xem tóm tắt trước khám
  APP->>API: Yêu cầu tóm tắt
  API->>AI: Đọc hồ sơ theo quyền bác sĩ, khử định danh, gọi LLM, kiểm trích dẫn
  AI-->>APP: Tóm tắt có trích dẫn (bản nháp, cần bác sĩ xác nhận)
  D->>APP: Ghi sinh hiệu, chẩn đoán, đính kèm kết quả, hoàn tất
  APP->>API: Ghi Observation, Condition, tệp; hoàn tất Encounter
  API->>DB: Lưu bản ghi, phiên bản và audit trong transaction
  P->>APP: Xem lịch sử khám, hỏi đáp về hồ sơ
  APP->>API: Đọc hồ sơ của chính mình
  API-->>APP: Kết quả lượt khám (chỉ đọc)
```

Trạng thái lịch hẹn trong luồng:

```mermaid
stateDiagram-v2
  [*] --> booked: Bệnh nhân đặt lịch
  booked --> cancelled: Hủy trước giờ hẹn (Slot được giải phóng)
  booked --> arrived: Check-in
  booked --> noshow: Nhân viên ghi nhận vắng mặt sau giờ hẹn (bắt buộc lý do)
  arrived --> fulfilled: Hoàn tất lượt khám
  fulfilled --> [*]
  cancelled --> [*]
  noshow --> [*]
```

### 6.3. Các luồng ngoại lệ & Xử lý sự cố nghiệp vụ (Exception Flows)

| Mã    | Tình huống                                                                                         | Quy định nghiệp vụ                                                                                                                                                |
| :---- | :------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EX-01 | Dữ liệu đầu vào không hợp lệ (thiếu trường, sai định dạng, khoảng thời gian sai)                   | Từ chối với lỗi 4xx và thông điệp chỉ rõ trường lỗi; không tạo bản ghi nào                                                                                        |
| EX-02 | Hai bệnh nhân đặt cùng một khung giờ cùng lúc                                                      | Chỉ một yêu cầu thành công; yêu cầu còn lại nhận lỗi xung đột và giao diện tải lại khung giờ trống                                                                |
| EX-03 | Người dùng bấm lại hoặc mạng gửi lại yêu cầu                                                       | Không sinh bản ghi trùng: đặt lại Slot đã bận bị từ chối; bắt đầu khám lặp lại trả về Encounter đã tạo; cập nhật dùng kiểm tra phiên bản để không ghi đè lẫn nhau |
| EX-04 | Bệnh nhân hủy hoặc đổi lịch                                                                        | Chỉ cho lịch tương lai ở trạng thái còn hủy được; hủy và giải phóng Slot trong cùng transaction                                                                   |
| EX-05 | Bệnh nhân không đến                                                                                | Sau giờ hẹn, nhân viên ghi nhận vắng mặt với lý do bắt buộc; lịch không được tính là trùng nữa                                                                    |
| EX-06 | Nhập nhầm dữ liệu lâm sàng                                                                         | Không xóa; đánh dấu nhập nhầm (entered-in-error) hoặc sửa (amended) kèm lý do; giữ nguyên bản gốc trong lịch sử                                                   |
| EX-07 | Truy cập ngoài phạm vi (bác sĩ xem bệnh nhân không được phân công, bệnh nhân xem hồ sơ người khác) | Từ chối ở backend (403 hoặc không trả dữ liệu); AI không được gọi                                                                                                 |
| EX-08 | Phiên đăng nhập hết hạn                                                                            | Từ chối 401; ứng dụng làm mới phiên hoặc yêu cầu đăng nhập lại, không mất dữ liệu đã lưu                                                                          |
| EX-09 | Triệu chứng có dấu hiệu nguy hiểm (đau ngực, khó thở, mất ý thức...)                               | Luật cố định chạy trước AI hiển thị hướng dẫn đến cấp cứu ngay; không gợi ý đặt lịch thường                                                                       |
| EX-10 | AI chậm, lỗi, hết hạn mức hoặc đầu ra không đạt kiểm tra                                           | Sau timeout hoặc khi kiểm tra thất bại, hiển thị phương án không dùng AI (danh sách dịch vụ đầy đủ, bảng dữ liệu hồ sơ có cấu trúc); luồng khám không bị chặn     |
| EX-11 | Lưu tệp đính kèm thất bại                                                                          | Báo lỗi riêng cho thao tác đính kèm; bác sĩ vẫn hoàn tất được lượt khám và thử lại sau                                                                            |
| EX-12 | Cơ sở dữ liệu tạm thời không sẵn sàng                                                              | Trả lỗi rõ ràng; transaction không ghi một phần; người dùng thử lại khi hệ thống phục hồi; cảnh báo gửi tới bộ phận vận hành                                      |
| EX-13 | Lưu lượng bất thường từ một nguồn                                                                  | Giới hạn tốc độ trả 429; người dùng khác không bị ảnh hưởng                                                                                                       |

---

## 7. Yêu cầu chức năng (Functional Requirements)

_Độ ưu tiên theo chuẩn MoSCoW: Must-have (M), Should-have (S), Could-have (C)._

### 7.1. Xác thực, phân quyền và quản trị

| Mã FR | Phân hệ / Bước trong luồng | Mô tả yêu cầu chức năng                                                                                     | Ưu tiên | Tiêu chí nghiệm thu (Acceptance Criteria)                                                                        | Trạng thái |
| :---- | :------------------------- | :---------------------------------------------------------------------------------------------------------- | :-----: | :--------------------------------------------------------------------------------------------------------------- | :--------- |
| FR-01 | Xác thực                   | Đăng nhập bằng email/mật khẩu theo OAuth2 Authorization Code + PKCE; làm mới phiên; đăng xuất thu hồi phiên |    M    | Mật khẩu lưu dạng băm; token hết hạn hoặc đã thu hồi bị từ chối 401; sau đăng xuất refresh token không dùng được | Đã có      |
| FR-02 | Phân quyền                 | Ba vai trò Admin/Doctor/Patient; quyền dữ liệu kiểm tra ở backend theo vai trò và phân công                 |    M    | Bộ kiểm thử truy cập chéo vai trò đạt 100%; gọi API trực tiếp ngoài phạm vi bị chặn 403 hoặc không trả dữ liệu   | Đã có      |
| FR-03 | Quản trị tài khoản         | Admin mời tài khoản, cấp/hạ quyền Admin, khóa/mở thành viên                                                 |    M    | Không thể tự khóa hoặc tự hạ quyền; luôn còn ít nhất một Admin hoạt động                                         | Đã có      |
| FR-04 | Danh mục                   | Admin quản lý khoa (Organization) và dịch vụ khám (HealthcareService); gán bác sĩ vào dịch vụ               |    M    | Bác sĩ chỉ đọc danh mục; dịch vụ ngừng hoạt động không xuất hiện khi bệnh nhân tìm lịch                          | Đã có      |
| FR-05 | Phân công                  | Admin gán bác sĩ phụ trách bệnh nhân                                                                        |    M    | Bác sĩ chỉ truy cập bệnh nhân được gán sau khi Admin phân công                                                   | Đã có      |
| FR-06 | Hồ sơ bệnh nhân            | Admin tạo/tìm kiếm bệnh nhân; bệnh nhân tự sửa điện thoại, email liên hệ, địa chỉ                           |    M    | Bệnh nhân không sửa được trường định danh, lâm sàng, phân công; backend khôi phục các trường bị khóa             | Đã có      |

### 7.2. Lịch làm việc và đặt lịch

| Mã FR | Phân hệ / Bước trong luồng | Mô tả yêu cầu chức năng                                                                          | Ưu tiên | Tiêu chí nghiệm thu (Acceptance Criteria)                                                                                            | Trạng thái                    |
| :---- | :------------------------- | :----------------------------------------------------------------------------------------------- | :-----: | :----------------------------------------------------------------------------------------------------------------------------------- | :---------------------------- |
| FR-07 | Lịch làm việc              | Nhân viên tạo lịch làm việc (Schedule) và khung giờ (Slot) một lần hoặc lặp theo ngày trong tuần |    M    | Slot có khoảng thời gian hợp lệ; không giao nhau với Slot khác của cùng bác sĩ; lịch lặp sinh theo múi giờ đã lưu                    | Đã có                         |
| FR-08 | Tìm khung giờ (bước 1)     | Bệnh nhân tìm khung giờ trống theo dịch vụ trong 90 ngày tới                                     |    M    | Chỉ trả Slot trống của bác sĩ đang được phân công vào dịch vụ đang hoạt động                                                         | Đã có                         |
| FR-09 | Đặt lịch (bước 2)          | Bệnh nhân xác nhận khung giờ; hệ thống tạo lịch hẹn                                              |    M    | Slot chuyển bận và Appointment `booked` được tạo trong một transaction; 100 yêu cầu đồng thời cùng Slot tạo đúng 1 lịch hẹn          | Đã có; cần kiểm thử đồng thời |
| FR-10 | Hủy / đổi lịch             | Bệnh nhân hủy hoặc đổi lịch tương lai; nhân viên hủy với lý do                                   |    M    | Slot được giải phóng nguyên tử; lịch đã qua hoặc đã kết thúc không hủy được; lý do hủy của nhân viên được lưu                        | Đã có                         |
| FR-11 | Check-in (bước 3)          | Nhân viên check-in lịch hẹn khi bệnh nhân đến                                                    |    M    | Chỉ cho phép trong khung thời gian quy định quanh giờ hẹn; lưu người xác nhận và thời điểm; hai người check-in cùng lúc không ghi đè | Đã có                         |
| FR-12 | Kết quả lịch hẹn           | Nhân viên ghi nhận hoàn tất hoặc vắng mặt sau giờ hẹn                                            |    M    | Bắt buộc lý do với vắng mặt; chỉ bác sĩ được đặt lịch hoặc Admin thực hiện                                                           | Đã có                         |

### 7.3. Khám bệnh và hồ sơ

| Mã FR | Phân hệ / Bước trong luồng   | Mô tả yêu cầu chức năng                                                                 | Ưu tiên | Tiêu chí nghiệm thu (Acceptance Criteria)                                                                                      | Trạng thái               |
| :---- | :--------------------------- | :-------------------------------------------------------------------------------------- | :-----: | :----------------------------------------------------------------------------------------------------------------------------- | :----------------------- |
| FR-13 | Bắt đầu khám (bước 4)        | Bác sĩ bắt đầu lượt khám (Encounter) từ lịch hẹn đã check-in                            |    M    | Kiểm tra bác sĩ được phân công; gửi lại yêu cầu trả về Encounter đã có, không tạo trùng                                        | Đã có                    |
| FR-14 | Sinh hiệu (bước 5)           | Bác sĩ ghi sinh hiệu theo mã LOINC và đơn vị UCUM; huyết áp gồm tâm thu/tâm trương      |    M    | Ghi 1–100 Observation trong một transaction; sửa chỉ qua trạng thái amended hoặc entered-in-error kèm lý do                    | Đã có                    |
| FR-15 | Chẩn đoán (bước 5)           | Bác sĩ ghi chẩn đoán (Condition) và chuyển trạng thái (xác nhận, bác bỏ, giải quyết...) |    M    | Mỗi chuyển trạng thái có lý do, người thực hiện; Condition liên kết đúng Encounter cùng bệnh nhân                              | Đã có                    |
| FR-16 | Ghi chú và hoàn tất (bước 6) | Bác sĩ ghi diễn biến/đánh giá/kế hoạch, hoàn tất lượt khám với tóm tắt                  |    M    | Tóm tắt hoàn tất 10–4.000 ký tự; Encounter đã hoàn tất không sửa được nữa; lịch hẹn chuyển fulfilled                           | Đã có                    |
| FR-17 | Dị ứng                       | Bác sĩ ghi và rà soát dị ứng (AllergyIntolerance)                                       |    M    | Dị ứng đang hoạt động hiển thị nổi bật trong hồ sơ và bắt buộc có trong tóm tắt AI                                             | Đã có                    |
| FR-18 | Lịch sử phiên bản            | Mọi thay đổi dữ liệu lâm sàng lưu phiên bản mới, không ghi đè                           |    M    | Mỗi lần cập nhật sinh một phiên bản trong lịch sử; đọc được phiên bản cũ; bản ghi xóa mềm trả 410 khi đọc                      | Đã có                    |
| FR-19 | Xem hồ sơ (bước 7)           | Bệnh nhân xem lịch hẹn, lượt khám, sinh hiệu, chẩn đoán, dị ứng của chính mình          |    M    | Chỉ đọc; không thấy dữ liệu người khác; bản ghi nhập nhầm không hiển thị như kết quả hợp lệ                                    | Đã có                    |
| FR-20 | Tệp kết quả                  | Bác sĩ đính kèm tệp PDF vào lượt khám; bệnh nhân tải về                                 |    S    | Tệp lưu ở object storage, không lưu trong database; tải qua URL có thời hạn; chỉ người có quyền với lượt khám mới lấy được URL | API đã có; cần giao diện |

### 7.4. AI Assistant

| Mã FR | Phân hệ / Bước trong luồng    | Mô tả yêu cầu chức năng                                                                                                   | Ưu tiên | Tiêu chí nghiệm thu (Acceptance Criteria)                                                                                                                                            | Trạng thái |
| :---- | :---------------------------- | :------------------------------------------------------------------------------------------------------------------------ | :-----: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------- |
| FR-21 | Tóm tắt trước khám (bước 4–5) | Bác sĩ nhận bản tóm tắt: dị ứng đang hoạt động, chẩn đoán đang hoạt động, thuốc đang dùng, sinh hiệu và lượt khám gần đây |    M    | Mỗi ý có trích dẫn tới bản ghi gốc và trích dẫn phải thuộc dữ liệu đã đọc; không bỏ sót dị ứng đang hoạt động; bác sĩ không được phân công nhận 403 trước khi gọi LLM; p95 < 10 giây | Cần làm    |
| FR-22 | Gợi ý chuyên khoa (bước 1)    | Bệnh nhân mô tả triệu chứng, hệ thống gợi ý tối đa 3 dịch vụ khám                                                         |    S    | Kết quả chỉ gồm dịch vụ đang hoạt động; dấu hiệu nguy hiểm luôn trả hướng dẫn cấp cứu (luật chạy trước AI); đo được accuracy top-1/top-3 trên bộ đánh giá                            | Cần làm    |
| FR-23 | Hỏi đáp hồ sơ (bước 7)        | Bệnh nhân hỏi về hồ sơ của chính mình bằng ngôn ngữ tự nhiên                                                              |    C    | Chỉ dùng dữ liệu của chính bệnh nhân; có trích dẫn; trả lời "không tìm thấy trong hồ sơ" khi thiếu dữ liệu; câu hỏi về hồ sơ người khác không lộ dữ liệu                             | Cần làm    |
| FR-24 | Quản trị AI                   | Bật/tắt AI qua cấu hình; hạn mức số lượt và token theo người dùng/ngày; ghi audit mỗi lượt gọi                            |    M    | Tắt AI thì luồng E2E vẫn chạy với phương án dự phòng; vượt hạn mức nhận thông báo rõ ràng; mỗi lượt gọi có bản ghi audit                                                             | Cần làm    |

Quy tắc chung cho FR-21 đến FR-24:

1. AI chỉ đọc; đặt lịch và ghi hồ sơ luôn do người dùng xác nhận qua chức năng thông thường.
2. Dữ liệu đọc bằng quyền của người dùng đang gọi; không dùng tài khoản hệ thống để lấy dữ liệu cho AI.
3. Tên, số điện thoại, email, địa chỉ, mã định danh bị loại bỏ trước khi gửi tới nhà cung cấp LLM.
4. Đầu ra phải đúng cấu trúc quy định và được kiểm tra trước khi hiển thị; không đạt thì dùng phương án dự phòng.
5. Giao diện ghi rõ "Bản nháp do AI tạo, cần nhân viên y tế xác nhận"; AI không chẩn đoán và không kê đơn.
6. Nội dung trong hồ sơ và câu hỏi người dùng được xử lý như dữ liệu, không phải chỉ dẫn cho hệ thống.

### 7.5. Vận hành

| Mã FR | Phân hệ      | Mô tả yêu cầu chức năng                                                                         | Ưu tiên | Tiêu chí nghiệm thu (Acceptance Criteria)                                    | Trạng thái                            |
| :---- | :----------- | :---------------------------------------------------------------------------------------------- | :-----: | :--------------------------------------------------------------------------- | :------------------------------------ |
| FR-25 | Health check | Endpoint báo trạng thái ứng dụng, database và cache                                             |    M    | Load balancer dùng endpoint để loại task lỗi; trả trạng thái từng thành phần | Đã có                                 |
| FR-26 | Triển khai   | Mỗi thay đổi trên `main` được kiểm thử, đóng gói image theo mã commit và triển khai lên staging |    M    | Không cần thao tác tay ngoài phê duyệt; rollback được về image trước         | CI đã có; CD cần làm                  |
| FR-27 | Giám sát     | Dashboard và cảnh báo cho API, database, cache, AI và chi phí                                   |    M    | Cảnh báo gửi tới kênh của nhóm vận hành; có dashboard tổng quan              | Cần làm                               |
| FR-28 | Sao lưu      | Sao lưu tự động database và quy trình khôi phục                                                 |    M    | Đã diễn tập khôi phục ít nhất một lần và ghi thời gian thực tế               | Sao lưu đã khai báo; diễn tập cần làm |

---

## 8. Giả định về tải & Dữ liệu (Workload & Scale Assumptions)

> _Định lượng rõ quy mô ngay trong BRD để làm đầu vào cho bài toán thiết kế Cloud và kiểm thử chịu tải._

Cách ước tính mức cơ sở: 1.500 lượt khám/ngày; mỗi lượt đặt lịch khoảng 30 request API, mỗi lượt khám khoảng 60 request (đa số là đọc) → khoảng 135.000 request/ngày. Giờ cao điểm 7–9 giờ chiếm 30% lưu lượng → trung bình khoảng 11 request/giây, nhân hệ số đột biến 3 → **khoảng 35 request/giây**. Mỗi người dùng đang hoạt động gửi trung bình một request mỗi 4–5 giây → khoảng 150 người dùng đồng thời.

| Thông số                                     | Mức cơ sở (1x — Baseline) | Mức cao điểm (5x) | Mức đột biến (10x) | Ghi chú / Cơ sở ước tính                                                                         |
| :------------------------------------------- | :-----------------------: | :---------------: | :----------------: | :----------------------------------------------------------------------------------------------- |
| Bệnh nhân có tài khoản                       |           5.000           |      25.000       |       50.000       | Một cơ sở quy mô vừa; mức 5x/10x tương ứng mở rộng nhiều cơ sở                                   |
| Bác sĩ / nhân viên                           |          50 / 20          |     250 / 100     |     500 / 200      | 30 lượt khám/bác sĩ/ngày                                                                         |
| Lượt khám / ngày                             |           1.500           |       7.500       |       15.000       |                                                                                                  |
| Người dùng đồng thời (CCU)                   |        khoảng 150         |    khoảng 750     |    khoảng 1.500    | Giờ cao điểm buổi sáng                                                                           |
| Lưu lượng request (RPS, đỉnh)                |         khoảng 35         |    khoảng 175     |     khoảng 350     | Read : Write ≈ 90 : 10                                                                           |
| Yêu cầu đặt lịch đồng thời vào một khung giờ |            10             |        50         |        100         | Kịch bản tranh chấp dùng cho BO-02                                                               |
| Lượt gọi AI / ngày                           |       khoảng 2.500        |   khoảng 12.500   |   khoảng 25.000    | 1.500 tóm tắt trước khám + 1.000 gợi ý/hỏi đáp                                                   |
| Tăng trưởng database / tháng                 |       khoảng 4–5 GB       |  khoảng 20–25 GB  |    khoảng 45 GB    | Ước tính 100 KB/lượt khám gồm bản ghi, lịch sử phiên bản và chỉ mục; cần đo lại bằng dữ liệu thử |
| Tăng trưởng tệp / tháng                      |       khoảng 4–5 GB       |  khoảng 20–25 GB  |    khoảng 45 GB    | 20% lượt khám có một tệp PDF khoảng 500 KB                                                       |

Môi trường staging chạy với dữ liệu giả và lượng dữ liệu nhỏ hơn nhiều; các mức trên dùng cho load test và lập luận dung lượng. Mức 10x không bắt buộc đạt NFR hiệu năng, nhưng phải xác định được nút cổ chai và hệ thống giảm tải có kiểm soát.

---

## Old notes (outdated)

> 2. Dữ liệu đọc bằng quyền của người dùng đang gọi; không dùng tài khoản hệ thống để lấy dữ liệu cho AI.
> 3. Tên, số điện thoại, email, địa chỉ, mã định danh bị loại bỏ trước khi gửi tới nhà cung cấp LLM.
> 4. Đầu ra phải đúng cấu trúc quy định và được kiểm tra trước khi hiển thị; không đạt thì dùng phương án dự phòng.
> 5. Giao diện ghi rõ "Bản nháp do AI tạo, cần nhân viên y tế xác nhận"; AI không chẩn đoán và không kê đơn.
> 6. Nội dung trong hồ sơ và câu hỏi người dùng được xử lý như dữ liệu, không phải chỉ dẫn cho hệ thống.
> 
> ### 7.5. Vận hành
> 
> | Mã FR | Phân hệ      | Mô tả yêu cầu chức năng                                                                         | Ưu tiên | Tiêu chí nghiệm thu (Acceptance Criteria)                                    | Trạng thái                            |
> | :---- | :----------- | :---------------------------------------------------------------------------------------------- | :-----: | :--------------------------------------------------------------------------- | :------------------------------------ |
> | FR-25 | Health check | Endpoint báo trạng thái ứng dụng, database và cache                                             |    M    | Load balancer dùng endpoint để loại task lỗi; trả trạng thái từng thành phần | Đã có                                 |
> | FR-26 | Triển khai   | Mỗi thay đổi trên `main` được kiểm thử, đóng gói image theo mã commit và triển khai lên staging |    M    | Không cần thao tác tay ngoài phê duyệt; rollback được về image trước         | CI đã có; CD cần làm                  |
> | FR-27 | Giám sát     | Dashboard và cảnh báo cho API, database, cache, AI và chi phí                                   |    M    | Cảnh báo gửi tới kênh của nhóm vận hành; có dashboard tổng quan              | Cần làm                               |
> | FR-28 | Sao lưu      | Sao lưu tự động database và quy trình khôi phục                                                 |    M    | Đã diễn tập khôi phục ít nhất một lần và ghi thời gian thực tế               | Sao lưu đã khai báo; diễn tập cần làm |
> 
> ---
> 
> ## 8. Giả định về tải & Dữ liệu (Workload & Scale Assumptions)
> 
> > _Định lượng rõ quy mô ngay trong BRD để làm đầu vào cho bài toán thiết kế Cloud và kiểm thử chịu tải._
> 
> Cách ước tính mức cơ sở: 1.500 lượt khám/ngày; mỗi lượt đặt lịch khoảng 30 request API, mỗi lượt khám khoảng 60 request (đa số là đọc) → khoảng 135.000 request/ngày. Giờ cao điểm 7–9 giờ chiếm 30% lưu lượng → trung bình khoảng 11 request/giây, nhân hệ số đột biến 3 → **khoảng 35 request/giây**. Mỗi người dùng đang hoạt động gửi trung bình một request mỗi 4–5 giây → khoảng 150 người dùng đồng thời.
> 
> | Thông số                                     | Mức cơ sở (1x — Baseline) | Mức cao điểm (5x) | Mức đột biến (10x) | Ghi chú / Cơ sở ước tính                                                                         |
> | :------------------------------------------- | :-----------------------: | :---------------: | :----------------: | :----------------------------------------------------------------------------------------------- |
> | Bệnh nhân có tài khoản                       |           5.000           |      25.000       |       50.000       | Một cơ sở quy mô vừa; mức 5x/10x tương ứng mở rộng nhiều cơ sở                                   |
> | Bác sĩ / nhân viên                           |          50 / 20          |     250 / 100     |     500 / 200      | 30 lượt khám/bác sĩ/ngày                                                                         |
> | Lượt khám / ngày                             |           1.500           |       7.500       |       15.000       |                                                                                                  |
> | Người dùng đồng thời (CCU)                   |        khoảng 150         |    khoảng 750     |    khoảng 1.500    | Giờ cao điểm buổi sáng                                                                           |
> | Lưu lượng request (RPS, đỉnh)                |         khoảng 35         |    khoảng 175     |     khoảng 350     | Read : Write ≈ 90 : 10                                                                           |
> | Yêu cầu đặt lịch đồng thời vào một khung giờ |            10             |        50         |        100         | Kịch bản tranh chấp dùng cho BO-02                                                               |
> | Lượt gọi AI / ngày                           |       khoảng 2.500        |   khoảng 12.500   |   khoảng 25.000    | 1.500 tóm tắt trước khám + 1.000 gợi ý/hỏi đáp                                                   |
> | Tăng trưởng database / tháng                 |       khoảng 4–5 GB       |  khoảng 20–25 GB  |    khoảng 45 GB    | Ước tính 100 KB/lượt khám gồm bản ghi, lịch sử phiên bản và chỉ mục; cần đo lại bằng dữ liệu thử |
> | Tăng trưởng tệp / tháng                      |       khoảng 4–5 GB       |  khoảng 20–25 GB  |    khoảng 45 GB    | 20% lượt khám có một tệp PDF khoảng 500 KB                                                       |
> 
> Môi trường staging chạy với dữ liệu giả và lượng dữ liệu nhỏ hơn nhiều; các mức trên dùng cho load test và lập luận dung lượng. Mức 10x không bắt buộc đạt NFR hiệu năng, nhưng phải xác định được nút cổ chai và hệ thống giảm tải có kiểm soát.
> 
> ---
> 

## TODO

- TBD: remaining sections
- TBD: review with team

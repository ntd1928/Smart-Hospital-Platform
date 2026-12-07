# Bàn giao: trạng thái hiện tại và cách làm tiếp

Cập nhật 07/12/2026 theo `main` tại `33f5455`. Tài liệu giúp cả nhóm biết đợt hoàn thiện đang làm gì, đã đến đâu, ai cần làm gì tiếp và làm như thế nào. Cập nhật lại sau mỗi PR được merge. Không ghi secret, mật khẩu, account ID thật hay thông tin cá nhân vào file này.

## 1. Mục tiêu của đợt hoàn thiện

- Hoàn tất toàn bộ phần code trong repo theo [BRD](../BRD.md): luồng khám ngoại trú end-to-end, AI Assistant chỉ đọc, vận hành trên AWS.
- Sau khi bàn giao, thành viên phụ trách deploy chỉ cần tài khoản AWS và domain, làm theo runbook rồi đo và ghi lại số liệu. Không phải sửa code.
- Ngân sách AWS 150 USD/tháng, có cảnh báo ở mức 80%.
- AI dùng một nhà cung cấp LLM có endpoint tương thích OpenAI; đổi nhà cung cấp chỉ cần đổi cấu hình, không sửa code.
- Phạm vi chi tiết xem [requirements](../requirements.md) và BRD; lộ trình theo tuần xem [PLAN](../PLAN.md).

Backend là bản tách từ một hệ thống lõi FHIR mã nguồn mở theo giấy phép Apache-2.0. Nguồn gốc, phiên bản và các file đã sửa được ghi trong [UPSTREAM](../architecture/UPSTREAM.md). Phần do nhóm viết và phần kế thừa phải được ghi đúng như vậy trong báo cáo.

## 2. Trạng thái nhanh

Công việc được chia thành các giai đoạn G0–G6. Mỗi giai đoạn có một nhánh và một PR, chỉ merge khi đạt toàn bộ gate ở mục 5.

| Giai đoạn | Nội dung                                                                                                     | Nhánh / PR                                       | Trạng thái                         |
| --------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ | ---------------------------------- |
| G0        | Đưa `main` về xanh: sửa lỗi typecheck và các bug chạy thật đi kèm, cập nhật test lỗi thời, thêm job CI Infra | PR #3                                            | Đã merge `1d5639e`, CI `main` xanh |
| G1        | Gỡ blocker deploy lần đầu: BootstrapTask, seed staging, TLS tới RDS, thời gian boot, email, pool DB          | PR #4                                            | Đã merge `d1904dc`, CI `main` xanh |
| G3        | Vận hành và CD: alarm, dashboard, budget, WAF, autoscaling, secret AI, role GitHub OIDC, workflow deploy     | PR #5                                            | Đã merge `33f5455`, CI `main` xanh |
| G2        | Hardening trong app: rate limit, request log JSON, healthcheck sâu, security header cho nginx                | `feat/runtime-hardening`                         | Làm tiếp theo                      |
| G4        | AI Assistant FR-21–FR-24: tóm tắt trước khám, gợi ý chuyên khoa, hỏi đáp hồ sơ, quản trị AI                  | `feat/ai-assistant`                              | Chưa bắt đầu                       |
| G5        | FR-20 đính kèm PDF; công cụ kiểm chứng NFR (E2E toàn luồng, đặt lịch đồng thời, k6, fault, restore, ZAP)     | `feat/encounter-attachments`, `test/nfr-tooling` | Chưa bắt đầu                       |
| G6        | Tài liệu bàn giao cuối: runbook hoàn chỉnh, TEST-PLAN, COST, cập nhật cột trạng thái BRD                     | `docs/deploy-handoff`                            | Chưa bắt đầu                       |

Thứ tự thực hiện: G0 → G1 → G3 → **bàn giao sớm để dựng stack** → G2 → G4 → G5 → G6. Mốc dự kiến hoàn tất code khoảng 24/12/2026.

Sau khi CD đã được cấu hình, G2/G4/G5 merge vào `main` sẽ tự lên staging.

## 3. Đã làm được gì

### G0 — `main` xanh trở lại (PR #3)

Trước G0, CI xanh lần cuối vào 22/10, và từ 27/11 typecheck có 124 lỗi. Nhiều lỗi trong số đó là bug chạy thật:

- Outcome 403 bị tạo sai kiểu, nên trả về sai mã lỗi.
- Tham số tìm kiếm nằm ngoài `filters`, khiến bước kiểm tra trùng lịch quét toàn bộ Appointment/Slot.
- Thao tác lâm sàng ghi qua repository của người dùng nên bị policy chặn (403).
- Resource lưu xong bị mất `meta.project`.
- Transaction bundle không nguyên tử.
- Slot bị coi là trùng với chính Appointment của nó.
- Một số trường không hợp lệ theo FHIR R4. Ghi chú audit được chuyển sang extension `urn:smart-hospital:audit-note`.

Ở app: dữ liệu lịch được làm mới sau mỗi lần ghi, phiên bị thu hồi thì quay về form đăng nhập, form MedicationStatement có thêm lựa chọn `entered-in-error`.

Test: cập nhật các check API/E2E lỗi thời và thêm check cho audit, transaction nguyên tử, đặt lịch chuyển Slot `busy`. CI có thêm job **Infra** (`npm run verify:infra`).

Kết quả: CI trên `main` xanh lần đầu kể từ 22/10 (Quality, Integration, Infra).

### G1 — Deploy lần đầu không còn bị chặn (PR #4)

- **Khởi tạo database cloud:** ECS task chạy một lần (`BootstrapTask`) và script `scripts/cloud/run-bootstrap.sh`.
  - Seed có hai chế độ: `SEED_TARGET=local` (mặc định) và `staging`.
  - Staging bắt buộc mật khẩu demo sinh trong Secrets Manager và in manifest ID ra log thay vì ghi file.
- **Super-admin:** trên staging không bao giờ được tạo bằng thông tin mặc định. API và bootstrap dùng chung credential sinh trong Secrets Manager, và seed staging từ chối chạy nếu thiếu credential này.
- **Kết nối và cấu hình:**
  - TLS tới RDS xác thực bằng CA bundle công khai của AWS, ghim SHA-256 trong test.
  - Tắt gửi email.
  - Giới hạn pool PostgreSQL 20 kết nối mỗi task.
  - Cho phép `desiredCount: 0` cho lần deploy đầu.
  - Start period 300 s, grace period 600 s.
- **Số đo local** (giới hạn 0,5 vCPU / 1 GiB như Fargate, PostgreSQL trống):

  | Kịch bản                             | Thời gian |
  | ------------------------------------ | --------- |
  | Bootstrap                            | 199–205 s |
  | API sau bootstrap                    | 7–8 s     |
  | API boot lần đầu không qua bootstrap | 188 s     |

  Đây không phải số đo trên AWS.

### G3 — Vận hành và CD (PR #5)

- **Alarm:** 13 alarm gửi email qua SNS, báo cả lúc lỗi và lúc hồi phục. Gồm:
  - API không còn task khỏe, 5xx > 5%, p95 > 1 s.
  - CPU/memory ECS.
  - CPU/dung lượng/kết nối RDS.
  - CPU/memory Redis.
  - Lỗi dependency, 429 tăng đột biến, tỉ lệ AI fallback.
- **Giám sát:** metric filter đọc log JSON của API, dashboard `<stack>-operations` và 5 saved query Logs Insights.
- **Chi phí:** budget 150 USD/tháng, báo khi thực tế vượt 80% và dự báo vượt 100%.
- **Co giãn và bảo vệ:**
  - Autoscaling API theo CPU 60%, từ 1 đến 3 task.
  - WAF trên ALB: rate limit theo IP và các bộ luật managed.
  - Phiên bản Binary cũ trên S3 hết hạn sau 30 ngày.
- **AI:** secret `AiApiKey` chỉ inject vào API; AI tắt mặc định.
- **CD:**
  - Role GitHub OIDC chỉ tin environment `staging` của repo này và chỉ được assume các role bootstrap của CDK.
  - `.github/workflows/deploy.yml`: deploy sau khi CI trên `main` đạt, chạy smoke test, có rollback bằng cách chạy tay một commit cũ.
  - Workflow tự bỏ qua cho tới khi được cấu hình.
- **Đã kiểm bằng:** template test, synth và actionlint. **Chưa chạy trên AWS thật.**

## 4. Việc của thành viên deploy (bắt đầu được ngay)

Runbook đầy đủ ở [infra/aws/README.md](../../infra/aws/README.md).

Cần chuẩn bị:

- Tài khoản AWS có quyền chạy CDK.
- Hosted zone Route 53.
- Chứng chỉ ACM cùng region, phủ cả `app.<zone>` và `api.<zone>`.
- Docker (build image amd64), Node theo `.nvmrc`, npm 11.21.1, AWS CLI v2 và bash (Linux, macOS, WSL hoặc Git Bash).

Các bước:

1. `npm ci --prefix infra/aws`, chép `infra/aws/cdk.config.example.json` thành `infra/aws/cdk.config.json` và điền giá trị thật. File này bị Git bỏ qua; không commit.
2. `cdk bootstrap` account/region một lần.
3. Deploy với `"desiredCount": 0`.
4. Chạy `scripts/cloud/run-bootstrap.sh --stack <stackName> --region <region> --save-manifest .runtime/demo.staging.json`.
5. Đổi `"desiredCount": 1` và deploy lại.
6. Xác nhận email đăng ký SNS gửi tới `alarmEmail`. Chưa xác nhận thì không nhận được cảnh báo.
7. Kiểm tra bằng `scripts/cloud/smoke-test.sh --app-url <AppUrl> --api-url <ApiUrl>`.
8. Cấu hình CD trên GitHub:
   - Tạo environment `staging` có reviewer bắt buộc và chỉ cho nhánh `main`.
   - Thêm repository variables `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN` (lấy từ output `GitHubDeployRoleArn`) và `CDK_CONFIG_JSON` (nội dung `cdk.config.json`, `desiredCount` ≥ 1).
9. Khi G4 đã merge: nhập key AI vào secret `AiApiKey` theo mục "AI provider key" của runbook, rồi bật `aiEnabled` cùng `aiBaseUrl`/`aiModel` trong config.

Mật khẩu tài khoản demo nằm trong secret `DemoPasswordSecretArn`; mật khẩu super-admin nằm trong `BootstrapAdminSecretArn`. Chỉ đọc qua AWS và không dán vào issue hay chat.

Bằng chứng cần ghi (đưa vào issue/PR, không kèm secret):

- Thời gian deploy lần đầu; thời gian bootstrap và boot API thật trên Fargate.
- Kết quả smoke test.
- Ảnh dashboard; một email alarm thử.
- Run CD đầu tiên; một lần rollback thử.
- Chi phí sau một tuần.

Lưu ý chi phí: `desiredCount: 0` chỉ dừng task ECS. RDS, Redis, NAT gateway, ALB và WAF vẫn tính phí. Budget theo dõi chi phí của toàn account.

## 5. Cách làm việc và điều kiện merge

- Mỗi giai đoạn tạo một nhánh từ `main` mới nhất, mở PR, đạt gate, squash merge rồi xoá nhánh. Chờ CI trên `main` xanh mới bắt đầu nhánh tiếp theo.
- Commit đúng ngày thực tế. Mô tả PR ghi lệnh đã chạy và kết quả, tách riêng local và hosted. Chỉ ghi "đạt" khi có kết quả chạy thật.

| Gate | Điều kiện                                                                                                                                                        |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q    | `npm run typecheck`, `lint`, `format:check`, `npm test`, `build` đạt                                                                                             |
| I    | `docker compose up --build -d --wait --wait-timeout 600` → `npm run test:api`, `npm run test:e2e` đạt; `npm run verify:infra` đạt                                |
| C    | Mọi job CI trên PR xanh (Quality, Integration, Infra)                                                                                                            |
| S    | Chỉ file của giai đoạn; `git diff --check` sạch; không stage `.env`, `.runtime`, `cdk.config.json`, `cdk-outputs.json`, thư mục cấu hình của IDE/công cụ cá nhân |
| K    | Không có key, mật khẩu, token trong diff; quét bằng gitleaks (Docker) trên các commit của nhánh                                                                  |
| N    | File mới không nêu tên codebase tham khảo, trừ header giấy phép SPDX của file port và tiền tố biến môi trường `MEDPLUM_` mà config loader đọc                    |
| D    | Thay đổi API, kiến trúc, vận hành được cập nhật vào docs tương ứng; link nội bộ trỏ tới file có thật                                                             |
| M    | Squash merge với message rõ ràng, xoá nhánh, CI trên `main` xanh                                                                                                 |

Chạy kiểm tra đầy đủ trên máy local:

```bash
docker compose up --build -d --wait --wait-timeout 600
mkdir -p .runtime && docker compose cp seed:/app/.runtime/demo.json .runtime/demo.json
E2E_EXTERNAL_SERVER=1 npm run verify
docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.7
docker run --rm -v "$PWD/scripts/cloud:/mnt:ro" koalaman/shellcheck:v0.10.0 /mnt/run-bootstrap.sh /mnt/smoke-test.sh
```

## 6. Việc tiếp theo (đủ chi tiết để người khác tiếp tục)

### G2 — Hardening trong app (`feat/runtime-hardening`)

- **Rate limit:** port middleware rate limit của hệ thống lõi.
  - Giữ header SPDX, cập nhật `UPSTREAM.md` và manifest.
  - Dùng `getRateLimitRedis()` cùng các key config sẵn có (`rateLimitsEnabled`, `defaultRateLimit`, `defaultAuthRateLimit`, `defaultLoginRateLimit`). Vượt ngưỡng trả 429 dạng OperationOutcome.
  - **Bắt buộc cấu hình `trust proxy` (1 hop sau ALB).** Nếu thiếu, `req.ip` là IP của ALB và mọi người dùng chung một hạn mức.
- **Request log JSON:** mỗi request ghi một dòng `msg: "request"` gồm `method`, `path` (không kèm query string để tránh lộ PHI), `status`, `durationMs`, `requestId`. Bật/tắt bằng `logRequests`.
- **Healthcheck:**
  - `/healthcheck` vẫn trả 200 cho ALB, để lỗi database không làm vòng kill task, nhưng `ok` phải phản ánh trạng thái dependency.
  - `?deep=1` trả 503 khi PostgreSQL hoặc Redis lỗi và ghi log `msg: "dependency unhealthy"` kèm `dependency`.
- **nginx (`docker/nginx.conf`):** thêm CSP, HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy` và `frame-ancestors`.
- **Gate riêng:**
  - Test vượt ngưỡng trả 429.
  - Log không chứa query string.
  - `?deep=1` trả 503 khi `docker compose stop redis` và 200 sau khi chạy lại.
  - `curl -I` thấy đủ header.

### G4 — AI Assistant (`feat/ai-assistant`)

- **Kiến trúc:**
  - Interface `LlmProvider` cùng một adapter dùng chung cho chuẩn OpenAI-compatible `chat/completions`.
  - Cấu hình qua `aiEnabled`, `aiBaseUrl`, `aiModel`, `aiApiKey`, `aiTimeoutMs`, hạn mức lượt/token theo ngày và đơn giá token.
  - Bên nào không có endpoint tương thích thì thêm một adapter cùng interface, không sửa operation hay UI.
- **Key:** không bao giờ nằm trong Git, issue hay log. Local đặt trong `.env` (đã bị ignore); AWS đặt trong secret `AiApiKey`. Không gửi key qua kênh chat/issue; nếu đã từng gửi thì tạo key mới và thu hồi key cũ trước buổi demo.
- **Guardrails:**
  - Prompt chỉ dựng từ trường lâm sàng tối thiểu, không có tên, liên hệ, địa chỉ hay định danh.
  - Mọi trích dẫn phải thuộc tập bản ghi đã gửi.
  - Luật dấu hiệu nguy hiểm chạy trước LLM.
  - Đầu ra sai định dạng thì dùng fallback.
- **Hạn mức và audit:** đếm lượt và token theo người dùng/ngày bằng Redis, vượt hạn mức trả 429. Mỗi lượt ghi log `msg: "ai.call"` gồm `skill`, `model`, `outcome`, `latencyMs`, `inputTokens`, `outputTokens`, `costUsd`; không ghi prompt hay nội dung hồ sơ.
- **Operations:**
  - `POST /Patient/$pre-visit-summary` (Doctor/Admin, kiểm tra phân công trước khi gọi LLM).
  - `POST /HealthcareService/$suggest` (Patient).
  - `POST /Patient/$ask-record` (Patient, chỉ hồ sơ của chính mình).
  - `aiEnabled=false` thì mọi operation trả fallback.
- **Đánh giá:** `npm run eval:ai` xuất `docs/reports/AI-EVAL.md`. Yêu cầu: trích dẫn hợp lệ 100%, recall dị ứng 100%, recall dấu hiệu nguy hiểm 100%, lộ dữ liệu trái quyền bằng 0.
- **Tài liệu:** viết lại `docs/research/AI-RESEARCH.md` theo phương án đã chọn.

### G5 — FR-20 và công cụ NFR

- **FR-20:**
  - Thêm DocumentReference vào API và policy.
  - Đính kèm PDF vào Encounter; bệnh nhân tải qua URL có thời hạn.
  - Log server đang có cảnh báo "Generating temporary signing key" cho URL storage; phải cấu hình khoá ký cố định hoặc dùng presigned URL của S3 khi làm phần này.
- **Kiểm thử luồng:**
  - Check API và Playwright cho toàn luồng khám (đo BO-03).
  - Test đặt lịch đồng thời (N=20 trong CI, N=100 trên staging).
  - k6 ở các mức 1x/5x/10x.
- **Kịch bản trên AWS:** fault (dừng task, reboot RDS, chặn Redis, chặn S3), restore drill, workflow ZAP chạy tay.
- **Báo cáo:** có mẫu báo cáo trong `docs/reports/`.

### G6 — Tài liệu bàn giao cuối

- Runbook hoàn chỉnh.
- `docs/operations/TEST-PLAN.md` (NFR → script → nơi ghi kết quả).
- `docs/operations/COST.md` (hạ tầng và LLM).
- Cập nhật cột trạng thái BRD, `PLAN.md` và file này.

## 7. Lưu ý và rủi ro đã biết

- **Tên trường log là hợp đồng giữa API và hạ tầng.** Metric filter, alarm và dashboard đọc đúng tên trường, nên đổi tên ở code thì phải sửa cả `infra/aws/src/stack.ts` và bảng trong runbook (mục Operations).
- **WAF:** luật giới hạn body 8 KB chỉ đếm, không chặn, vì FHIR bundle và upload Binary lớn hơn. Khi chạy load test, thêm IP máy test vào `wafAllowlistCidrs`; nếu không, rate limit 3000 request/5 phút/IP sẽ chặn.
- **Migration:** chỉ chạy tiến. Chỉ rollback code qua một migration khi migration đó tương thích ngược.
- **Email:** đã tắt trên staging, nên không có email mời hay đặt lại mật khẩu. Tài khoản demo dùng mật khẩu sinh sẵn.
- **Dữ liệu:** toàn bộ là giả lập. Không đưa dữ liệu bệnh nhân thật lên staging.
- **Bằng chứng:** số đo local và kết quả CI không thay thế số đo trên AWS. Mọi chỉ tiêu NFR phải đo lại trên staging.

## 8. Tài liệu liên quan

| Tài liệu                                                                       | Nội dung                                               |
| ------------------------------------------------------------------------------ | ------------------------------------------------------ |
| [BRD](../BRD.md), [requirements](../requirements.md)                           | Phạm vi, yêu cầu chức năng và phi chức năng            |
| [PLAN](../PLAN.md)                                                             | Lộ trình theo tuần và tiêu chí nghiệm thu              |
| [infra/aws/README.md](../../infra/aws/README.md)                               | Runbook AWS: cấu hình, deploy, bootstrap, vận hành, CD |
| [CONTEXT](../development/CONTEXT.md)                                           | Bối cảnh kỹ thuật dùng chung                           |
| [CI](../development/CI.md), [DOCKER](../development/DOCKER.md)                 | CI/CD và chạy bằng Docker                              |
| [ARCHITECTURE](../architecture/ARCHITECTURE.md), [API](../architecture/API.md) | Kiến trúc, quyết định, API                             |
| [UPSTREAM](../architecture/UPSTREAM.md)                                        | Nguồn gốc mã kế thừa và giấy phép                      |

# CI/CD

[ci.yml](../../.github/workflows/ci.yml) kiểm tra mọi PR và push. [deploy.yml](../../.github/workflows/deploy.yml) deploy `main` lên staging sau khi CI của push vào `main` đạt, hoặc deploy một commit của `main` khi chạy tay (rollback). Workflow deploy chỉ hoạt động khi đã deploy tay lần đầu và cấu hình environment/variables theo [hướng dẫn AWS](../../infra/aws/README.md#continuous-deployment); chưa có run hosted nào của workflow này.

## Pipeline

[ci.yml](../../.github/workflows/ci.yml) chạy trên PR, push main/develop và thao tác Run workflow. Quality chạy trước Integration; Infra chạy song song:

| Check       | Thực hiện                                                                                                                           |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Quality     | Node theo .nvmrc, npm 11.21.1, npm ci, typecheck, lint, format, unit tests, build                                                   |
| Integration | Runner riêng, cài Chromium, build/chạy toàn bộ Compose (PostgreSQL, Redis, seed, API, Nginx), healthcheck, API tests, browser E2E   |
| Infra       | `npm run verify:infra`: cài dependency riêng của `infra/aws`, typecheck, unit test CDK và `cdk synth` với `cdk.config.example.json` |

Integration dùng cùng stack Compose demo để giữ REPEATABLE READ, Redis password/AOF và healthcheck. Seed phải hoàn tất trước API, Nginx chờ API healthy. CI copy fixture từ volume seed sang host trước khi test; E2E_EXTERNAL_SERVER=1 buộc browser kiểm tra SPA Nginx, không khởi động Vite. Mỗi job chạy trên GitHub-hosted Ubuntu 24.04 sạch, không đụng database local/staging. Đầu tiên seed/migration FHIR có thể mất vài phút. Xem [Docker](DOCKER.md).

Không chạy test:persistence trong CI nền tảng vì script restart dịch vụ; chạy riêng local với API đã dừng khi cần kiểm tra volume. Unit/API/E2E hiện không thay thế load test, đánh giá bảo mật đầy đủ hoặc kiểm thử hạ tầng cloud.

## Quyền và dữ liệu

GITHUB_TOKEN chỉ có contents:read (job deploy thêm `id-token: write` để lấy OIDC token), checkout không giữ credential; không dùng pull_request_target và không yêu cầu secret; cấu hình deploy là repository variables không chứa bí mật. Actions khóa theo commit SHA; Dependabot đề xuất cập nhật hàng tuần, vẫn cần review. Cache chỉ npm cache, không cache database/phiên đăng nhập.

Không upload artifact tự động: browser trace/screenshot có thể chứa token phiên. Report chỉ lưu tạm trên runner, bị mất khi runner được thu hồi. Log CI chỉ dùng kết quả test với dữ liệu giả. Không dùng workflow này với tài khoản, API URL hoặc secret môi trường thật. Không xuất `.runtime`, `.env`, binary hay database ra artifact.

Hủy run cũ cùng PR/branch khi có run mới; timeout giới hạn thời gian. Docker dừng ở bước always, runner bị hủy sẽ được GitHub thu hồi. CI không publish artifact; image chỉ được build và đẩy lên ECR trong job deploy.

## Kiểm chứng và merge

Trên local: làm theo README rồi chạy `npm run verify`. Lint workflow bằng [actionlint](https://github.com/rhysd/actionlint), ví dụ `docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.7`. Chạy local xác nhận các lệnh, nhưng không chứng minh môi trường GitHub-hosted đã đạt.

Sau push, vào Actions kiểm tra cả ba check và nhật ký. Maintainer bật branch protection/ruleset yêu cầu PR, reviewer và Quality/Integration/Infra. Job Infra tắt telemetry CDK (`CDK_DISABLE_CLI_TELEMETRY`), không cần AWS credential vì chỉ synth. Chưa cấu hình những thiết lập remote này từ source; chưa có hosted run trước khi push. Nếu workflow không được chạy do Actions policy, maintainer phải cho phép các official actions đã pin.

## Deploy staging

| Bước          | Thực hiện                                                                                                                                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kích hoạt     | `workflow_run` khi CI hoàn tất thành công cho push vào `main` của chính repo (PR và fork không kích hoạt) và đã có variable `AWS_DEPLOY_ROLE_ARN` (chưa có thì job bị bỏ qua), hoặc Run workflow với `ref` |
| Kiểm tra ref  | Commit phải nằm trong lịch sử `main` (`git merge-base --is-ancestor`)                                                                                                                                      |
| Phê duyệt     | Job dùng environment `staging`; reviewer bắt buộc và chỉ cho branch `main` được cấu hình trên GitHub                                                                                                       |
| Danh tính AWS | GitHub OIDC (`id-token: write`) assume role `GitHubDeployRoleArn`; role chỉ tin repo và environment này, chỉ assume được role bootstrap `cdk-*`; không lưu access key trong GitHub                         |
| Deploy        | `cdk deploy` dựng image `server`/`seed`/`web` (CDK asset, ECR) và cập nhật stack; một deploy tại một thời điểm (`concurrency`)                                                                             |
| Smoke test    | `scripts/cloud/smoke-test.sh`: `/healthcheck?deep=1` có PostgreSQL/Redis, `/config/public` có project demo, app trả về SPA; bỏ qua khi `desiredCount` là 0                                                 |
| Báo cáo       | Job summary ghi trigger, ref, commit, URL app/API, dashboard                                                                                                                                               |

Rollback: ECS circuit breaker tự rollback khi task mới không healthy; muốn quay về bản trước thì Run workflow với commit cũ của `main`. Migration chỉ chạy tiến; chỉ rollback qua migration tương thích ngược.

Tham khảo chính thức: [workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax), [secure use](https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions).

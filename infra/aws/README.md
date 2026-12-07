# AWS staging infrastructure

This CDK baseline defines an AWS network and application stack for Smart Hospital. It adapts AWS infrastructure patterns from Medplum's `packages/cdk` at commit `9cefcc93856c171cfacc630c7e8a66905919809f` (Medplum 5.2.14). Source attribution and the separate application runtime pin are recorded in [UPSTREAM.md](../../docs/architecture/UPSTREAM.md). The application remains on Medplum 5.2.7.

The CDK library and CLI are pinned to 2.278.0 and 2.1149.0. The upstream checkout uses an earlier CDK library; the infrastructure package uses the current patched release for its own code.

## What the stack creates

- A VPC with public, private application, and isolated data subnets. API and web tasks run without public IPs; one NAT gateway provides general outbound access and an S3 gateway endpoint keeps binary traffic on the AWS network.
- Two ECS/Fargate services built from the repository's `server` and `web` Docker targets. One Application Load Balancer redirects HTTP to HTTPS and routes `app.<zone>` and `api.<zone>` by host name.
- PostgreSQL 16 RDS with private access, client-enforced TLS, encryption at rest, generated credentials in Secrets Manager, seven-day automated backups, deletion protection, and retained storage.
- A private Redis OSS replication group with TLS, AUTH token in Secrets Manager, and a one-day snapshot window.
- A versioned, private, TLS-only S3 bucket used by the API's FHIR Binary storage. Binary uploads stream through the authenticated FHIR API; downloads use short-lived S3 presigned URLs. The ECS task role can read, write, and delete only objects under `binary/*`, and bucket CORS allows the configured app hostname. Local and Docker configurations continue using filesystem storage and signed `/storage` routes.
- A one-off `BootstrapTask` built from the `seed` Docker target (0.5 vCPU, 1 GiB). It is not a service: it runs only when started by `scripts/cloud/run-bootstrap.sh`, in the private subnets with its own security group allowed into PostgreSQL and Redis, and logs to `/smart-hospital/<environment>/bootstrap`. It applies database migrations and creates the demo project and accounts with `SEED_TARGET=staging`.
- CloudWatch log groups, VPC flow logs, a basic API target health alarm, and Route 53 aliases.

API and bootstrap containers verify the RDS TLS certificate with the public RDS CA bundle committed at `docker/certs/rds-global-bundle.pem` (from `https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem`, SHA-256 `90a6f1a7978a1b1b096dca6c57511ca48d3b8cf052f8e704baf358f34ea2f21b`, pinned by a template test) through `NODE_EXTRA_CA_CERTS`. Outbound email is disabled (`MEDPLUM_EMAIL_PROVIDER=none`): no invitation or password-reset mail is sent, and demo accounts use the generated password described below. Each task caps its PostgreSQL pool at `databaseMaxConnections`.

This is a staging foundation, not a production availability design. It uses one NAT gateway, a single-AZ database, one Redis node, and one task per service by default. It does not create a CI/CD pipeline or deploy itself. Running it creates billable AWS resources. No real patient data should be used until the cloud security, backup restore, operational, and privacy requirements have been reviewed.

## Configure and synthesize

Use Node from the repository `.nvmrc` and npm 11.21.1.

```powershell
npm ci --prefix infra/aws
Copy-Item infra/aws/cdk.config.example.json infra/aws/cdk.config.json
```

Edit `infra/aws/cdk.config.json` with the target AWS account and region, two Availability Zone names for that account/region, a bootstrap administrator email, an existing Route 53 hosted zone ID/name, and an ACM certificate ARN in the same account/region that covers both configured subdomains. The example values are placeholders and cannot be deployed.

| Field                                                                                                                                      | Meaning                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `desiredCount`                                                                                                                             | Tasks per API/web service. `0` for the first deployment (see below), then `1` or more.                                           |
| `supportEmail`                                                                                                                             | Optional sender shown in system messages, e.g. `Smart Hospital <no-reply@example.com>`. Defaults to `no-reply@<hostedZoneName>`. |
| `databaseMaxConnections`                                                                                                                   | Optional PostgreSQL pool size per task, 5–50, default 20. The `db.t4g.small` instance allows roughly 225 connections.            |
| The config file is ignored by Git. CDK uses the normal AWS credential chain; credentials and secret values do not belong in the JSON file. |

Synthesize the placeholder template locally:

```powershell
npm run verify:infra
```

`verify:infra` installs the isolated CDK package, typechecks it, runs template tests, and synthesizes using the example config. Synthesis does not deploy or contact AWS. To inspect the target configuration before deployment, bootstrap the account/region once and run:

```powershell
npm run diff --prefix infra/aws -- -c config=cdk.config.json
```

After reviewing the diff, deploy explicitly with:

```powershell
npm run deploy --prefix infra/aws -- -c config=cdk.config.json
```

Deployment builds Docker assets from the repository root and requires Docker plus AWS credentials with the necessary CDK, ECS, EC2, RDS, ElastiCache, S3, ACM, Route 53, IAM, Secrets Manager, and CloudWatch permissions. No deployment has been run as part of adding this code.

## First deployment and bootstrap

An empty database has no demo project, so the sign-in page cannot load its configuration until the bootstrap task has run. Start the first deployment without API/web tasks:

1. Keep `"desiredCount": 0` (the example value) and deploy. CDK creates the network, database, Redis, bucket, secrets, both services with zero tasks and the `BootstrapTask` definition.
2. From a bash shell (Linux, macOS, WSL or Git Bash) with AWS CLI v2 and the same credentials, run:

   ```bash
   scripts/cloud/run-bootstrap.sh --stack SmartHospitalStaging --region us-west-2 --save-manifest .runtime/demo.staging.json
   ```

   The script reads the stack outputs, starts the task in the private subnets without a public IP, waits until it stops (default limit 30 minutes), prints the last log lines and exits non-zero if the container failed. `--save-manifest` stores the seeded resource IDs from the task log (no passwords) in the ignored `.runtime` directory. Re-running is safe: existing records are kept and existing account passwords are not changed. On an empty database, whichever of the bootstrap task and the API starts first creates the super-admin; both receive the generated `BootstrapAdminSecretArn` credentials, and the staging seed refuses to run without them, so the account is never created with built-in default credentials.

3. Set `"desiredCount": 1` and deploy again.
4. The demo accounts `admin@hospital.test`, `doctor1@hospital.test`, `doctor2@hospital.test`, `patient1@hospital.test` and `patient2@hospital.test` share the password generated in the `DemoPasswordSecretArn` secret (JSON key `password`). Read it through an approved AWS identity and do not paste it into tickets or chat. The demo accounts and data are fictional; do not add real patient data to this stack.

Timing: the API container has a 300 s health-check start period and the API service a 600 s load-balancer grace period. Local measurements with the Fargate task limits (Docker `--cpus=0.5 --memory=1g`, WSL2, empty PostgreSQL 16, 7 Dec 2026): bootstrap 199–205 s (two runs); API healthy 7–8 s after bootstrap; API first boot on an empty database without bootstrap 188 s (peak memory about 380 MiB). Fargate and RDS timings can differ; record the real values from the first staging deployment.

## Data and teardown

Database, Redis, bootstrap super-admin and demo-account passwords are generated by Secrets Manager and passed to ECS as task secrets. The configured admin email is the super-admin login; read its generated password from the `BootstrapAdminSecretArn` output through an approved AWS identity. Use the demo accounts, not the super-admin, for the business demo. RDS, its secret, the S3 bucket, logs, and Redis resources use retention safeguards. RDS automated backups are retained for seven days with deletion protection; Redis keeps one day of snapshots; S3 object versioning preserves prior Binary versions and delete markers. Restore RDS to a replacement instance from a point-in-time recovery or snapshot, attach it to the private data subnets/security group, verify the restored data, then update the CDK stack to use the replacement before shifting API tasks. Restore S3 object versions separately and check FHIR Binary references against the restored payloads. Test the recovery procedure in a non-production account before storing important data. Retained resources can continue to incur charges after the stack is removed; use an approved backup and cleanup procedure instead of relying on `cdk destroy` to remove them.

The server's FHIR Binary endpoints use S3 on this stack and filesystem storage in local/Docker configuration. There is no end-user medical-document upload/download screen, no cross-region replication, and no live AWS deployment yet. The API signs direct S3 download URLs with its ECS task role, so links remain valid across API task restarts until their expiry. The small single-AZ resources and one NAT gateway keep staging costs lower; enable multi-AZ and higher capacity only after workload and recovery requirements are measured.

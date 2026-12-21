# RecallX security and deployment guide

This guide describes the hardened Lambda code on the `hardening/security-reliability` branch. It is an implementation guide, not proof that an AWS account has been configured or deployed successfully.

## Required Lambda environment variables

| Function | Variable | Purpose |
|---|---|---|
| addReminder | `REMINDERS_TABLE` | DynamoDB table name (default: `Reminders`) |
| getReminders | `REMINDERS_TABLE` | DynamoDB table name |
| getUploadUrl | `REMINDERS_TABLE` | DynamoDB table name |
| getUploadUrl | `UPLOADS_BUCKET` | S3 upload bucket name (required) |
| getUploadUrl | `MAX_UPLOAD_BYTES` | Maximum image size; defaults to 5 MiB |
| processReceiptOCR | `REMINDERS_TABLE` | DynamoDB table name |
| processReceiptOCR | `TESSERACT_ROOT` | Tesseract layer root; default matches the original project layer |
| processReceiptOCR | `MAX_OCR_BYTES` | Maximum OCR input size; defaults to 5 MiB |
| sendReminderNotifications | `REMINDERS_TABLE` | DynamoDB table name |
| sendReminderNotifications | `SENDER_EMAIL` | SES-verified sender address; required |
| sendReminderNotifications | `REMINDER_TIME_ZONE` | IANA timezone for due-date calculation; defaults to UTC |

The frontend must send `contentType` and `fileSize` to `POST /upload-url`, then PUT the file using the same Content-Type used to create the presigned URL. The browser must check the upload response before reporting success.

## DynamoDB data model

The existing table uses `userId` (partition key) and `reminderId` (sort key). Each reminder stores its verified `recipientEmail`, `notificationStatus`, `dueDate`, and optional OCR fields.

The notification Lambda currently scans the table. This is suitable only for a small learning/demo dataset. For a larger workload, add a due-date GSI (for example, partition key `dueDate`, sort key `notificationStatus`) and query only today's pending reminders. Consider a dedicated queue or scheduler per reminder as volume grows.

## Least-privilege IAM checklist

Create a separate execution role for each Lambda. Do not attach AWS managed FullAccess policies.

- **addReminder:** `dynamodb:PutItem` on the Reminders table.
- **getReminders:** `dynamodb:Query` on the Reminders table and its required indexes.
- **getUploadUrl:** `dynamodb:GetItem` and `dynamodb:UpdateItem` on Reminders; `s3:PutObject` only on the intended upload bucket prefix.
- **processReceiptOCR:** `s3:GetObject` on the upload bucket prefix; `dynamodb:UpdateItem` on Reminders.
- **sendReminderNotifications:** `dynamodb:Scan` and `dynamodb:UpdateItem` on Reminders (replace Scan with Query after adding the due-date index); `ses:SendEmail` restricted to the verified sender identity.

Add CloudWatch Logs permissions for each function. Add an S3 bucket policy that blocks public access and enforces TLS. Configure the S3 trigger to invoke only the OCR function. Review exact resource ARNs and account/region values before deployment.

## Frontend and OAuth work still required

The current frontend is a single HTML file and still stores access tokens in localStorage. Before treating it as production-ready:
1. Implement OAuth authorization-code flow with PKCE and a cryptographically random `state` value; validate state on callback.
2. Prefer a backend-for-frontend or another carefully reviewed token-storage approach for a production application. Do not put a client secret in browser code.
3. Move environment-specific public settings into a build/deployment configuration and set exact Cognito callback/logout URLs and API CORS origins.
4. Ensure the frontend sends the image's actual MIME type and byte size to `POST /upload-url`, checks the S3 PUT response, and displays OCR failure states.
5. Add CSP and other appropriate security headers when hosting the frontend.

## Important delivery semantics

The notification worker uses a conditional status claim to reduce concurrent duplicate sends. Email delivery is not exactly-once: a process can crash after SES accepts an email but before DynamoDB is updated. For stronger guarantees, use an outbox/queue pattern, idempotency keys where supported, and reconciliation of stuck PROCESSING records.

The OCR function rethrows failures so the S3/Lambda retry and failure-destination configuration can handle them. Configure an appropriate retry policy and an SQS dead-letter queue or Lambda failure destination, and monitor it.

## Verification before deployment

- Confirm all Lambda runtimes and AWS SDK v3 dependencies are packaged correctly.
- Confirm the Tesseract layer binary and shared libraries match the Lambda runtime and architecture.
- Confirm S3 bucket notifications, API Gateway routes, Cognito JWT authorizer, CORS, EventBridge schedule and SES identity.
- Test with two separate Cognito users and prove that neither can read or upload against the other's reminder IDs.
- Test invalid JSON, invalid dates, oversized files, unsupported MIME types, empty OCR, missing email, SES failure, retry behavior and duplicate scheduled invocations.
- Confirm no credentials, private email addresses, access tokens or other secrets are committed.

## Scope and limitations

These changes harden the backend handlers, but they do not by themselves deploy or validate AWS resources. The existing frontend OAuth/token flow, infrastructure-as-code, automated integration tests, monitoring, and scale-oriented due-date index remain follow-up work. Do not describe this repository as production-ready until those items are implemented and tested in the target AWS account.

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

The notification Lambda queries the `DueDateStatusIndex` for the current local date instead of scanning the whole table. It collects all query pages before changing notification status because that status is the GSI sort key. For very high volume, consider a queue or per-reminder scheduler.

## Least-privilege IAM checklist

Create a separate execution role for each Lambda. Do not attach AWS managed FullAccess policies.

- **addReminder:** `dynamodb:PutItem` on the Reminders table.
- **getReminders:** `dynamodb:Query` on the Reminders table and its required indexes.
- **getUploadUrl:** `dynamodb:GetItem` and `dynamodb:UpdateItem` on Reminders; `s3:PutObject` only on the intended upload bucket prefix.
- **processReceiptOCR:** `s3:GetObject` on the upload bucket prefix; `dynamodb:UpdateItem` on Reminders.
- **sendReminderNotifications:** `dynamodb:Query` on the Reminders table and `DueDateStatusIndex`, plus `dynamodb:UpdateItem` on the table; `ses:SendEmail` restricted to the verified sender identity.

Add CloudWatch Logs permissions for each function. Add an S3 bucket policy that blocks public access and enforces TLS. Configure the S3 trigger to invoke only the OCR function. Review exact resource ARNs and account/region values before deployment.

## Frontend and OAuth security status

The frontend now uses authorization-code flow with PKCE (S256), validates a cryptographically random `state` value, and stores tokens in sessionStorage rather than localStorage. The frontend sends the actual MIME type and file size to `POST /upload-url`, checks the S3 PUT response, and loads deployment values from an ignored `frontend/config.js` file. Copy `frontend/config.example.js` to create it. SessionStorage is still accessible to same-origin JavaScript; use a backend-for-frontend with Secure, HttpOnly, SameSite cookies and a strong Content Security Policy for stronger production isolation. Do not put a Cognito client secret in browser code.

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

These changes harden the backend handlers and add a starter SAM template plus focused unit/static checks, but they do not deploy or validate AWS resources. End-to-end AWS integration tests, CloudWatch alarms/dashboards, S3 event wiring, the existing-table migration, and stronger exactly-once notification handling remain follow-up work. Do not describe this repository as production-ready until those items are implemented and tested in the target AWS account.


## Infrastructure deployment with AWS SAM

A starter SAM template is provided at `template.yaml`. It creates a new DynamoDB table and due-date/status index, private encrypted S3 bucket, API Gateway HTTP API with Cognito JWT authorizer, five Lambda functions, an OCR failure queue, and a daily EventBridge schedule. It deliberately expects an existing Cognito User Pool and a compatible Tesseract Lambda layer ARN. The table name is configurable and defaults to `RecallXReminders`, reducing the chance of colliding with the original `Reminders` table. This template creates a new table for a fresh/test stack; it does not adopt or migrate an existing table. If you need to use existing data, back it up and plan a CloudFormation resource import or a reviewed migration into the new table.

Before deploying:
1. Install and configure AWS CLI and AWS SAM CLI for the intended AWS account and region.
2. Confirm the Cognito app client is a public client with no secret, has authorization-code grant enabled, and allows scopes `openid`, `email`, and `aws.cognito.signin.user.admin`. Add the exact frontend callback and logout URLs.
3. Set `FrontendOrigin` to the exact HTTPS origin used by the frontend. The default localhost origin is for local development only.
4. Supply a Tesseract layer ARN built for Node.js 24, Amazon Linux 2023, and x86_64, and verify its binary paths match `TESSERACT_ROOT`.
5. Build and deploy from the repository root:
   ```bash
   sam build
   sam deploy --guided
   ```
   Use the parameter values for `CognitoUserPoolId`, `CognitoClientId`, `SenderEmail`, `TesseractLayerArn`, and `FrontendOrigin`. Review the change set and IAM capabilities before approving deployment.
6. Copy the `ApiBaseUrl` and `UploadBucketName` stack outputs into the frontend deployment configuration. The API base URL is an output; do not guess it.
7. Configure the S3 object-created event notification to invoke the `OcrFunctionArn` output. The template grants S3 permission to invoke the function but leaves bucket notification wiring as a post-deployment step to avoid an S3/Lambda circular dependency. Add an `s3:ObjectCreated:*` Lambda notification for the created upload bucket. If the bucket already has notifications, merge the new entry with the existing configuration; do not overwrite other event destinations.
8. Verify the SES sender identity in the same region and request production access if sending outside the SES sandbox is required.

The SAM template checks today's due reminders every five minutes. This also lets the worker recover expired PROCESSING claims after a failed invocation instead of waiting until the next day. The Lambda lock lasts 15 minutes, so an interrupted notification can be retried after the lock expires.

## Existing-table migration

The GSI only contains records with both `dueDate` and `notificationStatus`. Existing reminder items created before this branch may lack `notificationStatus` and `recipientEmail`, so they will not be eligible for notification delivery. Back up the table, then run a reviewed migration that sets `notificationStatus = PENDING` and obtains a verified recipient email for each owner. Do not guess or bulk-copy one person's email to all users. Items without a verified recipient should remain excluded until the user verifies an email. The notification worker queries the GSI for today's date; it reads all result pages before updating notification status because that status is the GSI sort key.

## OAuth configuration

The frontend now uses authorization code with PKCE (S256), a random state value, and sessionStorage for per-tab token state. The API uses the Cognito access token; the add-reminder function calls Cognito `GetUser` with that token to retrieve the verified email. The app client must allow the `aws.cognito.signin.user.admin` scope. SessionStorage reduces persistence but is still accessible to same-origin JavaScript; for a production system, consider a backend-for-frontend with Secure, HttpOnly, SameSite cookies and a strong Content Security Policy.

## Validation and release gates

Run `node --check` on every Lambda `.mjs` file and the frontend inline script. Run `sam validate --lint` after installing SAM CLI. Deploy to a non-production account and test sign-in, reminder creation, two-user data isolation, upload ownership, OCR success/failure, time-zone boundaries, SES sandbox behavior, duplicate schedule invocation and failure-queue delivery. The template is a starting point and has not been deployed or validated against your AWS account in this change.


## Automated checks included

Run `npm test` for the unit tests covering date validation, allowed upload MIME types, upload size limits, and OCR file signatures. Run `npm run validate` for JavaScript syntax checks, package manifest parsing, and those unit tests. GitHub Actions runs the same validation script on pushes to the hardening branch and pull requests targeting main. These are unit/static checks only; they do not simulate Cognito, DynamoDB, S3, SES, EventBridge or deployed IAM behavior.

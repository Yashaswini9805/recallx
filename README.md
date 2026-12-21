# RecallX

A serverless reminder app on AWS that reads receipts and notes for you. Snap a photo, RecallX extracts the text with OCR, files it against your reminder, and emails you when it's due — no servers to manage.

## How it works

1. **Sign in** — Cognito Hosted UI handles authentication (OAuth 2.0 authorization code flow)
2. **Add a reminder** — title, due date, and optionally a photo (receipt, note, label)
3. **OCR runs automatically** — the photo lands in S3, which triggers a Lambda function that runs Tesseract OCR and saves the extracted text
4. **You get notified** — a daily scheduled job checks for reminders due today and emails you via SES

## Architecture

```
┌─────────────┐      ┌──────────────┐      ┌─────────────────┐
│   Frontend   │─────▶│  API Gateway  │─────▶│  Lambda Functions │
│  (SPA, OAuth)│      │ (Cognito JWT  │      │  addReminder      │
└──────┬───────┘      │  authorizer)  │      │  getReminders     │
       │              └──────────────┘      │  getUploadUrl     │
       │                                     └────────┬─────────┘
       │                                              │
       ▼                                              ▼
┌─────────────┐                              ┌─────────────────┐
│   Cognito    │                              │    DynamoDB      │
│  User Pool   │                              │  (Reminders)     │
└─────────────┘                              └─────────────────┘
                                                       ▲
       ┌───────────────┐      ┌───────────────┐      │
       │      S3        │─────▶│ processReceipt │──────┘
       │   (uploads)    │      │ OCR (Tesseract)│
       └───────────────┘      └───────────────┘

       ┌───────────────┐      ┌───────────────┐      ┌──────┐
       │  EventBridge   │─────▶│ sendReminder   │─────▶│ SES  │
       │ (daily rule)   │      │ Notifications  │      │      │
       └───────────────┘      └───────────────┘      └──────┘
```

## Tech stack

| Layer          | Service / Tool                          |
|----------------|------------------------------------------|
| Auth           | Amazon Cognito (Hosted UI, JWT)           |
| API            | API Gateway (HTTP API) + Cognito authorizer |
| Compute        | AWS Lambda (Node.js 20.x)                 |
| Database       | Amazon DynamoDB                           |
| File storage   | Amazon S3                                 |
| OCR            | Tesseract OCR (via custom Lambda layer)   |
| Scheduling     | Amazon EventBridge                        |
| Email          | Amazon SES                                |
| Frontend       | Vanilla HTML/CSS/JS (single-page app)     |
| Region         | ap-south-1 (Mumbai)                       |

## Features

- Secure, token-based authentication via Cognito Hosted UI
- Per-user data isolation — reminders are scoped by `userId` from the JWT, never trusted from the client
- Automatic OCR on uploaded receipt/note photos
- Scheduled email reminders on due dates
- Presigned S3 URLs for direct, secure browser-to-S3 uploads (no file passes through the backend)

## Project structure

```
recallx/
├── frontend/
│   └── index.html            # Single-page app: login, list, add, upload
├── lambdas/
│   ├── addReminder/
│   │   └── index.mjs         # POST /reminders
│   ├── getReminders/
│   │   └── index.mjs         # GET /reminders
│   ├── getUploadUrl/
│   │   └── index.mjs         # POST /upload-url — generates presigned S3 URL
│   ├── processReceiptOCR/
│   │   └── index.mjs         # S3-triggered — runs Tesseract, saves extracted text
│   └── sendReminderNotifications/
│       └── index.mjs         # EventBridge-triggered — sends due-date emails via SES
└── README.md
```

## Setup

This project was built and deployed via the AWS Console for learning purposes. To reproduce it:

1. **Cognito**: create a User Pool with email sign-in, an app client (public, no secret), and a Hosted UI domain
2. **DynamoDB**: create a `Reminders` table with `userId` (partition key) and `reminderId` (sort key)
3. **Lambda**: deploy each function under `lambdas/`, attaching the appropriate IAM permissions (DynamoDB, S3, SES as needed)
4. **API Gateway**: create an HTTP API, add routes (`POST /reminders`, `GET /reminders`, `POST /upload-url`), attach a Cognito JWT authorizer to each, and enable CORS for your frontend origin
5. **S3**: create an upload bucket, add an event trigger to invoke `processReceiptOCR` on object creation
6. **Lambda layer**: attach a [prebuilt Tesseract OCR layer](https://github.com/bweigel/aws-lambda-tesseract-layer) to `processReceiptOCR`
7. **EventBridge**: create a scheduled rule (`rate(1 day)`) targeting `sendReminderNotifications`
8. **SES**: verify a sender email identity (sandbox mode is fine for testing)
9. **Frontend**: update the `CONFIG` object in `frontend/index.html` with your Cognito domain, client ID, API base URL, and serve it locally or via S3 static hosting

## Known limitations (by design, for a learning project)

- **SES sandbox mode** — recipient addresses must be verified while the account remains in the SES sandbox; request production access before sending to arbitrary users
- **IAM must be configured separately** — create and attach the least-privilege policies described in [the security and deployment guide](docs/SECURITY_AND_DEPLOYMENT.md); do not use FullAccess policies
- **Frontend deployment configuration is external** — copy `frontend/config.example.js` to the ignored `frontend/config.js` and fill in your own Cognito/API values
- **SAM template is a starter, not a verified deployment** — review `template.yaml`, configure the S3 event notification, and validate in a fresh/test AWS stack
- **Browser token storage remains a trade-off** — OAuth PKCE and state validation are implemented, but sessionStorage is accessible to same-origin JavaScript; use a backend-for-frontend for stronger production isolation
- **Notification delivery is not exactly-once** — conditional claims reduce duplicate sends, but an outbox/queue and reconciliation are recommended for stronger guarantees

## Security hardening branch

The `hardening/security-reliability` branch contains improved backend validation, Cognito-verified notification recipients, safer presigned uploads, OCR cleanup and failure status handling, conditional notification claims, OAuth PKCE/state validation, a starter AWS SAM template, per-function dependency manifests, and frontend configuration examples. See [docs/SECURITY_AND_DEPLOYMENT.md](docs/SECURITY_AND_DEPLOYMENT.md) for deployment, IAM, S3 trigger wiring, migration and release checks. Run `bash scripts/validate.sh` for local syntax checks.

## Release gates still outstanding

- Run `npm test` and `npm run validate`; review the GitHub Actions result
- Run `sam validate --lint` and resolve any template validation findings
- Deploy only to a fresh/test AWS stack after confirming the Cognito scopes, Tesseract layer, SES identity and frontend origin
- Configure the S3 object-created notification as described in the deployment guide
- Run end-to-end tests with two separate Cognito users, then verify OCR, SES delivery, retries and the failure queue
- Add CloudWatch alarms/dashboards and a production-grade notification outbox or reconciliation process before claiming production readiness

## What I learned

Building this end-to-end surfaced a lot of the non-obvious parts of serverless architecture: OAuth redirect flows and token exchange, why Lambda layers need exact file paths, how CORS preflight requests can fail silently if even one header configuration is off, and why the `DynamoDBDocumentClient` (not the raw `DynamoDBClient`) is what you want for working with plain JavaScript objects instead of DynamoDB's typed attribute format.

---

Built by [Your Name] as a hands-on AWS serverless learning project.

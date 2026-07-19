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

- **SES sandbox mode** — can currently only send to a single verified address; moving to production requires an AWS support request
- **Broad IAM permissions** — Lambdas use managed `FullAccess` policies for simplicity; a production version would scope these to least-privilege
- **Hardcoded config** — the frontend has config values inline rather than in environment variables
- **No infrastructure-as-code** — everything was built via the AWS Console; a next step would be defining this in Terraform or AWS SAM/CDK for reproducibility
- **Single notification recipient** — emails currently go to one hardcoded address rather than each user's own email

## What I'd do next

- Move to Terraform/CDK so the whole stack is reproducible and version-controlled
- Scope IAM roles to least-privilege per function
- Pull recipient email from the authenticated user's Cognito attributes instead of hardcoding it
- Move the frontend to S3 + CloudFront with a real domain
- Add CloudWatch alarms on Lambda errors and a dead-letter queue for failed OCR jobs

## What I learned

Building this end-to-end surfaced a lot of the non-obvious parts of serverless architecture: OAuth redirect flows and token exchange, why Lambda layers need exact file paths, how CORS preflight requests can fail silently if even one header configuration is off, and why the `DynamoDBDocumentClient` (not the raw `DynamoDBClient`) is what you want for working with plain JavaScript objects instead of DynamoDB's typed attribute format.

---

Built by [Your Name] as a hands-on AWS serverless learning project.

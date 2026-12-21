import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { SESClient, SendEmailCommand } from "@aws-sdk/client-ses";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ses = new SESClient({});
const TABLE_NAME = process.env.REMINDERS_TABLE || "Reminders";
const SENDER_EMAIL = process.env.SENDER_EMAIL;
const TIME_ZONE = process.env.REMINDER_TIME_ZONE || "UTC";
const LOCK_MINUTES = 15;

function localDate(timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

async function claimReminder(reminder, now) {
  try {
    await docClient.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { userId: reminder.userId, reminderId: reminder.reminderId },
      UpdateExpression: "SET notificationStatus = :processing, notificationLockExpiresAt = :lock",
      ConditionExpression: "attribute_not_exists(notificationStatus) OR notificationStatus = :pending OR (notificationStatus = :processing AND notificationLockExpiresAt < :now)",
      ExpressionAttributeValues: {
        ":processing": "PROCESSING",
        ":pending": "PENDING",
        ":lock": now + LOCK_MINUTES * 60,
        ":now": now,
      },
    }));
    return true;
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") return false;
    throw err;
  }
}

export const handler = async () => {
  if (!SENDER_EMAIL) throw new Error("SENDER_EMAIL environment variable is required.");
  const today = localDate(TIME_ZONE);
  const now = Math.floor(Date.now() / 1000);
  let lastKey;
  let scanned = 0;
  let sent = 0;
  let skipped = 0;

  const dueReminders = [];
  do {
    const result = await docClient.send(new QueryCommand({
      TableName: TABLE_NAME,
      IndexName: "DueDateStatusIndex",
      KeyConditionExpression: "dueDate = :today",
      ExpressionAttributeValues: { ":today": today },
      ExclusiveStartKey: lastKey,
      ProjectionExpression: "userId, reminderId, #title, dueDate, recipientEmail, extractedText, notificationStatus, notificationLockExpiresAt",
      ExpressionAttributeNames: { "#title": "title" },
    }));
    dueReminders.push(...(result.Items || []));
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);

  // Read all pages before changing the GSI sort-key status; otherwise a status
  // update during pagination could move an item and make page traversal unstable.
  for (const reminder of dueReminders) {
      scanned++;
      const lockExpired = reminder.notificationStatus === "PROCESSING" &&
        Number(reminder.notificationLockExpiresAt || 0) < now;
      if (!reminder.recipientEmail || reminder.notificationStatus === "SENT" ||
          (reminder.notificationStatus !== "PENDING" && !lockExpired)) {
        skipped++;
        continue;
      }

      const claimed = await claimReminder(reminder, now);
      if (!claimed) {
        skipped++;
        continue;
      }

      try {
        await ses.send(new SendEmailCommand({
          Source: SENDER_EMAIL,
          Destination: { ToAddresses: [reminder.recipientEmail] },
          Message: {
            Subject: { Data: `Reminder: ${reminder.title}`, Charset: "UTF-8" },
            Body: { Text: { Data: `Your reminder "${reminder.title}" is due today.\n\n${reminder.extractedText || ""}`, Charset: "UTF-8" } },
          },
        }));

        await docClient.send(new UpdateCommand({
          TableName: TABLE_NAME,
          Key: { userId: reminder.userId, reminderId: reminder.reminderId },
          UpdateExpression: "SET notificationStatus = :sent, notificationSentAt = :sentAt REMOVE notificationLockExpiresAt",
          ExpressionAttributeValues: { ":sent": "SENT", ":sentAt": new Date().toISOString() },
        }));
        sent++;
      } catch (err) {
        console.error("Reminder email failed", { reminderId: reminder.reminderId, name: err.name });
        await docClient.send(new UpdateCommand({
          TableName: TABLE_NAME,
          Key: { userId: reminder.userId, reminderId: reminder.reminderId },
          UpdateExpression: "SET notificationStatus = :pending REMOVE notificationLockExpiresAt",
          ExpressionAttributeValues: { ":pending": "PENDING" },
        }));
      }
  }

  console.log("Reminder notification run complete", { today, scanned, sent, skipped });
  return { statusCode: 200, body: JSON.stringify({ today, scanned, sent, skipped }) };
};
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { SESClient, SendEmailCommand } from "@aws-sdk/client-ses";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ses = new SESClient({});

const SENDER_EMAIL = "yashaswinikyashu01@gmail.com"; // keep your real one here

export const handler = async () => {
  const today = new Date().toISOString().split("T")[0];

  const result = await docClient.send(new ScanCommand({ TableName: "Reminders" }));
  const dueReminders = (result.Items || []).filter((item) => item.dueDate === today);

  for (const reminder of dueReminders) {
    try {
      await ses.send(
        new SendEmailCommand({
          Source: SENDER_EMAIL,
          Destination: { ToAddresses: [SENDER_EMAIL] },
          Message: {
            Subject: { Data: `Reminder: ${reminder.title}` },
            Body: { Text: { Data: `Your reminder "${reminder.title}" is due today.\n\n${reminder.extractedText || ""}` } },
          },
        })
      );
      console.log(`Sent email for reminder ${reminder.reminderId}`);
    } catch (err) {
      console.error(`Failed to send for ${reminder.reminderId}:`, err.message);
    }
  }

  return { statusCode: 200, body: `Processed ${dueReminders.length} reminders` };
};
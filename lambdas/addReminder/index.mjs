import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "crypto";
import { CognitoIdentityProviderClient, GetUserCommand } from "@aws-sdk/client-cognito-identity-provider";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const cognito = new CognitoIdentityProviderClient({});
const TABLE_NAME = process.env.REMINDERS_TABLE || "Reminders";
const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

function isValidDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export const handler = async (event) => {
  try {
    const claims = event?.requestContext?.authorizer?.jwt?.claims;
    const userId = claims?.sub;
    if (!userId) return json(401, { error: "Authentication is required." });

    let body;
    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return json(400, { error: "Request body must be valid JSON." });
    }

    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title || title.length > 120) {
      return json(400, { error: "Title is required and must be 120 characters or fewer." });
    }

    const dueDate = body.dueDate || null;
    if (dueDate !== null && !isValidDate(dueDate)) {
      return json(400, { error: "Due date must be a real date in YYYY-MM-DD format." });
    }

    // Access-token JWT claims normally do not contain email attributes.
    // Resolve the verified email from Cognito using the caller's own access token.
    const authorization = event.headers?.authorization || event.headers?.Authorization || "";
    const accessToken = authorization.replace(/^Bearer\\s+/i, "");
    if (!accessToken || accessToken === authorization) {
      return json(401, { error: "A valid Cognito access token is required." });
    }
    const user = await cognito.send(new GetUserCommand({ AccessToken: accessToken }));
    const attributes = Object.fromEntries((user.UserAttributes || []).map((attribute) => [attribute.Name, attribute.Value]));
    const email = attributes.email;
    if (!email || attributes.email_verified !== "true") {
      return json(400, { error: "A verified email address is required for reminder notifications." });
    }

    const item = {
      userId,
      reminderId: randomUUID(),
      title,
      dueDate,
      recipientEmail: email,
      notificationStatus: "PENDING",
      createdAt: new Date().toISOString(),
      ocrStatus: "not_started",
    };

    await docClient.send(new PutCommand({
      TableName: TABLE_NAME,
      Item: item,
      ConditionExpression: "attribute_not_exists(userId) AND attribute_not_exists(reminderId)",
    }));

    return json(201, item);
  } catch (err) {
    console.error("addReminder failed", { name: err.name });
    return json(500, { error: "Unable to create reminder. Please try again." });
  }
};
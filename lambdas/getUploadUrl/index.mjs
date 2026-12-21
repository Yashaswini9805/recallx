import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "crypto";

const s3 = new S3Client({});
const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const BUCKET = process.env.UPLOADS_BUCKET;
const TABLE_NAME = process.env.REMINDERS_TABLE || "Reminders";
const MAX_FILE_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 5 * 1024 * 1024);
const ALLOWED_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const handler = async (event) => {
  try {
    const userId = event?.requestContext?.authorizer?.jwt?.claims?.sub;
    if (!userId) return json(401, { error: "Authentication is required." });
    if (!BUCKET) {
      console.error("UPLOADS_BUCKET environment variable is missing");
      return json(500, { error: "Upload service is not configured." });
    }

    let body;
    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return json(400, { error: "Request body must be valid JSON." });
    }

    const { reminderId, contentType, fileSize } = body;
    const extension = ALLOWED_TYPES.get(contentType);
    if (typeof reminderId !== "string" || !/^[0-9a-f-]{36}$/i.test(reminderId)) {
      return json(400, { error: "A valid reminder ID is required." });
    }
    if (!extension) return json(400, { error: "Only JPEG, PNG and WebP images are supported." });
    if (!Number.isInteger(fileSize) || fileSize < 1 || fileSize > MAX_FILE_BYTES) {
      return json(400, { error: `Image must be between 1 byte and ${MAX_FILE_BYTES} bytes.` });
    }

    const existing = await docClient.send(new GetCommand({
      TableName: TABLE_NAME,
      Key: { userId, reminderId },
      ProjectionExpression: "userId, reminderId",
    }));
    if (!existing.Item) return json(404, { error: "Reminder not found." });

    const key = `${userId}/${reminderId}/${randomUUID()}.${extension}`;
    const command = new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      ContentType: contentType,
      ContentLength: fileSize,
    });
    const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 300 });

    await docClient.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { userId, reminderId },
      UpdateExpression: "SET s3Key = :key, ocrStatus = :status",
      ExpressionAttributeValues: { ":key": key, ":status": "pending" },
      ConditionExpression: "attribute_exists(userId)",
    }));

    return json(200, { uploadUrl, key, expiresIn: 300 });
  } catch (err) {
    console.error("getUploadUrl failed", { name: err.name });
    return json(500, { error: "Unable to prepare image upload. Please try again." });
  }
};
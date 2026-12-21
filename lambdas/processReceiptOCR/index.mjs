import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { execFileSync } from "child_process";
import { writeFileSync, readFileSync, unlinkSync } from "fs";
import { randomUUID } from "crypto";
import path from "path";

const s3 = new S3Client({});
const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE_NAME = process.env.REMINDERS_TABLE || "Reminders";
const LAYER_ROOT = process.env.TESSERACT_ROOT || "/opt/aws-lambda-tesseract-layer-main/ready-to-use/amazonlinux-2023";
const MAX_FILE_BYTES = Number(process.env.MAX_OCR_BYTES || 5 * 1024 * 1024);

function cleanup(filePath) {
  try { unlinkSync(filePath); } catch (err) {
    if (err.code !== "ENOENT") console.warn("Temporary file cleanup failed", { name: err.name });
  }
}

async function processRecord(record) {
  const bucket = record?.s3?.bucket?.name;
  const key = decodeURIComponent((record?.s3?.object?.key || "").replace(/\+/g, " "));
  const [userId, reminderId, fileName] = key.split("/");
  if (!bucket || !userId || !reminderId || !fileName || key.split("/").length !== 3) {
    throw new Error("Invalid upload object key.");
  }

  const suffix = randomUUID();
  const inputPath = path.join("/tmp", `recallx-input-${suffix}`);
  const outputBase = path.join("/tmp", `recallx-output-${suffix}`);
  const outputPath = `${outputBase}.txt`;

  try {
    const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!object.Body || !object.ContentLength || object.ContentLength > MAX_FILE_BYTES) {
      throw new Error("Uploaded image is empty or exceeds the configured size limit.");
    }
    const bytes = await object.Body.transformToByteArray();
    const image = Buffer.from(bytes);
    const isJpeg = image.length >= 3 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
    const isPng = image.length >= 8 && image.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isWebp = image.length >= 12 && image.toString("ascii", 0, 4) === "RIFF" && image.toString("ascii", 8, 12) === "WEBP";
    if (!isJpeg && !isPng && !isWebp) {
      throw new Error("Uploaded object is not a supported JPEG, PNG or WebP image.");
    }
    writeFileSync(inputPath, image, { mode: 0o600 });

    const env = {
      ...process.env,
      PATH: `${process.env.PATH || ""}:${LAYER_ROOT}/bin`,
      LD_LIBRARY_PATH: `${LAYER_ROOT}/lib`,
      TESSDATA_PREFIX: `${LAYER_ROOT}/tesseract/share/tessdata`,
    };
    execFileSync(`${LAYER_ROOT}/bin/tesseract`, [inputPath, outputBase], {
      env,
      timeout: 45000,
      stdio: ["ignore", "ignore", "pipe"],
    });

    const extractedText = readFileSync(outputPath, "utf8").slice(0, 20000);
    await docClient.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { userId, reminderId },
      UpdateExpression: "SET extractedText = :text, ocrStatus = :status, ocrUpdatedAt = :updated",
      ExpressionAttributeValues: {
        ":text": extractedText,
        ":status": extractedText.trim() ? "completed" : "no_text_found",
        ":updated": new Date().toISOString(),
      },
      ConditionExpression: "attribute_exists(userId)",
    }));
  } catch (err) {
    console.error("OCR processing failed", { key, name: err.name });
    try {
      await docClient.send(new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { userId, reminderId },
        UpdateExpression: "SET ocrStatus = :status, ocrUpdatedAt = :updated",
        ExpressionAttributeValues: { ":status": "failed", ":updated": new Date().toISOString() },
        ConditionExpression: "attribute_exists(userId)",
      }));
    } catch (updateErr) {
      console.error("Unable to save OCR failure status", { name: updateErr.name });
    }
    throw err;
  } finally {
    cleanup(inputPath);
    cleanup(outputPath);
  }
}

export const handler = async (event) => {
  const records = event?.Records || [];
  if (!records.length) return { statusCode: 400, body: "No S3 records supplied." };
  for (const record of records) await processRecord(record);
  return { statusCode: 200, body: JSON.stringify({ processed: records.length }) };
};
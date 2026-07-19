import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { execSync } from "child_process";
import { writeFileSync, readFileSync, unlinkSync } from "fs";

const s3 = new S3Client({});
const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const LAYER_ROOT = "/opt/aws-lambda-tesseract-layer-main/ready-to-use/amazonlinux-2023";

export const handler = async (event) => {
  const record = event.Records[0];
  const bucket = record.s3.bucket.name;
  const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, " "));

  const [userId, reminderId] = key.split("/");

  const tmpImagePath = `/tmp/input_${Date.now()}`;
  const tmpOutputBase = `/tmp/output_${Date.now()}`;

  try {
    const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const bytes = await obj.Body.transformToByteArray();
    writeFileSync(tmpImagePath, Buffer.from(bytes));

    process.env.PATH = `${process.env.PATH}:${LAYER_ROOT}/bin`;
    process.env.LD_LIBRARY_PATH = `${LAYER_ROOT}/lib`;
    process.env.TESSDATA_PREFIX = `${LAYER_ROOT}/tesseract/share/tessdata`;

    execSync(`${LAYER_ROOT}/bin/tesseract ${tmpImagePath} ${tmpOutputBase}`, {
      env: process.env,
    });

    const extractedText = readFileSync(`${tmpOutputBase}.txt`, "utf8");

    await docClient.send(
      new UpdateCommand({
        TableName: "Reminders",
        Key: { userId, reminderId },
        UpdateExpression: "SET extractedText = :text, ocrStatus = :status",
        ExpressionAttributeValues: {
          ":text": extractedText,
          ":status": "completed",
        },
      })
    );

    unlinkSync(tmpImagePath);
    unlinkSync(`${tmpOutputBase}.txt`);

    return { statusCode: 200, body: "OCR completed: " + extractedText };
  } catch (err) {
    console.error("OCR Error:", err.message);
    return { statusCode: 500, body: "Error: " + err.message };
  }
};
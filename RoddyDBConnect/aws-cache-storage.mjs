import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';

const s3 = new S3Client({});
const cloudFront = new CloudFrontClient({});

/** Save generated JSON to S3, then optionally invalidate its CloudFront path. */
export async function writeJsonCache({ bucket, key, body, distributionId }) {
  await s3.send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: body,
    ContentType: 'application/json; charset=utf-8',
    CacheControl: 'public, max-age=0, must-revalidate'
  }));

  if (distributionId) {
    await cloudFront.send(new CreateInvalidationCommand({
      DistributionId: distributionId,
      InvalidationBatch: {
        CallerReference: `${key}-${Date.now()}`,
        Paths: { Quantity: 1, Items: [`/${key.replace(/^\//, '')}`] }
      }
    }));
  }
}

/** Upload downloaded image/file bytes to the same static-site bucket. */
export async function writeAssetCache({ bucket, key, body, contentType }) {
  await s3.send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: body,
    ContentType: contentType,
    CacheControl: 'public, max-age=31536000, immutable'
  }));
}

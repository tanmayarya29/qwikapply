import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Minio from 'minio';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private minioClient: Minio.Client;
  /** Signs download links. Its address must be one the user's browser can open. */
  private linkClient: Minio.Client;
  private bucketName: string;

  constructor(private readonly config: ConfigService) {
    const endPoint = this.config.get<string>('MINIO_ENDPOINT') || 'localhost';
    const port = parseInt(this.config.get<string>('MINIO_PORT') || '9000', 10);
    // Credentials are required: no hardcoded fallbacks
    const accessKey = this.config.getOrThrow<string>('MINIO_ACCESS_KEY');
    const secretKey = this.config.getOrThrow<string>('MINIO_SECRET_KEY');
    this.bucketName = this.config.get<string>('MINIO_BUCKET') || 'qwikapply-files';

    this.minioClient = new Minio.Client({
      endPoint,
      port,
      useSSL: this.config.get<string>('MINIO_USE_SSL') === 'true',
      accessKey,
      secretKey,
    });

    // On a server the files sit on a private network, so links go through its public address. The address is part of the
    // signature, so it can't be swapped in later. With the region given, signing needs no call to the file store.
    const publicUrl = this.config.get<string>('MINIO_PUBLIC_URL');
    if (publicUrl) {
      const { hostname, port: publicPort, protocol } = new URL(publicUrl);
      const useSSL = protocol === 'https:';
      this.linkClient = new Minio.Client({ endPoint: hostname, port: publicPort ? Number(publicPort) : useSSL ? 443 : 80, useSSL, accessKey, secretKey, region: 'us-east-1' });
    } else {
      this.linkClient = this.minioClient;
    }
  }

  async onModuleInit() {
    try {
      const bucketExists = await this.minioClient.bucketExists(this.bucketName);
      if (!bucketExists) {
        this.logger.log(`Creating MinIO bucket: ${this.bucketName}`);
        await this.minioClient.makeBucket(this.bucketName);
        // Bucket stays private; access is via presigned URLs (getPresignedUrl)
      } else {
        this.logger.log(`MinIO bucket already exists: ${this.bucketName}`);
      }
    } catch (err: any) {
      this.logger.error(`Failed to initialize MinIO bucket: ${err.message}`);
    }
  }

  /**
   * Uploads a buffer under `key` unless an object with that key already exists.
   * Returns the object key either way.
   */
  async uploadBuffer(key: string, buffer: Buffer, contentType: string): Promise<string> {
    try {
      await this.minioClient.statObject(this.bucketName, key);
      return key; // already stored
    } catch (err: any) {
      if (err?.code !== 'NotFound' && err?.code !== 'NoSuchKey') throw err;
    }
    await this.minioClient.putObject(this.bucketName, key, buffer, buffer.length, {
      'content-type': contentType,
    });
    return key;
  }

  /**
   * Downloads an object into a fresh temp directory, keeping `fileName` (or the key's basename).
   * Caller MUST call `cleanup()` (typically in `finally`).
   */
  async downloadToTempFile(key: string, fileName?: string): Promise<{ path: string; cleanup: () => Promise<void> }> {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'qwikapply-'));
    const safeName = path.basename(fileName || key).replace(/[^\w.\- ]/g, '_') || 'file';
    const filePath = path.join(dir, safeName);
    try {
      await this.minioClient.fGetObject(this.bucketName, key, filePath);
    } catch (err) {
      await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
    return {
      path: filePath,
      cleanup: async () => {
        await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
      },
    };
  }

  /** Deletes objects by key (missing keys are ignored). Returns how many could not be removed. */
  async deleteObjects(keys: string[]): Promise<number> {
    let failed = 0;
    for (const key of keys) {
      try {
        await this.minioClient.removeObject(this.bucketName, key);
      } catch (err: any) {
        if (err?.code !== 'NoSuchKey') {
          failed++;
          this.logger.warn(`Could not delete ${key}: ${err?.message ?? err}`);
        }
      }
    }
    return failed;
  }

  /** Lists objects under a prefix (recursive) with their last-modified time. */
  async listObjects(prefix: string): Promise<{ name: string; lastModified: Date }[]> {
    return new Promise((resolve, reject) => {
      const out: { name: string; lastModified: Date }[] = [];
      const stream = this.minioClient.listObjectsV2(this.bucketName, prefix, true);
      stream.on('data', (o) => {
        if (o.name && o.lastModified) out.push({ name: o.name, lastModified: o.lastModified });
      });
      stream.on('error', reject);
      stream.on('end', () => resolve(out));
    });
  }

  /** Time-limited download URL for a private object. */
  async getPresignedUrl(key: string, expirySeconds = 900): Promise<string> {
    return this.linkClient.presignedGetObject(this.bucketName, key, expirySeconds);
  }

  /**
   * Uploads (overwrites) a file and returns its object key. The bucket is private, so
   * callers must mint a download link with getPresignedUrl(key) when needed.
   */
  async uploadFile(objectName: string, buffer: Buffer, mimeType: string): Promise<string> {
    try {
      this.logger.log(`Uploading file ${objectName} to MinIO...`);
      await this.minioClient.putObject(this.bucketName, objectName, buffer, buffer.length, {
        'content-type': mimeType,
      });
      return objectName;
    } catch (err: any) {
      this.logger.error(`MinIO upload failed: ${err.message}`);
      throw err;
    }
  }
}

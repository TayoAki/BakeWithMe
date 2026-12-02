// Private object storage with short-lived signed read URLs.
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config.js';
import { sign, verifySig } from './crypto.js';

export interface Storage {
  put(key: string, body: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
  /** A URL a browser or a provider can read for ttlSeconds. */
  signedUrl(key: string, ttlSeconds: number): Promise<string>;
}

const safe = (key: string) => {
  if (!/^[a-zA-Z0-9/_.-]+$/.test(key) || key.includes('..')) throw new Error('bad object key');
  return key;
};

class LocalStorage implements Storage {
  private path = (key: string) => resolve(config.dataDir, 'objects', safe(key));
  async put(key: string, body: Buffer) {
    await mkdir(dirname(this.path(key)), { recursive: true });
    await writeFile(this.path(key), body);
  }
  get = (key: string) => readFile(this.path(key));
  remove = (key: string) => rm(this.path(key), { force: true });
  async signedUrl(key: string, ttlSeconds: number) {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    return `${config.publicBaseUrl}/media/${safe(key)}?exp=${exp}&sig=${sign(`${key}:${exp}`)}`;
  }
}

class S3Storage implements Storage {
  private s3 = new S3Client({ region: 'auto', endpoint: config.s3.endpoint, credentials: { accessKeyId: config.s3.key, secretAccessKey: config.s3.secret } });
  async put(key: string, body: Buffer, mime: string) {
    await this.s3.send(new PutObjectCommand({ Bucket: config.s3.bucket, Key: safe(key), Body: body, ContentType: mime }));
  }
  async get(key: string) {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: config.s3.bucket, Key: safe(key) }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }
  async remove(key: string) {
    await this.s3.send(new DeleteObjectCommand({ Bucket: config.s3.bucket, Key: safe(key) }));
  }
  signedUrl(key: string, ttlSeconds: number) {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: config.s3.bucket, Key: safe(key) }), { expiresIn: ttlSeconds });
  }
}

export const storage: Storage = config.storageDriver === 's3' ? new S3Storage() : new LocalStorage();

export function verifyLocalMediaUrl(key: string, exp: string, sig: string): boolean {
  return Number(exp) > Date.now() / 1000 && verifySig(`${key}:${exp}`, sig);
}

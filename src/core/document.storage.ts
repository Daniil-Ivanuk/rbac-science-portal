import {randomUUID} from 'node:crypto';
import {mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fromBufferPromise} from 'yauzl';
import {EntityNotFoundError, ValidationError} from './errors.js';

export const maxBytes = 10 * 1024 * 1024;
const pdf = 'application/pdf';
const docx =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// Check the Office package without extracting archive paths onto the server.
async function isDocx(bytes: Buffer): Promise<boolean> {
  if (bytes.readUInt32LE(0) !== 0x04034b50) return false;
  const archive = await fromBufferPromise(bytes, {lazyEntries: true});
  try {
    let count = 0;
    let size = 0;
    let document = false;
    let types = false;
    for await (const entry of archive.eachEntry()) {
      size += entry.uncompressedSize;
      if (
        ++count > 4096 ||
        size > 100 * 1024 * 1024 ||
        entry.isEncrypted() ||
        /vbaProject\.bin$/i.test(entry.fileName)
      )
        return false;
      if (entry.fileName === 'word/document.xml' && entry.uncompressedSize > 0)
        document = true;
      if (entry.fileName === '[Content_Types].xml') {
        if (entry.uncompressedSize > 256 * 1024) return false;
        const stream = await archive.openReadStreamPromise(entry);
        let xml = '';
        stream.setEncoding('utf8');
        for await (const chunk of stream) xml += chunk;
        types = xml.includes(
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
        );
      }
    }
    return document && types;
  } finally {
    archive.close();
  }
}

async function documentType(name: string, bytes: Buffer) {
  if (
    !name ||
    name.length > 255 ||
    /[\\/]/.test(name) ||
    Array.from(name).some(
      (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
    )
  )
    throw new ValidationError('Invalid file name');
  if (bytes.length < 5 || bytes.length > maxBytes)
    throw new ValidationError('Invalid file size');
  const ext = path.extname(name).toLowerCase();
  if (
    ext === '.pdf' &&
    bytes.subarray(0, 5).toString('latin1') === '%PDF-' &&
    bytes.subarray(-1024).includes('%%EOF')
  )
    return pdf;
  if (ext === '.docx' && (await isDocx(bytes).catch(() => false))) return docx;
  throw new ValidationError('Expected a PDF or DOCX document');
}

export class DocumentStorage {
  constructor(private readonly root = path.resolve('uploads')) {}
  private location(key: string) {
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(key))
      throw new EntityNotFoundError('File not found');
    return path.join(this.root, key);
  }
  async save(fileName: string, bytes: Buffer) {
    const fileType = await documentType(fileName, bytes);
    const filePath = randomUUID();
    await mkdir(this.root, {recursive: true, mode: 0o700});
    const location = this.location(filePath);
    try {
      await writeFile(location, bytes, {flag: 'wx', mode: 0o600});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
        await this.remove(filePath);
      throw error;
    }
    return {filePath, fileName, fileType, fileSize: bytes.length};
  }
  async read(key: string) {
    try {
      return await readFile(this.location(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        throw new EntityNotFoundError('File not found');
      throw error;
    }
  }
  async remove(key: string) {
    await rm(this.location(key), {force: true});
  }
}

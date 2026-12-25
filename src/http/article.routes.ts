import multipart from '@fastify/multipart';
import type {FastifyInstance, FastifyRequest} from 'fastify';
import type {Prisma, PrismaClient} from '@prisma/client';
import type {JwtPayload} from '../core/jwt.service.js';
import {
  AccessDeniedError,
  EntityNotFoundError,
  ValidationError,
  ConflictError,
} from '../core/errors.js';
import {DocumentStorage, maxBytes} from '../core/document.storage.js';
import {UserRepository} from '../repositories/user.repository.js';
import {createAccessHook} from './academic.routes.js';

const person = {id: true, username: true, fullName: true} as const;
const card = {
  id: true,
  title: true,
  content: true,
  isPublished: true,
  authorId: true,
  createdAt: true,
  updatedAt: true,
  fileName: true,
  fileType: true,
  fileSize: true,
  author: {select: {...person, supervisor: {select: person}}},
} as const;
type Card = Prisma.ArticleGetPayload<{select: typeof card}>;
function present({author, ...article}: Card) {
  return {
    id: article.id,
    title: article.title,
    content: article.content,
    isPublished: article.isPublished,
    authorId: article.authorId,
    createdAt: article.createdAt,
    updatedAt: article.updatedAt,
    fileName: article.fileName,
    fileType: article.fileType,
    fileSize: article.fileSize,
    authorUsername: author.username,
    authorFullName: author.fullName,
    supervisor: author.supervisor,
  };
}

function actor(request: FastifyRequest) {
  return (request as FastifyRequest & {user: JwtPayload}).user;
}
function articleId(request: FastifyRequest) {
  const {id} = request.params as {id: string};
  if (!/^[1-9]\d*$/.test(id) || Number(id) > 2147483647)
    throw new ValidationError('Invalid article ID');
  return Number(id);
}
function requireWriter(user: JwtPayload) {
  if (!user.permissions.includes('write:articles'))
    throw new AccessDeniedError();
}
function requireUploader(user: JwtPayload) {
  if (!user.roles.some((role) => role === 'Admin' || role === 'Researcher'))
    throw new AccessDeniedError();
}
function titleOf(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 255)
    throw new ValidationError('Title must contain 1 to 255 characters');
  return value.trim();
}

export function visibleArticles(
  user: JwtPayload,
  scope: unknown,
): Prisma.ArticleWhereInput {
  const mine = {authorId: user.userId};
  const supervised = {
    author: {is: {isPostgraduate: true, supervisorId: user.userId}},
  };
  const published = {isPublished: true};
  switch (scope) {
    case 'mine':
      return mine;
    case 'published':
      return published;
    case 'postgraduates':
      return supervised;
    case 'all':
      if (!user.roles.includes('Admin')) throw new AccessDeniedError();
      return {};
    case undefined:
      return user.roles.includes('Admin')
        ? {}
        : {OR: [mine, supervised, published]};
    default:
      throw new ValidationError('Invalid scope');
  }
}

async function parseUpload(req: FastifyRequest) {
  if (!req.isMultipart())
    throw new ValidationError('Expected multipart/form-data');
  let title: string | undefined;
  let file: {name: string; bytes: Buffer} | undefined;
  for await (const part of req.parts()) {
    if (part.type === 'file') {
      const bytes = await part.toBuffer();
      if (part.fieldname !== 'file' || file || part.file.truncated)
        throw new ValidationError('Expected one file');
      file = {name: part.filename, bytes};
    } else {
      if (
        part.fieldname !== 'title' ||
        title !== undefined ||
        part.valueTruncated ||
        part.fieldnameTruncated
      )
        throw new ValidationError('Expected one title');
      title = titleOf(part.value);
    }
  }
  if (!file || !title)
    throw new ValidationError('Both file and title are required');
  return {title, ...file};
}

export async function registerArticleRoutes(
  server: FastifyInstance,
  db: PrismaClient,
  files = new DocumentStorage(),
) {
  await server.register(multipart, {
    limits: {
      files: 1,
      fields: 1,
      parts: 3,
      fieldSize: 2048,
      fileSize: maxBytes + 1,
    },
  });
  const users = new UserRepository(db);
  const authenticate = createAccessHook(users)();
  const secured = {
    onRequest: async (req: FastifyRequest) => {
      await authenticate(req);
      if (!actor(req).permissions.includes('read:articles'))
        throw new AccessDeniedError();
    },
  };
  function visible(req: FastifyRequest) {
    return {id: articleId(req), ...visibleArticles(actor(req), undefined)};
  }
  async function checkAuthor(user: JwtPayload) {
    const profile = await users.getAcademicProfile(user.userId);
    if (!profile) throw new AccessDeniedError();
    if (profile.isPostgraduate && !profile.supervisorId)
      throw new ValidationError(
        'Научный руководитель не назначен. Обратитесь к администратору.',
      );
    return profile;
  }
  server.get('/api/articles', secured, async (req) => {
    const user = actor(req);
    const {scope} = req.query as {scope?: string};
    const articles = await db.article.findMany({
      where: visibleArticles(user, scope),
      select: card,
      orderBy: {createdAt: 'desc'},
    });
    return {
      requestedBy: user.username,
      count: articles.length,
      data: articles.map(present),
    };
  });
  server.get('/api/articles/:id', secured, async (req) => {
    const row = await db.article.findFirst({where: visible(req), select: card});
    if (!row) throw new EntityNotFoundError('Article not found');
    return {data: present(row)};
  });

  server.post('/api/articles/upload', secured, async (req, reply) => {
    const user = actor(req);
    requireUploader(user);
    await checkAuthor(user);
    const {title, name, bytes} = await parseUpload(req);
    const meta = await files.save(name, bytes);
    let row: Card;
    try {
      row = await db.article.create({
        data: {
          title,
          content: '',
          authorId: user.userId,
          isPublished: false,
          ...meta,
        },
        select: card,
      });
    } catch (error) {
      await files.remove(meta.filePath);
      throw error;
    }
    return reply.code(201).send({data: present(row)});
  });

  server.get('/api/articles/:id/download', secured, async (req, reply) => {
    const file = await db.article.findFirst({
      where: visible(req),
      select: {fileName: true, filePath: true, fileType: true},
    });
    if (!file?.fileName || !file.filePath || !file.fileType)
      throw new EntityNotFoundError('File not found');
    const bytes = await files.read(file.filePath);
    const name = encodeURIComponent(file.fileName).replace(/'/g, '%27');
    return reply
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Disposition', "attachment; filename*=UTF-8''" + name)
      .type(file.fileType)
      .send(bytes);
  });

  server.post('/api/articles/:id/publish', secured, async (req) => {
    const user = actor(req);
    requireUploader(user);
    const id = articleId(req);
    const profile = await checkAuthor(user);
    if (!profile.hasAcademicDegree)
      throw new AccessDeniedError('Academic degree required');
    const result = await db.article.updateMany({
      where: {
        id,
        authorId: user.userId,
        isPublished: false,
        author: {
          is: {
            hasAcademicDegree: true,
            isActive: true,
            OR: [{isPostgraduate: false}, {supervisorId: {not: null}}],
          },
        },
      },
      data: {isPublished: true},
    });
    if (!result.count) {
      const own = await db.article.findFirst({
        where: {id, authorId: user.userId},
        select: {isPublished: true},
      });
      if (own?.isPublished)
        throw new ConflictError('Article already published');
      throw new AccessDeniedError('Cannot publish this article');
    }
    return {id, isPublished: true};
  });

  // Preserve the text API for existing clients. Publication has its own action.
  server.post('/api/articles', secured, async (req, reply) => {
    const user = actor(req);
    requireWriter(user);
    await checkAuthor(user);
    const body = req.body as Record<string, unknown> | null;
    const title = titleOf(body?.title);
    if (
      typeof body?.content !== 'string' ||
      !body.content.trim() ||
      (body.isPublished !== undefined && body.isPublished !== false)
    )
      throw new ValidationError('Provide text and publish separately');
    const row = await db.article.create({
      data: {
        title,
        content: body.content.trim(),
        authorId: user.userId,
        isPublished: false,
      },
      select: card,
    });
    return reply.code(201).send({data: present(row)});
  });

  async function editable(req: FastifyRequest) {
    const user = actor(req);
    requireWriter(user);
    const row = await db.article.findFirst({
      where: visible(req),
      select: {id: true, authorId: true, filePath: true},
    });
    if (!row) throw new EntityNotFoundError('Article not found');
    if (
      !user.roles.includes('Admin') &&
      (row.filePath || row.authorId !== user.userId)
    )
      throw new AccessDeniedError();
    return row;
  }

  server.patch('/api/articles/:id', secured, async (req) => {
    const row = await editable(req);
    const body = req.body as Record<string, unknown> | null;
    if (
      !body ||
      !Object.keys(body).length ||
      Object.keys(body).some(
        (k) => k !== 'title' && (row.filePath || k !== 'content'),
      )
    )
      throw new ValidationError('Unsupported field');
    const data: {title?: string; content?: string} = {};
    if (body.title !== undefined) data.title = titleOf(body.title);
    if (body.content !== undefined) {
      if (typeof body.content !== 'string' || !body.content.trim())
        throw new ValidationError('Empty content');
      data.content = body.content.trim();
    }
    return {
      data: present(
        await db.article.update({where: {id: row.id}, data, select: card}),
      ),
    };
  });

  server.delete('/api/articles/:id', secured, async (req) => {
    const row = await editable(req);
    await db.article.delete({where: {id: row.id}});
    if (row.filePath) await files.remove(row.filePath);
    return {message: 'Article deleted successfully'};
  });
}

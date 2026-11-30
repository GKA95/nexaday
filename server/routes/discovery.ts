import express from 'express';
import {
  buildAgentSkillsIndex,
  buildApiCatalogDocument,
  buildArdCatalogManifest,
  buildMcpServerCard,
  buildNotFoundHtml,
  buildNotFoundMarkdown,
  buildOpenApiDocument,
  getAgentSkillMarkdown,
  getPageMarkdown,
  handleMcpJsonRpc,
  injectHtmlForRoute,
  isValidSpaRoute,
  prefersMarkdown,
  PUBLIC_MARKDOWN_TWINS,
  PUBLIC_PAGE_HTML,
} from '../../shared/discovery.ts';

export function resolveOriginFromReq(req: express.Request): string {
  const protoHeader = req.headers['x-forwarded-proto'];
  const rawProto = (
    (Array.isArray(protoHeader) ? protoHeader[0] : protoHeader) ||
    req.protocol ||
    'https'
  )
    .split(',')[0]
    .trim()
    .toLowerCase();
  const hostHeader = req.headers['x-forwarded-host'] || req.get('host') || 'nexaday.app';
  const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader).split(',')[0].trim();
  const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
  return `${proto}://${host}`;
}

export const discoveryRouter = express.Router();

// Agentic Resource Discovery (ARD) & AI Catalog Manifests
discoveryRouter.get(['/.well-known/ard.json', '/.well-known/ai-catalog.json'], (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.json(buildArdCatalogManifest(resolveOriginFromReq(req)));
});

// MCP Server Card & Streamable HTTP MCP Endpoint
discoveryRouter.get(['/mcp/server-card', '/.well-known/mcp/server-card.json'], (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.json(buildMcpServerCard(resolveOriginFromReq(req)));
});

discoveryRouter.get('/mcp', (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.json(buildMcpServerCard(resolveOriginFromReq(req)));
});

discoveryRouter.post('/mcp', express.json({limit: '128kb'}), (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  const result = handleMcpJsonRpc(req.body, resolveOriginFromReq(req));
  res.status(result.status).json(result.payload);
});

// Agent Skills Index (RFC / Agent Skills Discovery)
discoveryRouter.get('/.well-known/agent-skills/index.json', (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.json(buildAgentSkillsIndex(resolveOriginFromReq(req)));
});

discoveryRouter.get('/.well-known/agent-skills/:skill/SKILL.md', (req, res) => {
  const md = getAgentSkillMarkdown(req.params.skill, resolveOriginFromReq(req));
  if (!md) {
    return res.status(404).json({error: 'SKILL_NOT_FOUND'});
  }
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.setHeader('Access-Control-Allow-Origin', '*');
  return res.send(md);
});

// API Catalog (RFC 9727) & OpenAPI Service Description
discoveryRouter.get('/.well-known/api-catalog', (req, res) => {
  res.setHeader(
    'Content-Type',
    'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"'
  );
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.send(JSON.stringify(buildApiCatalogDocument(resolveOriginFromReq(req)), null, 2));
});

discoveryRouter.get('/openapi.json', (req, res) => {
  res.setHeader('Content-Type', 'application/openapi+json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.send(JSON.stringify(buildOpenApiDocument(resolveOriginFromReq(req)), null, 2));
});

// Per-page Markdown twins + static root /llms.md cold-discovery twin
const allMdRoutes = Array.from(new Set([...Object.values(PUBLIC_MARKDOWN_TWINS), '/llms.md']));
for (const mdPath of allMdRoutes) {
  discoveryRouter.get(mdPath, (req, res) => {
    const content = getPageMarkdown(mdPath, resolveOriginFromReq(req));
    if (!content) return res.status(404).send('# Not Found\n');
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.send(content);
  });
}

// Content-negotiated Markdown twin when agents explicitly request Accept: text/markdown
for (const [pagePath, mdPath] of Object.entries(PUBLIC_MARKDOWN_TWINS)) {
  discoveryRouter.get(pagePath, (req, res, next) => {
    res.setHeader('Vary', 'Accept');
    if (prefersMarkdown(String(req.headers.accept || ''))) {
      const content = getPageMarkdown(mdPath, resolveOriginFromReq(req));
      if (content) {
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        res.setHeader('Access-Control-Allow-Origin', '*');
        return res.send(content);
      }
    }
    return next();
  });
}

export function createPublicHtmlSsrMiddleware(
  loadBaseHtml: (req: express.Request) => Promise<string>
): express.RequestHandler {
  return async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const normalizedPath = req.path.toLowerCase().replace(/\/+$/, '') || '/';
    if (!PUBLIC_PAGE_HTML[normalizedPath]) return next();

    res.setHeader('Vary', 'Accept');
    if (prefersMarkdown(String(req.headers.accept || ''))) {
      const mdPath = PUBLIC_MARKDOWN_TWINS[normalizedPath] || '/index.md';
      const mdContent = getPageMarkdown(mdPath, resolveOriginFromReq(req));
      if (mdContent) {
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        res.setHeader('Access-Control-Allow-Origin', '*');
        return res.status(200).send(mdContent);
      }
    }

    try {
      const baseHtml = await loadBaseHtml(req);
      const rendered = injectHtmlForRoute(baseHtml, normalizedPath, resolveOriginFromReq(req));
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).send(rendered);
    } catch (err) {
      return next(err);
    }
  };
}

export async function sendNotFoundResponse(
  req: express.Request,
  res: express.Response,
  loadBaseHtml?: (req: express.Request) => Promise<string>
) {
  const origin = resolveOriginFromReq(req);
  res.setHeader('Vary', 'Accept');

  if (prefersMarkdown(String(req.headers.accept || ''))) {
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.status(404).send(buildNotFoundMarkdown(req.path, origin));
  }

  try {
    if (loadBaseHtml) {
      const baseHtml = await loadBaseHtml(req);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(404).send(buildNotFoundHtml(baseHtml, req.path, origin));
    }
  } catch {
    // Fall back to minimal 404 HTML
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res
    .status(404)
    .send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>404 Not Found | NexaDay</title><meta name="robots" content="noindex, nofollow" /></head><body><main><h1>404 — Page Not Found</h1><p>The requested URL does not exist on NexaDay. Visit <a href="/">NexaDay</a>, <a href="/llms.txt">llms.txt</a>, or <a href="/sitemap.xml">sitemap.xml</a>.</p></main></body></html>`
    );
}

export {isValidSpaRoute};



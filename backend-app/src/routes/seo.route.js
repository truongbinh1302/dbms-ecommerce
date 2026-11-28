/*
  Route SEO (nginx chuyển tới):
    /san-pham/:id-:slug  → GET /seo/san-pham/:param  (index.html có meta + JSON-LD theo sản phẩm)
    /sitemap.xml         → GET /sitemap.xml
    /robots.txt          → GET /robots.txt
  Lỗi lấy template hoặc lỗi DB trả 502 để nginx phục vụ index.html gốc, không làm hỏng trang của khách.
*/
const express = require('express');
const config = require('../config/env');
const { getPool, sql } = require('../config/db.sql');
const productService = require('../services/product.service');
const seo = require('../services/seo.service');

const router = express.Router();

const FRONTEND_INDEX_URL = process.env.FRONTEND_INDEX_URL || 'http://frontend/index.html';
// Chỉ bản production thật mới cho lập chỉ mục; đặt SEO_ALLOW_INDEXING=true trên VM Azure.
const allowIndexing = () => String(process.env.SEO_ALLOW_INDEXING || '').toLowerCase() === 'true';
const baseUrl = () => (process.env.PUBLIC_URL || config.clientUrl).replace(/\/+$/, '');

let templateCache = { html: null, etag: null };

/*
  Lấy index.html và hỏi lại nginx mỗi lần bằng ETag (If-None-Match → 304 nếu không đổi).
  Không giữ bản cũ theo thời gian: mỗi lần build frontend, tên file JS/CSS đổi theo hash; giữ index.html
  cũ dù vài phút cũng làm trang sản phẩm trỏ tới file không còn tồn tại (trang trắng sau khi triển khai).
*/
const loadTemplate = async () => {
  const headers = templateCache.etag ? { 'If-None-Match': templateCache.etag } : {};
  const response = await fetch(FRONTEND_INDEX_URL, { headers, signal: AbortSignal.timeout(3000) });
  if (response.status === 304 && templateCache.html) return templateCache.html;
  if (!response.ok) throw new Error(`Không lấy được index.html (${response.status})`);
  const html = await response.text();
  templateCache = { html, etag: response.headers.get('etag') };
  return html;
};

const sendHtml = (res, status, html) => {
  // Trang này là index.html của frontend (nginx không gửi CSP cho index.html), nên bỏ CSP mặc định
  // của helmet để script build và thẻ đo lường hoạt động giống mọi trang khác.
  res.removeHeader('Content-Security-Policy');
  res.status(status).type('html').set('Cache-Control', 'public, max-age=60').send(html);
};

router.get('/seo/san-pham/:param', async (req, res) => {
  let template;
  try {
    template = await loadTemplate();
  } catch {
    return res.status(502).end();
  }

  const id = seo.parseProductParam(req.params.param);
  let product = null;
  if (id) {
    try {
      product = await productService.getProductById(id);
    } catch {
      return res.status(502).end();
    }
  }

  if (!product) {
    return sendHtml(res, 404, seo.renderIndexHtml(template, seo.buildNotFoundHead()));
  }

  // Một sản phẩm chỉ có một URL: /san-pham/12 hoặc slug cũ → chuyển 301 sang URL chuẩn.
  const canonicalPath = seo.productPath(product);
  if (`/san-pham/${req.params.param}` !== canonicalPath) {
    const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    return res.redirect(301, `${canonicalPath}${query}`);
  }

  const head = seo.buildProductHead(product, baseUrl());
  if (product.isGenerated) {
    // Sản phẩm sinh tự động để thử hiệu năng: không cho lập chỉ mục.
    head.tags = head.tags.map((tag) => (tag.includes('name="robots"') ? '<meta name="robots" content="noindex" />' : tag));
  }
  return sendHtml(res, 200, seo.renderIndexHtml(template, head));
});

router.get('/sitemap.xml', async (req, res) => {
  try {
    const result = await new sql.Request(getPool()).query(`
      SELECT ProductID AS id, Slug AS slug, UpdatedAt AS updatedAt
      FROM Products
      WHERE IsDeleted = 0 AND ISNULL(IsGenerated, 0) = 0
      ORDER BY ProductID
    `);
    res.type('application/xml').set('Cache-Control', 'public, max-age=3600')
      .send(seo.buildSitemap(result.recordset, baseUrl()));
  } catch {
    res.status(503).type('text/plain').send('Sitemap tạm thời không khả dụng');
  }
});

router.get('/robots.txt', (req, res) => {
  res.type('text/plain').set('Cache-Control', 'public, max-age=3600')
    .send(seo.buildRobots(baseUrl(), { allowIndexing: allowIndexing() }));
});

module.exports = router;

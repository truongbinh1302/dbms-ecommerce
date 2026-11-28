/*
  SEO cho trang sản phẩm, sitemap.xml và robots.txt.

  Vì sao làm ở máy chủ: giao diện là SPA (React). Google khuyên đặt dữ liệu có cấu trúc Product
  "in the initial HTML for best results" và đặt canonical bằng HTML thay vì JavaScript:
    https://developers.google.com/search/docs/appearance/structured-data/merchant-listing
    https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics
  Nên với /san-pham/:id-:slug, backend lấy index.html đã build của frontend, chèn title, description,
  canonical, Open Graph và JSON-LD Product/Offer theo dữ liệu thật trong SQL Server rồi trả về.
  React vẫn khởi động bình thường trên trang này.

  Các hàm trong file này là hàm thuần (không gọi DB) để kiểm thử đơn vị được.
*/

const SITE_NAME = 'BinhTinhStore';
const DESCRIPTION_MAX = 160;

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const escapeXml = escapeHtml;

// JSON nằm trong <script>: chặn chuỗi "</script>" và ký tự phân tách dòng làm vỡ thẻ.
const safeJsonForScript = (value) => JSON.stringify(value)
  .replace(/</g, '\\u003c')
  .replace(/>/g, '\\u003e')
  .replace(/&/g, '\\u0026')
  .replace(/\u2028/g, '\\u2028')
  .replace(/\u2029/g, '\\u2029');

const trimText = (value, max) => {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
};

const productPath = (product) => {
  const id = Number(product.id);
  return product.slug ? `/san-pham/${id}-${product.slug}` : `/san-pham/${id}`;
};

// /san-pham/12, /san-pham/12-amd-ryzen-5-9600x → 12; còn lại → null.
const parseProductParam = (param) => {
  const match = /^(\d{1,9})(?:-[a-z0-9-]*)?$/i.exec(String(param || ''));
  return match ? Number(match[1]) : null;
};

const absoluteUrl = (baseUrl, value) => {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  return `${baseUrl}${value.startsWith('/') ? '' : '/'}${value}`;
};

// Giá khách thực trả: Hot Deal đang chạy, còn suất và thấp hơn giá niêm yết thì dùng giá Hot Deal.
const effectivePrice = (product) => {
  const listPrice = Number(product.price || 0);
  const promo = product.promotion;
  if (promo && promo.remaining !== 0 && Number(promo.salePrice) > 0 && Number(promo.salePrice) < listPrice) {
    return { price: Number(promo.salePrice), validUntil: promo.endsAt || null };
  }
  return { price: listPrice, validUntil: null };
};

const productDescription = (product) => {
  const specs = Array.isArray(product.specs) ? product.specs.filter(Boolean).slice(0, 3).join(', ') : '';
  const base = product.description || '';
  const tail = 'Xem thông số, giá, tồn kho và kiểm tra tương thích trước khi mua.';
  return trimText([base, specs && !base.includes(specs) ? specs : '', tail].filter(Boolean).join(' · '), DESCRIPTION_MAX);
};

const toIsoDate = (value) => {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString().slice(0, 10);
};

/** JSON-LD Product + Offer theo tài liệu merchant listing của Google (name, image, offers là bắt buộc). */
const buildProductJsonLd = (product, baseUrl) => {
  const url = absoluteUrl(baseUrl, productPath(product));
  const images = (Array.isArray(product.images) ? product.images : [])
    .map((image) => absoluteUrl(baseUrl, image))
    .filter(Boolean);
  const { price, validUntil } = effectivePrice(product);

  const offer = {
    '@type': 'Offer',
    url,
    priceCurrency: 'VND',
    price: String(Math.round(price)),
    availability: Number(product.stock) > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    itemCondition: 'https://schema.org/NewCondition',
    seller: { '@type': 'Organization', name: SITE_NAME },
  };
  const until = toIsoDate(validUntil);
  if (until) offer.priceValidUntil = until;

  const data = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: productDescription(product),
    sku: String(product.id),
    url,
    offers: offer,
  };
  if (images.length) data.image = images;
  if (product.brand) data.brand = { '@type': 'Brand', name: product.brand };
  if (product.category && product.category.name) data.category = product.category.name;
  // Chỉ khai báo đánh giá khi có đánh giá thật (Google cấm điểm đánh giá không có thật).
  if (Number(product.reviewsCount) > 0 && Number(product.rating) > 0) {
    data.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: Number(product.rating).toFixed(1),
      reviewCount: Number(product.reviewsCount),
    };
  }
  return data;
};

const buildBreadcrumbJsonLd = (product, baseUrl) => {
  const items = [{ name: 'Trang chủ', url: `${baseUrl}/` }];
  if (product.category && product.category.name && product.category.slug) {
    items.push({ name: product.category.name, url: `${baseUrl}/tim-kiem?q=${encodeURIComponent(product.category.name)}` });
  }
  items.push({ name: product.name, url: absoluteUrl(baseUrl, productPath(product)) });
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem', position: index + 1, name: item.name, item: item.url,
    })),
  };
};

/** Các thẻ <head> riêng cho trang sản phẩm. */
const buildProductHead = (product, baseUrl) => {
  const url = absoluteUrl(baseUrl, productPath(product));
  const title = trimText(`${product.name}${product.brand && !product.name.includes(product.brand) ? ` ${product.brand}` : ''} | ${SITE_NAME}`, 70);
  const description = productDescription(product);
  const image = absoluteUrl(baseUrl, Array.isArray(product.images) ? product.images[0] : null);
  const { price } = effectivePrice(product);

  return {
    title,
    tags: [
      `<meta name="description" content="${escapeHtml(description)}" />`,
      `<link rel="canonical" href="${escapeHtml(url)}" />`,
      '<meta name="robots" content="index, follow" />',
      '<meta property="og:type" content="product" />',
      `<meta property="og:site_name" content="${SITE_NAME}" />`,
      `<meta property="og:title" content="${escapeHtml(title)}" />`,
      `<meta property="og:description" content="${escapeHtml(description)}" />`,
      `<meta property="og:url" content="${escapeHtml(url)}" />`,
      image ? `<meta property="og:image" content="${escapeHtml(image)}" />` : '',
      `<meta property="product:price:amount" content="${Math.round(price)}" />`,
      '<meta property="product:price:currency" content="VND" />',
      `<script type="application/ld+json" data-seo="product">${safeJsonForScript(buildProductJsonLd(product, baseUrl))}</script>`,
      `<script type="application/ld+json" data-seo="breadcrumb">${safeJsonForScript(buildBreadcrumbJsonLd(product, baseUrl))}</script>`,
    ].filter(Boolean),
  };
};

/** Trang sản phẩm không tồn tại: vẫn trả ứng dụng (để hiện thông báo) nhưng kèm noindex và mã 404. */
const buildNotFoundHead = () => ({
  title: `Không tìm thấy sản phẩm | ${SITE_NAME}`,
  tags: ['<meta name="robots" content="noindex" />'],
});

/**
 * Chèn head vào index.html: thay <title>, bỏ meta description mặc định, thêm thẻ mới trước </head>.
 * Ném lỗi khi template không giống index.html của Vite để route trả 502 (nginx sẽ phục vụ index.html gốc).
 */
const renderIndexHtml = (template, head) => {
  if (typeof template !== 'string' || !template.includes('</head>') || !template.includes('id="root"')) {
    throw new Error('Template index.html không hợp lệ');
  }
  return template
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(head.title)}</title>`)
    .replace(/<meta\s+name="description"[\s\S]*?\/>\s*/i, '')
    .replace('</head>', `    ${head.tags.join('\n    ')}\n  </head>`);
};

// Các trang tĩnh nên được lập chỉ mục. Trang tìm kiếm, giỏ, thanh toán, tài khoản không đưa vào sitemap.
const STATIC_PATHS = [
  { path: '/', changefreq: 'daily', priority: '1.0' },
  { path: '/build-pc', changefreq: 'weekly', priority: '0.8' },
  { path: '/kiem-tra-may', changefreq: 'weekly', priority: '0.7' },
  { path: '/dau-gia', changefreq: 'daily', priority: '0.6' },
  { path: '/dich-vu', changefreq: 'monthly', priority: '0.5' },
  { path: '/bao-hanh', changefreq: 'monthly', priority: '0.4' },
  { path: '/chinh-sach/doi-tra', changefreq: 'yearly', priority: '0.3' },
  { path: '/chinh-sach-bao-mat', changefreq: 'yearly', priority: '0.3' },
];

/** sitemap.xml theo giao thức sitemaps.org: chỉ gồm URL chuẩn (canonical). */
const buildSitemap = (products, baseUrl) => {
  const entries = [
    ...STATIC_PATHS.map((item) => ({ loc: `${baseUrl}${item.path}`, changefreq: item.changefreq, priority: item.priority })),
    ...products.map((product) => ({
      loc: absoluteUrl(baseUrl, productPath(product)),
      lastmod: toIsoDate(product.updatedAt),
      changefreq: 'daily',
      priority: '0.9',
    })),
  ];
  const body = entries.map((entry) => [
    '  <url>',
    `    <loc>${escapeXml(entry.loc)}</loc>`,
    entry.lastmod ? `    <lastmod>${entry.lastmod}</lastmod>` : null,
    `    <changefreq>${entry.changefreq}</changefreq>`,
    `    <priority>${entry.priority}</priority>`,
    '  </url>',
  ].filter(Boolean).join('\n')).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
};

/**
 * robots.txt. Môi trường không phải production (staging, máy cá nhân) chặn toàn bộ để bản thử
 * không bị lập chỉ mục trùng với bản thật.
 */
const buildRobots = (baseUrl, { allowIndexing }) => {
  if (!allowIndexing) {
    return 'User-agent: *\nDisallow: /\n';
  }
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /thanh-toan',
    'Disallow: /tai-khoan',
    'Disallow: /don-hang',
    'Disallow: /yeu-thich',
    // Trang kết quả tìm kiếm nội bộ và tổ hợp bộ lọc: không lập chỉ mục (trang vẫn đặt noindex, follow).
    'Disallow: /tim-kiem?*sap-xep=',
    'Disallow: /tim-kiem?*gia=',
    '',
    `Sitemap: ${baseUrl}/sitemap.xml`,
    '',
  ].join('\n');
};

module.exports = {
  SITE_NAME,
  escapeHtml,
  safeJsonForScript,
  productPath,
  parseProductParam,
  effectivePrice,
  productDescription,
  buildProductJsonLd,
  buildProductHead,
  buildNotFoundHead,
  renderIndexHtml,
  buildSitemap,
  buildRobots,
};

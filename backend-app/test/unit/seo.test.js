const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const seo = require(path.join(__dirname, '..', '..', 'src', 'services', 'seo.service'));

const BASE = 'https://e-commerce.example.com';
const product = {
  id: 12,
  slug: 'amd-ryzen-5-9600x',
  name: 'AMD Ryzen 5 9600X',
  brand: 'AMD',
  description: 'CPU Zen 5 6 nhân 12 luồng socket AM5, có nhân đồ hoạ, không kèm tản.',
  price: 7900000,
  stock: 30,
  specs: ['AM5', '6C/12T', 'DDR5'],
  images: ['/uploads/products/9600x.webp'],
  rating: 0,
  reviewsCount: 0,
  category: { id: 1, name: 'Linh kiện', slug: 'components' },
  promotion: null,
  updatedAt: '2026-11-20T08:00:00.000Z',
};

test('parseProductParam nhận id và id-slug, từ chối giá trị lạ', () => {
  assert.equal(seo.parseProductParam('12'), 12);
  assert.equal(seo.parseProductParam('12-amd-ryzen-5-9600x'), 12);
  assert.equal(seo.parseProductParam('abc'), null);
  assert.equal(seo.parseProductParam('12;drop'), null);
  assert.equal(seo.productPath(product), '/san-pham/12-amd-ryzen-5-9600x');
});

test('JSON-LD Product có name, image, offers với giá VND và tình trạng kho', () => {
  const data = seo.buildProductJsonLd(product, BASE);
  assert.equal(data['@type'], 'Product');
  assert.equal(data.name, 'AMD Ryzen 5 9600X');
  assert.deepEqual(data.image, [`${BASE}/uploads/products/9600x.webp`]);
  assert.equal(data.offers.priceCurrency, 'VND');
  assert.equal(data.offers.price, '7900000');
  assert.equal(data.offers.availability, 'https://schema.org/InStock');
  assert.equal(data.offers.url, `${BASE}/san-pham/12-amd-ryzen-5-9600x`);
  assert.equal(data.aggregateRating, undefined, 'không khai báo đánh giá khi chưa có đánh giá thật');
});

test('Hot Deal còn suất dùng giá khuyến mãi và priceValidUntil; hết hàng là OutOfStock', () => {
  const promo = { ...product, stock: 0, promotion: { salePrice: 7490000, remaining: 3, endsAt: '2026-12-01T17:00:00.000Z' } };
  const data = seo.buildProductJsonLd(promo, BASE);
  assert.equal(data.offers.price, '7490000');
  assert.equal(data.offers.priceValidUntil, '2026-12-01');
  assert.equal(data.offers.availability, 'https://schema.org/OutOfStock');

  const soldOut = { ...product, promotion: { salePrice: 7490000, remaining: 0, endsAt: '2026-12-01T17:00:00.000Z' } };
  assert.equal(seo.effectivePrice(soldOut).price, 7900000, 'hết suất Hot Deal thì quay về giá niêm yết');
});

test('Dữ liệu người dùng nhập không phá vỡ HTML hoặc thẻ script', () => {
  const evil = { ...product, name: 'X</script><script>alert(1)</script>', description: '"><img src=x onerror=alert(1)>' };
  const head = seo.buildProductHead(evil, BASE);
  const html = head.tags.join('\n');
  assert.ok(!html.includes('</script><script>'), 'không có thẻ script chèn thêm');
  assert.ok(!html.includes('"><img'), 'thuộc tính đã được escape');
  const json = head.tags.find((tag) => tag.includes('data-seo="product"'));
  const parsed = JSON.parse(json.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, ''));
  assert.equal(parsed.name, evil.name, 'JSON-LD vẫn giữ đúng nội dung sau khi escape');
});

test('renderIndexHtml thay title, bỏ description mặc định và chèn canonical', () => {
  const template = '<!doctype html><html><head><meta name="description" content="mặc định" />\n<title>Cũ</title></head><body><div id="root"></div></body></html>';
  const html = seo.renderIndexHtml(template, seo.buildProductHead(product, BASE));
  assert.match(html, /<title>AMD Ryzen 5 9600X \| BinhTinhStore<\/title>/);
  assert.ok(!html.includes('mặc định'));
  assert.ok(html.includes(`<link rel="canonical" href="${BASE}/san-pham/12-amd-ryzen-5-9600x" />`));
  assert.throws(() => seo.renderIndexHtml('<html></html>', seo.buildNotFoundHead()));
});

test('Sitemap chỉ gồm URL chuẩn; robots chặn toàn bộ khi chưa bật lập chỉ mục', () => {
  const xml = seo.buildSitemap([product], BASE);
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes(`<loc>${BASE}/san-pham/12-amd-ryzen-5-9600x</loc>`));
  assert.ok(xml.includes('<lastmod>2026-11-20</lastmod>'));
  assert.ok(!xml.includes('/tim-kiem'), 'trang tìm kiếm không nằm trong sitemap');

  assert.equal(seo.buildRobots(BASE, { allowIndexing: false }), 'User-agent: *\nDisallow: /\n');
  const robots = seo.buildRobots(BASE, { allowIndexing: true });
  assert.ok(robots.includes(`Sitemap: ${BASE}/sitemap.xml`));
  assert.ok(robots.includes('Disallow: /thanh-toan'));
});

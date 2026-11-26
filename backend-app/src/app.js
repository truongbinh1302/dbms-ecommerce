require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const path = require('path');

const { connectSQL } = require('./config/db.sql');
const connectMongo = require('./config/db.mongo');
const { generalLimiter } = require('./middlewares/rateLimiter');
const errorHandler = require('./middlewares/errorHandler');
const config = require('./config/env');

const authRoutes = require('./routes/auth.routes');
const userRoutes = require('./routes/user.routes');
const categoryRoutes = require('./routes/category.routes');
const voucherRoutes = require('./routes/voucher.routes');
const productRoutes = require('./routes/product.route');
const cartRoutes = require('./routes/cart.route');
const orderRoutes = require('./routes/order.route');
const paymentRoutes = require('./routes/payment.route');
const reviewRoutes = require('./routes/review.route');
const analyticsRoutes = require('./routes/analytics.route');
const locationRoutes = require('./routes/location.routes');
const builderRoutes = require('./routes/builder.routes');
const machineRoutes = require('./routes/machine.routes');
const warrantyRoutes = require('./routes/warranty.routes');
const storeRoutes = require('./routes/store.routes');
const inventoryRoutes = require('./routes/inventory.routes');
const promotionRoutes = require('./routes/promotion.routes');
const afterSalesRoutes = require('./routes/afterSales.routes');
const notificationRoutes = require('./routes/notification.routes');
const assistantRoutes = require('./routes/assistant.routes');
const settingsRoutes = require('./routes/settings.routes');
const seoRoutes = require('./routes/seo.route');

const app = express();

// Chạy sau reverse proxy (nginx trong docker-compose): tin header X-Forwarded-For của proxy
// để giới hạn request theo IP thật của khách, không gộp mọi khách vào IP của proxy.
if (config.trustProxy !== false) {
  app.set('trust proxy', config.trustProxy);
}

app.use(helmet());
// Mặc định (frontend cùng origin qua proxy/nginx) giữ cors() như cũ. Frontend khác origin cần gửi cookie
// refresh token thì khai báo CORS_ORIGINS để bật credentials cho đúng các origin đó.
app.use(config.auth.corsOrigins.length ? cors({ origin: config.auth.corsOrigins, credentials: true }) : cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(morgan(config.nodeEnv === 'production' ? 'combined' : 'dev'));
app.use(generalLimiter);

// Serve uploaded files as static
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// Liveness: tiến trình còn chạy (Docker healthcheck dùng cái này).
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'OK',
    service: 'BinhTinhStore DBMS API',
    timestamp: new Date().toISOString(),
  });
});

// Readiness: kiểm tra thật SQL Server và MongoDB, để dịch vụ theo dõi uptime báo khi database lỗi.
app.get('/health/ready', async (req, res) => {
  const checks = {};
  const started = Date.now();
  try {
    const { getPool } = require('./config/db.sql');
    await getPool().request().query('SELECT 1 AS ok');
    checks.sqlServer = 'ok';
  } catch (err) {
    checks.sqlServer = 'down';
  }
  try {
    const mongoose = require('mongoose');
    checks.mongodb = mongoose.connection.readyState === 1 ? 'ok' : 'down';
  } catch (err) {
    checks.mongodb = 'down';
  }
  const ready = Object.values(checks).every((value) => value === 'ok');
  res.status(ready ? 200 : 503).json({
    status: ready ? 'OK' : 'DEGRADED',
    checks,
    tookMs: Date.now() - started,
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/categories', categoryRoutes);
app.use('/api/v1/vouchers', voucherRoutes);
app.use('/api/v1/products', productRoutes);
app.use('/api/v1/cart', cartRoutes);
app.use('/api/v1/orders', orderRoutes);
app.use('/api/v1/payments', paymentRoutes);
app.use('/api/v1/reviews', reviewRoutes);
app.use('/api/v1/analytics', analyticsRoutes);
app.use('/api/v1/locations', locationRoutes);
app.use('/api/v1/builder', builderRoutes);
app.use('/api/v1/machine', machineRoutes);
app.use('/api/v1/warranties', warrantyRoutes);
app.use('/api/v1/store', storeRoutes);
app.use('/api/v1/inventory', inventoryRoutes);
app.use('/api/v1/promotions', promotionRoutes);
app.use('/api/v1/services', afterSalesRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/assistant', assistantRoutes);
app.use('/api/v1/auctions', require('./routes/auction.routes'));
app.use('/api/v1/settings', settingsRoutes);
// Trang sản phẩm có meta/JSON-LD trong HTML ban đầu, sitemap.xml, robots.txt (nginx chuyển tới).
app.use(seoRoutes);

app.use((req, res) => {
  res.status(404).json({ success: false, message: 'Route not found' });
});

app.use(errorHandler);

// Định kỳ huỷ đơn VNPay quá hạn chưa thanh toán để trả hàng về kho.
const startPaymentExpirySweeper = () => {
  const orderService = require('./services/order.service');
  const timer = setInterval(async () => {
    try {
      const expired = await orderService.expireStalePayments();
      if (expired > 0) {
        console.log(`[payments] Expired ${expired} unpaid VNPay order(s)`);
      }
    } catch (err) {
      console.error('[payments] Expiry sweep failed:', err.message);
    }
  }, config.payment.sweepIntervalMs);
  timer.unref();
};

// Định kỳ so giá với các lượt theo dõi giá (bắt cả Hot Deal hẹn giờ bắt đầu) và báo khi có hàng lại.
const startPriceWatchSweeper = () => {
  const notificationService = require('./services/notification.service');
  const run = async () => {
    try {
      const sent = await notificationService.sweepPriceWatches();
      if (sent > 0) console.log(`[price-watch] Sent ${sent} price drop notification(s)`);
      const restocked = await notificationService.sweepStockWatches();
      if (restocked > 0) console.log(`[stock-watch] Sent ${restocked} back-in-stock notification(s)`);
      const builds = await require('./services/buildWatch.service').sweepBuildWatches();
      if (builds > 0) console.log(`[build-watch] Sent ${builds} build price drop notification(s)`);
    } catch (err) {
      console.error('[price-watch] Sweep failed:', err.message);
    }
  };
  const timer = setInterval(run, config.priceWatch.sweepIntervalMs);
  timer.unref();
  run();
};

// Định kỳ chốt phiên đấu giá hết giờ và huỷ quyền mua quá hạn đặt hàng (trả hàng về kho).
const startAuctionSweeper = () => {
  const auctionService = require('./services/auction.service');
  const run = async () => {
    try {
      const { finalized, expired } = await auctionService.sweepDue();
      if (finalized || expired) console.log(`[auctions] Finalized ${finalized}, expired ${expired}`);
    } catch (err) {
      console.error('[auctions] Sweep failed:', err.message);
    }
  };
  const timer = setInterval(run, Number(process.env.AUCTION_SWEEP_MS) > 0 ? Number(process.env.AUCTION_SWEEP_MS) : 15000);
  timer.unref();
  run();
};

// Điền SearchText cho sản phẩm chưa có (dữ liệu seed). Chạy nền, lỗi chỉ ghi log.
const backfillSearchIndex = async () => {
  try {
    const { backfillSearchText } = require('./services/searchIndex.service');
    const { getPool } = require('./config/db.sql');
    const updated = await backfillSearchText(getPool());
    if (updated > 0) {
      console.log(`[search] Filled search text for ${updated} product(s)`);
    }
  } catch (err) {
    console.error('[search] Backfill failed (did you run migration 006?):', err.message);
  }
};

// Điểm sao lấy từ review thật trong MongoDB, không dùng số seed.
const syncRatings = async () => {
  try {
    const { syncAllProductRatings } = require('./services/review.service');
    const changed = await syncAllProductRatings();
    if (changed > 0) console.log(`[reviews] Synced rating for ${changed} product(s)`);
  } catch (err) {
    console.warn('[reviews] Could not sync ratings:', err.message);
  }
};

// Admin còn mật khẩu demo "password" (do migration tạo) là lỗ hổng khi chạy thật: báo to trong log.
const warnDemoAdminPassword = async () => {
  try {
    const { getPool } = require('./config/db.sql');
    const { comparePassword } = require('./utils/hash');
    const admins = await getPool().request()
      .query("SELECT Email, Password FROM Users WHERE Role = N'admin' AND IsActive = 1");
    for (const admin of admins.recordset) {
      if (await comparePassword('password', admin.Password)) {
        const message = `Admin ${admin.Email} vẫn dùng mật khẩu demo "password". Đổi ngay ở trang Tài khoản của tôi.`;
        if (config.nodeEnv === 'production') console.error(`[security] ${message}`);
        else console.warn(`[security] ${message} (bỏ qua được khi chạy demo trên máy)`);
      }
    }
  } catch (err) {
    console.warn('[security] Could not check admin passwords:', err.message);
  }
};

const startServer = async () => {
  try {
    await connectSQL();
    await connectMongo();

    startPaymentExpirySweeper();
    startPriceWatchSweeper();
    startAuctionSweeper();
    backfillSearchIndex();
    syncRatings();
    warnDemoAdminPassword();

    app.listen(config.port, () => {
      console.log(`Server running on port ${config.port}`);
    });
  } catch (err) {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  }
};

if (require.main === module) {
  // Lỗi không được bắt: ghi log rõ ràng thay vì để tiến trình chết im lặng.
  process.on('unhandledRejection', (reason) => {
    console.error(JSON.stringify({ level: 'error', type: 'unhandledRejection', time: new Date().toISOString(), message: String(reason && reason.stack ? reason.stack : reason) }));
  });
  startServer();
}

module.exports = app;

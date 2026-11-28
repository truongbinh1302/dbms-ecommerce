/*
  Đo lường thương mại điện tử theo sự kiện GA4 (Chương 2, Bảng 2.6):
    page_view, view_item, search, add_to_cart, begin_checkout, purchase
  Tên sự kiện và tham số theo tài liệu "[GA4] Set up ecommerce events" của Google:
    https://support.google.com/analytics/answer/12200568
    https://developers.google.com/analytics/devguides/collection/ga4/ecommerce

  - Mọi sự kiện đều đẩy vào window.dataLayer, nên dùng được cả với Google Tag Manager.
  - Chỉ tải gtag.js khi build có VITE_GA4_MEASUREMENT_ID; không có ID thì không gửi gì ra ngoài.
  - Không gửi dữ liệu nhận dạng cá nhân (tên, email, số điện thoại, địa chỉ) trong payload.
  - purchase chống gửi trùng theo mã giao dịch (tải lại trang, quay lại từ VNPay).
*/

const MEASUREMENT_ID = import.meta.env.VITE_GA4_MEASUREMENT_ID || ''
const CURRENCY = 'VND'
const SENT_KEY = 'binhtinh:ga4-purchases'

function ensureDataLayer() {
  if (typeof window === 'undefined') return null
  window.dataLayer = window.dataLayer || []
  if (!window.gtag) {
    window.gtag = function gtag() {
      window.dataLayer.push(arguments)
    }
  }
  return window.dataLayer
}

let initialized = false

export function initAnalytics() {
  if (initialized || !ensureDataLayer()) return
  initialized = true
  window.gtag('js', new Date())
  if (!MEASUREMENT_ID) return
  // Ứng dụng một trang (SPA): tắt page_view tự động, gửi page_view khi đổi route (trackPageView).
  window.gtag('config', MEASUREMENT_ID, { send_page_view: false })
  // Tải gtag.js sau khi trang đã tải xong và trình duyệt rảnh, để thẻ đo lường không tranh luồng chính
  // với lần hiển thị đầu (đo trên Docker cục bộ: tải ngay làm tổng thời gian chặn tăng khoảng 170 ms).
  // Sự kiện phát sinh trước đó vẫn nằm trong dataLayer và được gtag.js gửi khi tải xong.
  const load = () => {
    const script = document.createElement('script')
    script.async = true
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(MEASUREMENT_ID)}`
    document.head.appendChild(script)
  }
  const whenIdle = () => (window.requestIdleCallback ? window.requestIdleCallback(load, { timeout: 4000 }) : setTimeout(load, 1500))
  if (document.readyState === 'complete') whenIdle()
  else window.addEventListener('load', whenIdle, { once: true })
}

export function trackEvent(name, params = {}) {
  if (!ensureDataLayer()) return
  if (!initialized) initAnalytics()
  window.gtag('event', name, params)
  if (import.meta.env.DEV) {
    console.debug('[ga4]', name, params)
  }
}

export function toGa4Item(product, quantity = 1, index) {
  const item = {
    item_id: String(product.id ?? product.productId ?? product.ProductID),
    item_name: product.name ?? product.productName ?? '',
    price: Number(product.price ?? product.UnitPrice ?? 0),
    quantity: Number(quantity) || 1,
  }
  if (product.brand) item.item_brand = product.brand
  if (product.categoryName) item.item_category = product.categoryName
  if (product.promotion?.active && product.promotion.name) item.promotion_name = product.promotion.name
  if (index !== undefined) item.index = index
  return item
}

export function trackPageView(path) {
  trackEvent('page_view', {
    page_location: window.location.href,
    page_path: path,
    page_title: document.title,
  })
}

export function trackViewItem(product) {
  trackEvent('view_item', { currency: CURRENCY, value: Number(product.price) || 0, items: [toGa4Item(product)] })
}

export function trackAddToCart(product, quantity) {
  const item = toGa4Item(product, quantity)
  trackEvent('add_to_cart', { currency: CURRENCY, value: item.price * item.quantity, items: [item] })
}

// Từ khoá đã cắt khoảng trắng và giới hạn độ dài; kèm số kết quả để đo "tìm không thấy".
export function trackSearch(term, resultCount) {
  const searchTerm = String(term || '').trim().slice(0, 100)
  if (!searchTerm) return
  trackEvent('search', { search_term: searchTerm, result_count: Number(resultCount) || 0 })
}

export function trackBeginCheckout(lines, total) {
  trackEvent('begin_checkout', {
    currency: CURRENCY,
    value: Number(total) || 0,
    items: lines.map((line, index) => toGa4Item(line, line.quantity, index)),
  })
}

function alreadySent(transactionId) {
  try {
    const sent = JSON.parse(window.localStorage.getItem(SENT_KEY) || '[]')
    return sent.includes(transactionId)
  } catch {
    return false
  }
}

function markSent(transactionId) {
  try {
    const sent = JSON.parse(window.localStorage.getItem(SENT_KEY) || '[]')
    window.localStorage.setItem(SENT_KEY, JSON.stringify([transactionId, ...sent].slice(0, 50)))
  } catch {
    // localStorage bị chặn: vẫn gửi sự kiện, GA4 tự loại trùng theo transaction_id.
  }
}

/**
 * purchase: COD khi đơn vừa được ghi nhận, VNPay khi máy chủ đã xác nhận thanh toán (PaymentStatus = paid).
 * Trả về true nếu đã gửi.
 */
export function trackPurchase(order) {
  const transactionId = String(order.orderCode || order.OrderCode || order.id)
  if (!transactionId || alreadySent(transactionId)) return false
  trackEvent('purchase', {
    transaction_id: transactionId,
    currency: CURRENCY,
    value: Number(order.Total) || 0,
    shipping: Number(order.ShippingFee) || 0,
    discount: Number(order.Discount) || 0,
    payment_type: order.PaymentMethod,
    items: (order.items || []).map((item, index) => toGa4Item(item, item.Quantity, index)),
  })
  markSent(transactionId)
  return true
}

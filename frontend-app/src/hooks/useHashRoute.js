import { useEffect, useState } from 'react'

/*
  Điều hướng bằng đường dẫn thật (/san-pham/12, /don-hang?trang=2) qua History API.

  Trước đây website dùng hash (#/san-pham/12). Google không đọc phần sau dấu # như một URL riêng,
  nên mọi trang sản phẩm bị gộp thành trang chủ khi lập chỉ mục:
  https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics
  Nginx đã có try_files ... /index.html nên mọi đường dẫn con vẫn mở được ứng dụng.

  Liên kết cũ dạng #/... (đánh dấu trang, email, mã QR đã in) được chuyển sang đường dẫn tương ứng.
  Hash không bắt đầu bằng "#/" (ví dụ #admin-stock) vẫn là neo cuộn trong trang như cũ.
  Tên file và tên hàm giữ nguyên để không phải sửa các trang đang dùng.
*/

const ROUTE_EVENT = 'binhtinh:navigate'
// Các đường dẫn do máy chủ trả trực tiếp, không phải trang của ứng dụng.
const SERVER_PREFIXES = ['/api/', '/uploads/', '/health', '/sitemap.xml', '/robots.txt']

function migrateLegacyHash() {
  if (typeof window === 'undefined') return
  const { hash } = window.location
  if (hash.startsWith('#/')) {
    window.history.replaceState(window.history.state, '', hash.slice(1))
  }
}

function parseLocation() {
  if (typeof window === 'undefined') {
    return { path: '/', segments: [], query: new URLSearchParams() }
  }

  migrateLegacyHash()
  const segments = window.location.pathname
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment)
      } catch {
        return segment
      }
    })

  return {
    path: `/${segments.join('/')}`,
    segments,
    query: new URLSearchParams(window.location.search),
  }
}

function normalize(path) {
  const value = String(path || '/')
  if (value.startsWith('#/')) return value.slice(1)
  if (value.startsWith('#')) return `/${value.slice(1)}`
  return value.startsWith('/') ? value : `/${value}`
}

export function navigate(path, { replace = false } = {}) {
  const target = normalize(path)
  const current = `${window.location.pathname}${window.location.search}`
  if (target !== current) {
    window.history[replace ? 'replaceState' : 'pushState']({}, '', target)
  }
  window.dispatchEvent(new Event(ROUTE_EVENT))
}

export function hrefFor(path) {
  return normalize(path)
}

function isAppLink(anchor, event) {
  if (!anchor || event.defaultPrevented || event.button !== 0) return false
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  if (anchor.target && anchor.target !== '_self') return false
  if (anchor.hasAttribute('download') || anchor.getAttribute('rel') === 'external') return false
  const href = anchor.getAttribute('href') || ''
  if (!href.startsWith('/') || href.startsWith('//')) return false
  return !SERVER_PREFIXES.some((prefix) => href.startsWith(prefix))
}

export default function useHashRoute() {
  const [route, setRoute] = useState(parseLocation)

  useEffect(() => {
    function handleChange() {
      setRoute(parseLocation())
      window.scrollTo({ top: 0 })
    }

    // Bấm vào <a href="/..."> nội bộ: đổi trang tại chỗ, không tải lại toàn bộ ứng dụng.
    // Thẻ <a href> thật vẫn giữ nguyên trong HTML để Googlebot đi theo được.
    function handleClick(event) {
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (!isAppLink(anchor, event)) return
      event.preventDefault()
      navigate(anchor.getAttribute('href'))
    }

    window.addEventListener('popstate', handleChange)
    window.addEventListener(ROUTE_EVENT, handleChange)
    document.addEventListener('click', handleClick)
    return () => {
      window.removeEventListener('popstate', handleChange)
      window.removeEventListener(ROUTE_EVENT, handleChange)
      document.removeEventListener('click', handleClick)
    }
  }, [])

  return route
}

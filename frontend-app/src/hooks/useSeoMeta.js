import { useEffect } from 'react'

/*
  Cập nhật meta description, canonical và robots khi người dùng đổi trang trong ứng dụng.
  HTML ban đầu của trang sản phẩm đã có các thẻ này từ máy chủ (backend/src/services/seo.service.js);
  hook này giữ chúng đúng sau khi điều hướng phía trình duyệt, theo hướng dẫn JavaScript SEO của Google.
  Giá trị undefined: giữ nguyên thẻ hiện có. null: xoá thẻ.
*/
function upsertMeta(name, content) {
  let tag = document.head.querySelector(`meta[name="${name}"]`)
  if (content === null) {
    if (tag) tag.remove()
    return
  }
  if (!tag) {
    tag = document.createElement('meta')
    tag.setAttribute('name', name)
    document.head.appendChild(tag)
  }
  tag.setAttribute('content', content)
}

function upsertCanonical(href) {
  let link = document.head.querySelector('link[rel="canonical"]')
  if (href === null) {
    if (link) link.remove()
    return
  }
  if (!link) {
    link = document.createElement('link')
    link.setAttribute('rel', 'canonical')
    document.head.appendChild(link)
  }
  link.setAttribute('href', href)
}

export default function useSeoMeta({ description, canonicalPath, robots } = {}) {
  useEffect(() => {
    if (typeof document === 'undefined') return
    if (description !== undefined) upsertMeta('description', description)
    if (robots !== undefined) upsertMeta('robots', robots)
    if (canonicalPath !== undefined) {
      upsertCanonical(canonicalPath === null ? null : `${window.location.origin}${canonicalPath}`)
    }
  }, [description, canonicalPath, robots])
}

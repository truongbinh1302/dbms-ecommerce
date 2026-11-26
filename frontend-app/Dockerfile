# Giao diện BinhTinhStore: build bằng Vite rồi phục vụ bằng nginx.
# nginx chuyển /api và /uploads sang service "backend" trong docker-compose.
ARG NODE_IMAGE=node:22-alpine
ARG NGINX_IMAGE=nginx:1.27-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Mã đo lường GA4 (G-XXXXXXX). Để trống thì không tải gtag.js và không gửi sự kiện ra ngoài.
ARG VITE_GA4_MEASUREMENT_ID=
ENV VITE_GA4_MEASUREMENT_ID=${VITE_GA4_MEASUREMENT_ID}
RUN npm run build

FROM ${NGINX_IMAGE}
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80

# Sử dụng Node.js
FROM node:22-alpine

# Thư mục làm việc bên trong container
WORKDIR /app

# Copy package.json và package-lock.json
COPY package*.json ./

# Cài dependencies
RUN npm ci --omit=dev

# Copy source code
COPY . .

# Backend sử dụng port 1234
EXPOSE 1234

# Khởi chạy backend
CMD ["npm", "start"]
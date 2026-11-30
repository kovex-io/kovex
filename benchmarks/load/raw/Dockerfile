FROM node:22.18-alpine
WORKDIR /app
COPY raw/package.json raw/package-lock.json ./
RUN npm ci --omit=dev
COPY assets ./assets
RUN mkdir -p public/assets && cp assets/app.js public/assets/app.js && node assets/generate-big.mjs public/assets/big.bin
COPY raw/server.mjs ./
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["node", "server.mjs"]

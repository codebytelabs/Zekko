FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY snap.config.ts ./
COPY snap.manifest.json ./
COPY server.js ./
COPY src/ src/
COPY site/ site/

RUN npm run build

EXPOSE 9000

USER node

CMD ["node", "server.js"]

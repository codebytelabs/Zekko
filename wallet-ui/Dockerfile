FROM node:20-alpine

WORKDIR /app

# Install dependencies
COPY package.json .
RUN npm install

# Copy app
COPY server.js .
COPY public/ public/

EXPOSE 8081

ENV ZEKKO_RPC=http://zekko-node1:26657
ENV NODE_ENV=production

CMD ["node", "server.js"]

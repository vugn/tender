# The demo page with its sample shop, on Stellar testnet. PUBLIC_URL is the address visitors open.
FROM node:26-alpine
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY --chown=node . .
# The test wallets it makes on the first start. Mount a volume here to keep them.
RUN mkdir /data && chown node /data
ENV NODE_ENV=production KEYS_FILE=/data/keys PUBLIC_URL=http://127.0.0.1:4420
USER node
EXPOSE 4420
# The first start opens four accounts on testnet before the page answers.
HEALTHCHECK --interval=10s --start-period=120s CMD node -e "fetch('http://127.0.0.1:4420').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "app/server.mjs"]

# One image, two processes: `npm run start -w apps/api` (web + API) and `npm run worker -w apps/api`.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
RUN npm ci
COPY . .
RUN npm run -w apps/web build
ENV NODE_ENV=production
EXPOSE 4000
CMD ["npm", "run", "start", "-w", "apps/api"]

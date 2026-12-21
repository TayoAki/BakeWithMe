# One image, two processes: `npm run start -w apps/api` (web + API) and `npm run worker -w apps/api`.
FROM node:22-slim
WORKDIR /app
# Fonts for the fallback renderer, and Chromium to render post designs with the design editor's own code.
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core fonts-dejavu-extra fonts-liberation fontconfig chromium && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/forme/package.json apps/forme/
COPY apps/crm/package.json apps/crm/
RUN npm ci
COPY . .
RUN npm run -w apps/forme build && npm run -w apps/web build && npm run -w apps/crm build
ENV NODE_ENV=production
ENV CHROMIUM_PATH=/usr/bin/chromium
EXPOSE 4000
CMD ["sh", "-c", "npm run db:setup && npm run start -w apps/api"]

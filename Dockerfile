# One image, two processes: `npm run start -w apps/api` (web + API) and `npm run worker -w apps/api`.
FROM node:22-slim
WORKDIR /app
# Fonts for the text drawn on rendered post images.
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core fonts-dejavu-extra fonts-liberation fontconfig && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY . .
RUN npm run -w apps/web build
ENV NODE_ENV=production
EXPOSE 4000
CMD ["sh", "-c", "npm run db:setup && npm run start -w apps/api"]

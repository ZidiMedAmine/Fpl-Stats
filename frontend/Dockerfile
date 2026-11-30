FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .

# Prod API URL is baked in at build time. Required Build Arg in Dokploy.
ARG API_BASE_URL
RUN test -n "$API_BASE_URL" || (echo "API_BASE_URL build arg is required" && exit 1)
RUN sed -i "s#__API_BASE_URL__#${API_BASE_URL}#g" src/environments/environment.prod.ts
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/fpl-stats-frontend/browser /usr/share/nginx/html
EXPOSE 80

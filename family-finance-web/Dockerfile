FROM node:20-alpine AS build

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .
RUN npm run build

FROM nginx:1.25-alpine

ARG APP_VERSION=1.0.0
LABEL version="${APP_VERSION}"

COPY --from=build /app/dist /usr/share/nginx/html
ENV WEB_API_PROXY_SECRET=""
COPY nginx.conf /etc/nginx/templates/default.conf.template

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
